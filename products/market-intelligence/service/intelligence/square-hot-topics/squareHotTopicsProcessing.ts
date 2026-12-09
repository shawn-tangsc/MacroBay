import type { SquareHotTopicClassification, SquareHotTopicTopicState } from './squareHotTopicsStore'
import {
  HOT_TOPIC_CLASSIFY_QUESTIONS,
  HOT_TOPIC_INTERPRET_QUESTIONS,
  SQUARE_HOT_TOPICS_IMPORTANCE_THRESHOLD,
  buildClassifyQuestionMessages,
  buildInterpretQuestionMessages,
  parseCoinOrSector,
  parseEventKindAnswer,
  parseImportanceAnswer,
  parseInterpretAnswer,
  parseMarketImpactAnswer,
  parseOneLine,
  squareHotTopicsIdentityLine,
  type HotTopicClassifyQuestion,
  type HotTopicMessage,
  type SquareHotTopicsClassifyItem
} from './squareHotTopicsPrompts'

/**
 * 热点线第二段的处理层：**逐问纯文本**分类 → 阈值 → 逐问纯文本解读。
 *
 * 用户 2026-12-09：不许再让申猴返回 JSON。分类 5 问、解读 3 问，代码逐项拼记录；
 * 某问拿不到 → 该字段缺席并记 `classify-missing:<问>`，不判整批失败；全 5 问都没拿到才判该条失败。
 * 解读三问全空才 `hot-topic-no-output`，有任一段就照发。身份行由代码前置。
 */

export type SquareHotTopicsAskPort = (messages: readonly HotTopicMessage[]) =>
  Promise<Readonly<{ ok: true; text: string }> | Readonly<{ ok: false; code: string }>>

export type SquareHotTopicsProcessingStore = Readonly<{
  listTopicStates: () => SquareHotTopicTopicState[]
  applyTopicClassification: (input: {
    slug: string
    classification: SquareHotTopicClassification
    interpretedState: 'pending' | 'none'
    reasonCode?: string
  }) => void
  markTopicClassifyFailed: (slugs: readonly string[], code: string) => void
  applyTopicInterpretation: (input: { slug: string; interpretation: string; interpretedAt: string; reasonCode?: string }) => void
  markTopicInterpretationFailed: (slug: string, code: string) => void
}>

export type SquareHotTopicsProcessingSummary = Readonly<{
  pending: number
  classified: number
  failed: number
  partial: number
  interpreted: number
}>

type SquareHotTopicsQuestionModel = 'local' | 'agent'

/** 封闭字段打分走本地；「为什么值得看」是判断，留申猴。 */
function questionModel(question: HotTopicClassifyQuestion): SquareHotTopicsQuestionModel {
  return question === 'why' ? 'agent' : 'local'
}

async function classifyTopic(input: {
  topic: SquareHotTopicTopicState
  askLocal: SquareHotTopicsAskPort
  askAgent: SquareHotTopicsAskPort
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}): Promise<Readonly<{ fields: SquareHotTopicsClassifyItem; reasonCode?: string }> | undefined> {
  const answers = new Map<HotTopicClassifyQuestion, string>()
  const missing: HotTopicClassifyQuestion[] = []
  for (const question of HOT_TOPIC_CLASSIFY_QUESTIONS) {
    const model = questionModel(question)
    const result = await (model === 'agent' ? input.askAgent : input.askLocal)(buildClassifyQuestionMessages(question, input.topic))
    input.log?.('info', 'Square hot topic question', {
      marker: 'mi.square-hot-topics.question', question, model, ok: result.ok,
      ...(result.ok ? {} : { code: result.code })
    })
    if (!result.ok) { missing.push(question); continue }
    const parsed = question === 'coin'
      ? parseCoinOrSector(result.text)
      : question === 'event-kind'
        ? parseEventKindAnswer(result.text)
        : question === 'importance'
          ? parseImportanceAnswer(result.text)
          : question === 'why'
            ? parseOneLine(result.text, 40)
            : question === 'audience'
              ? parseOneLine(result.text, 12)
              : parseMarketImpactAnswer(result.text)
    if (parsed === undefined) {
      // 币种问回「无」是合法的「没有」；其余问解析不出才算缺。
      if (!(question === 'coin' && /^(无|none|null|n\/a)$/i.test(result.text.trim()))) missing.push(question)
      else answers.set(question, '')
      continue
    }
    answers.set(question, String(parsed))
  }
  if (missing.length === HOT_TOPIC_CLASSIFY_QUESTIONS.length) return undefined
  const coinOrSector = answers.get('coin')?.trim() ?? ''
  const isCoin = /^(btc|eth|bitcoin|ethereum)$/i.test(coinOrSector)
  const fields: SquareHotTopicsClassifyItem = {
    slug: input.topic.slug,
    ...(coinOrSector.length === 0 ? {} : isCoin ? { coin: coinOrSector } : { sector: coinOrSector }),
    ...(answers.get('event-kind') === undefined ? {} : { eventKind: parseEventKindAnswer(answers.get('event-kind')!) }),
    ...(answers.get('importance') === undefined ? {} : { importance: parseImportanceAnswer(answers.get('importance')!) }),
    ...(answers.get('why') === undefined ? {} : { why: answers.get('why') }),
    ...(answers.get('audience') === undefined ? {} : { audience: answers.get('audience') }),
    ...(answers.get('market-impact') === undefined ? {} : { marketImpact: answers.get('market-impact') === 'true' }),
    missing
  }
  return { fields, ...(missing.length === 0 ? {} : { reasonCode: `classify-missing:${missing.join(',')}` }) }
}

async function interpretTopic(input: {
  topic: SquareHotTopicTopicState
  classification: SquareHotTopicsClassifyItem
  peers: readonly SquareHotTopicTopicState[]
  askAgent: SquareHotTopicsAskPort
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}): Promise<readonly string[]> {
  const paragraphs: string[] = []
  for (const question of HOT_TOPIC_INTERPRET_QUESTIONS) {
    const result = await input.askAgent(buildInterpretQuestionMessages({
      question,
      topic: input.topic,
      classification: input.classification,
      peers: input.peers
    }))
    input.log?.('info', 'Square hot topic question', {
      marker: 'mi.square-hot-topics.question', question, model: 'agent', ok: result.ok,
      ...(result.ok ? {} : { code: result.code })
    })
    if (!result.ok) continue
    const parsed = parseInterpretAnswer(question, result.text)
    if (parsed !== undefined) paragraphs.push(parsed)
  }
  return paragraphs
}

export async function processSquareHotTopicsBatch(input: {
  store: SquareHotTopicsProcessingStore
  askLocal: SquareHotTopicsAskPort
  askAgent: SquareHotTopicsAskPort
  now: () => string
  threshold?: number
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}): Promise<SquareHotTopicsProcessingSummary> {
  const pending = input.store.listTopicStates().filter((topic) => topic.classifyState === 'pending')
  if (pending.length === 0) {
    input.log?.('info', 'Square hot topics classify', {
      marker: 'mi.square-hot-topics.classify', pending: 0, classified: 0, failed: 0, partial: 0, interpreted: 0
    })
    return { pending: 0, classified: 0, failed: 0, partial: 0, interpreted: 0 }
  }

  const threshold = input.threshold ?? SQUARE_HOT_TOPICS_IMPORTANCE_THRESHOLD
  let classified = 0
  let failed = 0
  let partial = 0
  let interpreted = 0

  for (const topic of pending) {
    const outcome = await classifyTopic({ topic, askLocal: input.askLocal, askAgent: input.askAgent, ...(input.log === undefined ? {} : { log: input.log }) })
    if (outcome === undefined) {
      input.store.markTopicClassifyFailed([topic.slug], 'classify-failed:no-output')
      failed += 1
      continue
    }
    const { fields, reasonCode } = outcome
    if (reasonCode !== undefined) partial += 1
    const storeClassification: SquareHotTopicClassification = {
      ...(fields.coin === undefined ? {} : { coin: fields.coin }),
      ...(fields.sector === undefined ? {} : { sector: fields.sector }),
      ...(fields.eventKind === undefined ? {} : { eventKind: fields.eventKind }),
      ...(fields.importance === undefined ? {} : { importance: fields.importance }),
      ...(fields.why === undefined ? {} : { why: fields.why }),
      ...(fields.audience === undefined ? {} : { audience: fields.audience }),
      ...(fields.marketImpact === undefined ? {} : { marketImpact: fields.marketImpact })
    }
    const high = fields.importance !== undefined && fields.importance >= threshold
    input.store.applyTopicClassification({
      slug: topic.slug,
      classification: storeClassification,
      interpretedState: high ? 'pending' : 'none',
      ...(reasonCode === undefined ? {} : { reasonCode })
    })
    classified += 1
    if (!high) continue

    const paragraphs = await interpretTopic({
      topic,
      classification: fields,
      peers: pending.filter((peer) => peer.slug !== topic.slug),
      askAgent: input.askAgent,
      ...(input.log === undefined ? {} : { log: input.log })
    })
    if (paragraphs.length === 0) {
      input.store.markTopicInterpretationFailed(topic.slug, 'hot-topic-no-output')
      continue
    }
    const interpretation = [squareHotTopicsIdentityLine(topic), ...paragraphs].join('\n\n')
    input.store.applyTopicInterpretation({
      slug: topic.slug,
      interpretation,
      interpretedAt: input.now(),
      ...(reasonCode === undefined ? {} : { reasonCode })
    })
    interpreted += 1
  }

  input.log?.('info', 'Square hot topics classify', {
    marker: 'mi.square-hot-topics.classify', pending: pending.length, classified, failed, partial, interpreted
  })
  return { pending: pending.length, classified, failed, partial, interpreted }
}
