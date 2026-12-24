import type { SquareHotTopicClassification, SquareHotTopicTopicState } from './squareHotTopicsStore'
import { marketInfoOfClassification } from '../contracts/squareHotTopics'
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
  parseMarketInfoAnswer,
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
  /**
   * 保留字段（旧调用方兼容）：2026-12-24 起封闭字段分类也由青尾（DSH）回答，本地模型只做标题翻译，
   * 热点处理不再观察本地模型状态；青尾失败会在逐问结果里以 `ok:false` 出现（字段缺席，不整批失败）。
   */
  localFailure?: 'model-off' | 'model-unavailable'
}>

export type SquareHotTopicsMarketInfoDecision = Readonly<{ slug: string; marketInfo: boolean | undefined }>

/** 只问第一问「有没有市场信息」；失败/解析不出 → undefined（未判，不猜）。 */
async function askMarketInfo(input: {
  topic: SquareHotTopicTopicState
  askAgent: SquareHotTopicsAskPort
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}): Promise<boolean | undefined> {
  const result = await input.askAgent(buildClassifyQuestionMessages('market-info', input.topic))
  input.log?.('info', 'Square hot topic question', {
    marker: 'mi.square-hot-topics.question', question: 'market-info', model: 'agent', ok: result.ok,
    ...(result.ok ? {} : { code: result.code })
  })
  if (!result.ok) return undefined
  return parseMarketInfoAnswer(result.text)
}

/** 已知 market-info=true：问其余 6 个分类问（青尾回答），代码拼字段。 */
async function classifyRemaining(input: {
  topic: SquareHotTopicTopicState
  askAgent: SquareHotTopicsAskPort
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}): Promise<Readonly<{ fields: SquareHotTopicsClassifyItem; reasonCode?: string }> | undefined> {
  const answers = new Map<HotTopicClassifyQuestion, string>()
  const missing: HotTopicClassifyQuestion[] = []
  for (const question of HOT_TOPIC_CLASSIFY_QUESTIONS) {
    if (question === 'market-info') continue
    // 2026-12-24：热点封闭字段分类全部由青尾（DSH）回答，本地模型只做标题翻译。
    const result = await input.askAgent(buildClassifyQuestionMessages(question, input.topic))
    input.log?.('info', 'Square hot topic question', {
      marker: 'mi.square-hot-topics.question', question, model: 'agent', ok: result.ok,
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
  // 有市场信息但其余分类问全没拿到：这次没有可用分类，留 pending 下轮重试。
  if (missing.length === HOT_TOPIC_CLASSIFY_QUESTIONS.length - 1) return undefined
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
    marketInfo: true,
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

/**
 * 一批热点话题的分类 + 解读（两阶段，产品 §十九 2026-12-24）：
 * - 阶段一：对本批所有待判话题（pending + 历史补问）**先只问 market-info**，把
 *   `{ slug, marketInfo: true|false|undefined }` 一次性交给可选回调 `onMarketInfoDecided`
 *   （清理线在这里写账本并推手机；不传回调时行为与两阶段前一致，仍先问 market-info 再问其余）；
 *   回调抛错只 log、不拖垮分类。
 * - 阶段二：pending 按结论继续——false 即止（不再问其余分类问、不解读）、未判留 pending 下轮补问、
 *   true 才问其余 6 问并在重要性 ≥ 阈值时问三段解读；历史已分类缺 marketInfo 的只补问 market-info 这一问。
 */
export async function processSquareHotTopicsBatch(input: {
  store: SquareHotTopicsProcessingStore
  /** 旧参数（保留以兼容调用方）：分类已不再走本地模型。 */
  askLocal?: SquareHotTopicsAskPort
  askAgent: SquareHotTopicsAskPort
  now: () => string
  threshold?: number
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
  /**
   * 阶段一回调（产品 §十九，2026-12-24）：本批所有待判话题的 market-info 都问完后、问其余分类问/解读之前
   * 调用一次，传 `{ slug, marketInfo: true | false | undefined }`（undefined = 未判/失败，不猜）。
   * 清理线在回调里写账本并推手机；回调抛错只 log、不拦后续；不传回调 = 行为与两阶段前一致。
   */
  onMarketInfoDecided?: (entries: readonly SquareHotTopicsMarketInfoDecision[]) => void | Promise<void>
}): Promise<SquareHotTopicsProcessingSummary> {
  const states = input.store.listTopicStates()
  const pending = states.filter((topic) => topic.classifyState === 'pending')
  // 历史已分类但缺 marketInfo 的：只补问 market-info 这一问（产品 2026-12-24 定稿）。
  const backfill = states.filter((topic) =>
    topic.classifyState !== 'pending' && marketInfoOfClassification(topic.classificationJson) === undefined
  )
  if (pending.length === 0 && backfill.length === 0) {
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
  const log = input.log

  // 阶段一：先对本批所有待判话题问完 market-info，一次性交回调（写账本/推手机不等其余分类问与解读）。
  const marketInfoBySlug = new Map<string, boolean | undefined>()
  const decisions: SquareHotTopicsMarketInfoDecision[] = []
  for (const topic of [...pending, ...backfill]) {
    const marketInfo = await askMarketInfo({ topic, askAgent: input.askAgent, ...(log === undefined ? {} : { log }) })
    marketInfoBySlug.set(topic.slug, marketInfo)
    decisions.push({ slug: topic.slug, marketInfo })
  }
  if (input.onMarketInfoDecided !== undefined) {
    try {
      await input.onMarketInfoDecided(decisions)
    } catch (error) {
      log?.('warn', 'Square hot topics market-info callback failed', {
        marker: 'mi.square-hot-topics.market-info',
        reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
      })
    }
  }

  // 阶段二：pending 话题按 market-info 结论继续。
  for (const topic of pending) {
    const marketInfo = marketInfoBySlug.get(topic.slug)
    if (marketInfo === undefined) {
      input.store.markTopicClassifyFailed([topic.slug], 'classify-missing:market-info')
      failed += 1
      continue
    }
    if (marketInfo === false) {
      input.store.applyTopicClassification({
        slug: topic.slug,
        classification: { marketInfo: false },
        interpretedState: 'none'
      })
      classified += 1
      continue
    }
    const outcome = await classifyRemaining({ topic, askAgent: input.askAgent, ...(log === undefined ? {} : { log }) })
    if (outcome === undefined) {
      input.store.markTopicClassifyFailed([topic.slug], 'classify-failed:no-output')
      failed += 1
      continue
    }
    const { fields, reasonCode } = outcome
    if (reasonCode !== undefined) partial += 1
    // marketInfo 写进 classification_json（store 的 applyTopicClassification 原样序列化）；缺席 = 未判，不筛。
    const storeClassification: SquareHotTopicClassification & { marketInfo?: boolean } = {
      ...(fields.coin === undefined ? {} : { coin: fields.coin }),
      ...(fields.sector === undefined ? {} : { sector: fields.sector }),
      ...(fields.eventKind === undefined ? {} : { eventKind: fields.eventKind }),
      ...(fields.importance === undefined ? {} : { importance: fields.importance }),
      ...(fields.why === undefined ? {} : { why: fields.why }),
      ...(fields.audience === undefined ? {} : { audience: fields.audience }),
      ...(fields.marketImpact === undefined ? {} : { marketImpact: fields.marketImpact }),
      ...(fields.marketInfo === undefined ? {} : { marketInfo: fields.marketInfo })
    }
    // 只有 marketInfo=true 才解读/算 worthy；false 或未判都不解读（2026-12-24）。
    const high = fields.importance !== undefined && fields.importance >= threshold && fields.marketInfo === true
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
      ...(log === undefined ? {} : { log })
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

  // 历史补问（阶段二）：用阶段一的 market-info 结论落库；有 → 恢复解读（需要时）；无 → 标记 false、不解读；未判 → 下一轮再补。
  for (const topic of backfill) {
    const marketInfo = marketInfoBySlug.get(topic.slug)
    if (marketInfo === undefined) continue
    let existing: Record<string, unknown> = {}
    try {
      existing = JSON.parse(topic.classificationJson ?? '{}') as Record<string, unknown>
    } catch {
      existing = {}
    }
    const fields: SquareHotTopicsClassifyItem = {
      slug: topic.slug,
      ...(typeof existing.coin === 'string' ? { coin: existing.coin } : {}),
      ...(typeof existing.sector === 'string' ? { sector: existing.sector } : {}),
      ...(typeof existing.eventKind === 'string' ? { eventKind: existing.eventKind as SquareHotTopicsClassifyItem['eventKind'] } : {}),
      ...(typeof existing.importance === 'number' ? { importance: existing.importance } : {}),
      ...(typeof existing.why === 'string' ? { why: existing.why } : {}),
      ...(typeof existing.audience === 'string' ? { audience: existing.audience } : {}),
      ...(typeof existing.marketImpact === 'boolean' ? { marketImpact: existing.marketImpact } : {}),
      marketInfo,
      missing: []
    }
    const merged: SquareHotTopicClassification & { marketInfo?: boolean } = {
      ...(fields.coin === undefined ? {} : { coin: fields.coin }),
      ...(fields.sector === undefined ? {} : { sector: fields.sector }),
      ...(fields.eventKind === undefined ? {} : { eventKind: fields.eventKind }),
      ...(fields.importance === undefined ? {} : { importance: fields.importance }),
      ...(fields.why === undefined ? {} : { why: fields.why }),
      ...(fields.audience === undefined ? {} : { audience: fields.audience }),
      ...(fields.marketImpact === undefined ? {} : { marketImpact: fields.marketImpact }),
      marketInfo
    }
    const high = marketInfo && fields.importance !== undefined && fields.importance >= threshold
    if (!high) {
      input.store.applyTopicClassification({
        slug: topic.slug,
        classification: merged,
        interpretedState: 'none',
        ...(marketInfo === false ? { reasonCode: 'market-info-none' } : {})
      })
      classified += 1
      continue
    }
    input.store.applyTopicClassification({ slug: topic.slug, classification: merged, interpretedState: 'pending' })
    const paragraphs = await interpretTopic({
      topic,
      classification: fields,
      peers: states.filter((peer) => peer.slug !== topic.slug),
      askAgent: input.askAgent,
      ...(log === undefined ? {} : { log })
    })
    if (paragraphs.length === 0) {
      input.store.markTopicInterpretationFailed(topic.slug, 'hot-topic-no-output')
      continue
    }
    const interpretation = [squareHotTopicsIdentityLine(topic), ...paragraphs].join('\n\n')
    input.store.applyTopicInterpretation({ slug: topic.slug, interpretation, interpretedAt: input.now() })
    interpreted += 1
  }

  input.log?.('info', 'Square hot topics classify', {
    marker: 'mi.square-hot-topics.classify', pending: pending.length, classified, failed, partial, interpreted
  })
  return { pending: pending.length, classified, failed, partial, interpreted }
}
