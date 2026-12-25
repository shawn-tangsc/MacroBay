import type { SquareHotTopicClassification, SquareHotTopicTopicState } from './squareHotTopicsStore'
import { marketInfoOfClassification } from '../contracts/squareHotTopics'
import {
  hotTopicDetailFailureCode,
  hotTopicDetailInterpretationOf,
  hotTopicDetailToClassifyItem,
  parseHotTopicDetail,
  type HotTopicDetailClassification
} from '../contracts/hotTopicDetail'
import { hotTopicSourcePackOf } from '../contracts/hotTopicSourcePack'
import type { HotTopicProofRecord } from '../contracts/hotTopicProof'
import {
  SQUARE_HOT_TOPICS_IMPORTANCE_THRESHOLD,
  buildClassifyQuestionMessages,
  buildHotTopicDetailMessages,
  parseMarketInfoAnswer,
  squareHotTopicsIdentityLine,
  type SquareHotTopicsClassifyItem,
  type HotTopicMessage
} from './squareHotTopicsPrompts'

/**
 * 热点线处理层（#88）：阶段一仍单独问 market-info；阶段二合并 6 个分类字段 + 3 段解读为
 * 一次结构化对象（结构坏最多 1 次修复）。原文包从 #85 证明记录纯投影，不发起 search/fetch。
 * 只查结构/类型/闭集/阈值，不做内容/措辞/字数门禁。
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
  localFailure?: 'model-off' | 'model-unavailable'
}>

export type SquareHotTopicsMarketInfoDecision = Readonly<{ slug: string; marketInfo: boolean | undefined }>

type LogFn = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void

/** 只问第一问「有没有市场信息」；失败/解析不出 → undefined（未判，不猜）。 */
async function askMarketInfo(input: {
  topic: SquareHotTopicTopicState
  askAgent: SquareHotTopicsAskPort
  log?: LogFn
}): Promise<boolean | undefined> {
  const result = await input.askAgent(buildClassifyQuestionMessages('market-info', input.topic))
  input.log?.('info', 'Square hot topic question', {
    marker: 'mi.square-hot-topics.question', question: 'market-info', model: 'agent', ok: result.ok,
    ...(result.ok ? {} : { code: result.code })
  })
  if (!result.ok) return undefined
  return parseMarketInfoAnswer(result.text)
}

type DetailResolution =
  | Readonly<{ state: 'failed'; code: string; calls: number; defects: readonly string[] }>
  | Readonly<{
    state: 'ok'
    classification: HotTopicDetailClassification
    fields: SquareHotTopicsClassifyItem
    interpretation: readonly string[]
    reasonCode?: string
    calls: number
    defects: readonly string[]
  }>

/**
 * 阶段二单话题：一次合并对象 + 最多一次结构修复；不改写内容/不给内容意见。
 * 修复后仍硬坏 → 具名失败、不落半成品；首次仅缺必需解读则保留合法分类供兜底。
 */
async function resolveTopicDetail(input: {
  topic: SquareHotTopicTopicState
  pack: ReturnType<typeof hotTopicSourcePackOf>
  peers: readonly SquareHotTopicTopicState[]
  askAgent: SquareHotTopicsAskPort
  now: () => string
  threshold: number
  log?: LogFn
}): Promise<DetailResolution> {
  const ask = (repairDefects?: readonly string[]) => input.askAgent(buildHotTopicDetailMessages({
    topic: input.topic,
    ...(input.pack === undefined ? {} : { pack: input.pack }),
    ...(input.peers.length === 0 ? {} : { peers: input.peers }),
    ...(repairDefects === undefined ? {} : { repairDefects })
  }))
  const first = await ask()
  const finishLog = (calls: number, defects: readonly string[]) => {
    input.log?.('info', 'Square hot topic detail', {
      marker: 'mi.square-hot-topics.detail', slug: input.topic.slug, calls, repaired: calls > 1,
      ...(defects.length === 0 ? {} : { defects })
    })
  }
  if (!first.ok) {
    finishLog(1, ['transport-failed'])
    return { state: 'failed', code: `classify-failed:${first.code}`, calls: 1, defects: ['transport-failed'] }
  }
  const firstParsed = parseHotTopicDetail(first.text, input.threshold)
  if (firstParsed.state === 'ok') {
    finishLog(1, [])
    const fields = hotTopicDetailToClassifyItem(firstParsed, input.topic.slug, true)
    return {
      state: 'ok',
      classification: firstParsed.classification,
      fields,
      interpretation: hotTopicDetailInterpretationOf(firstParsed),
      ...(firstParsed.reasonCode === undefined ? {} : { reasonCode: firstParsed.reasonCode }),
      calls: 1,
      defects: []
    }
  }
  const firstDefects = firstParsed.defects
  const firstSalvage = firstParsed.salvage
  const repair = await ask(firstDefects)
  if (!repair.ok) {
    finishLog(2, firstDefects)
    if (firstSalvage !== undefined) {
      return {
        state: 'ok',
        classification: firstSalvage.classification,
        fields: hotTopicDetailToClassifyItem(firstSalvage, input.topic.slug, true),
        interpretation: [],
        ...(firstSalvage.reasonCode === undefined ? {} : { reasonCode: firstSalvage.reasonCode }),
        calls: 2,
        defects: firstDefects
      }
    }
    return { state: 'failed', code: `classify-failed:${repair.code}`, calls: 2, defects: firstDefects }
  }
  const repairParsed = parseHotTopicDetail(repair.text, input.threshold)
  if (repairParsed.state === 'ok') {
    finishLog(2, firstDefects)
    return {
      state: 'ok',
      classification: repairParsed.classification,
      fields: hotTopicDetailToClassifyItem(repairParsed, input.topic.slug, true),
      interpretation: hotTopicDetailInterpretationOf(repairParsed),
      ...(repairParsed.reasonCode === undefined ? {} : { reasonCode: repairParsed.reasonCode }),
      calls: 2,
      defects: firstDefects
    }
  }
  finishLog(2, repairParsed.defects)
  if (repairParsed.salvage !== undefined || firstSalvage !== undefined) {
    const salvage = repairParsed.salvage ?? firstSalvage!
    return {
      state: 'ok',
      classification: salvage.classification,
      fields: hotTopicDetailToClassifyItem(salvage, input.topic.slug, true),
      interpretation: [],
      ...(salvage.reasonCode === undefined ? {} : { reasonCode: salvage.reasonCode }),
      calls: 2,
      defects: repairParsed.defects
    }
  }
  return { state: 'failed', code: hotTopicDetailFailureCode(repairParsed.defects), calls: 2, defects: repairParsed.defects }
}

function storeClassificationOf(fields: SquareHotTopicsClassifyItem, marketInfo: boolean): SquareHotTopicClassification & { marketInfo?: boolean } {
  return {
    ...(fields.coin === undefined ? {} : { coin: fields.coin }),
    ...(fields.sector === undefined ? {} : { sector: fields.sector }),
    ...(fields.eventKind === undefined ? {} : { eventKind: fields.eventKind }),
    ...(fields.importance === undefined ? {} : { importance: fields.importance }),
    ...(fields.why === undefined ? {} : { why: fields.why }),
    ...(fields.audience === undefined ? {} : { audience: fields.audience }),
    ...(fields.marketImpact === undefined ? {} : { marketImpact: fields.marketImpact }),
    marketInfo
  }
}

/** #4 前置判空：与下面 pending/backfill 收集口径同一份；有待分类或历史补问才需要进入 classify 任务。 */
export function squareHotTopicsNeedsClassify(states: readonly SquareHotTopicTopicState[]): boolean {
  return states.some((topic) =>
    topic.classifyState === 'pending'
    || marketInfoOfClassification(topic.classificationJson) === undefined
  )
}

export async function processSquareHotTopicsBatch(input: {
  store: SquareHotTopicsProcessingStore
  /** 旧参数（保留以兼容调用方）：分类已不再走本地模型。 */
  askLocal?: SquareHotTopicsAskPort
  askAgent: SquareHotTopicsAskPort
  now: () => string
  threshold?: number
  log?: LogFn
  /** #88 原文包：只读当前话题的 #85 证明行（纯投影，不抓取/不写库）。 */
  proofOf?: (slug: string) => HotTopicProofRecord | undefined
  onMarketInfoDecided?: (entries: readonly SquareHotTopicsMarketInfoDecision[]) => void | Promise<void>
}): Promise<SquareHotTopicsProcessingSummary> {
  const states = input.store.listTopicStates()
  const pending = states.filter((topic) => topic.classifyState === 'pending')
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

  // 阶段一：先对本批所有待判/历史补问话题问完 market-info，一次性交回调（证明/推送在回调里先于阶段二）。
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

  const peersOf = (topic: SquareHotTopicTopicState) =>
    states.filter((peer) => peer.slug !== topic.slug)

  // 阶段二：pending 话题按 marketInfo 结论继续（false 即止，true 才走合并对象）。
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
    const pack = hotTopicSourcePackOf({
      topic,
      proofRecord: input.proofOf?.(topic.slug),
      now: input.now()
    })
    const detail = await resolveTopicDetail({
      topic, pack, peers: peersOf(topic), askAgent: input.askAgent, now: input.now, threshold,
      ...(log === undefined ? {} : { log })
    })
    if (detail.state === 'failed') {
      input.store.markTopicClassifyFailed([topic.slug], detail.code)
      failed += 1
      continue
    }
    const fields = detail.fields
    if (detail.reasonCode !== undefined) partial += 1
    const high = fields.importance !== undefined && fields.importance >= threshold && fields.marketInfo === true
    input.store.applyTopicClassification({
      slug: topic.slug,
      classification: storeClassificationOf(fields, true),
      interpretedState: high ? 'pending' : 'none',
      ...(detail.reasonCode === undefined ? {} : { reasonCode: detail.reasonCode })
    })
    classified += 1
    if (!high) continue
    if (detail.interpretation.length === 0) {
      input.store.markTopicInterpretationFailed(topic.slug, 'hot-topic-no-output')
      continue
    }
    const interpretation = [squareHotTopicsIdentityLine(topic), ...detail.interpretation].join('\n\n')
    input.store.applyTopicInterpretation({
      slug: topic.slug,
      interpretation,
      interpretedAt: input.now(),
      ...(detail.reasonCode === undefined ? {} : { reasonCode: detail.reasonCode })
    })
    interpreted += 1
  }

  // 历史补问：用阶段一结论落库；无 → false 不解读；有且已达门槛 → 保留既有分类，合并对象补一次解读。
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
    const merged = storeClassificationOf(fields, marketInfo)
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
    const pack = hotTopicSourcePackOf({
      topic, proofRecord: input.proofOf?.(topic.slug), now: input.now()
    })
    const detail = await resolveTopicDetail({
      topic, pack, peers: peersOf(topic), askAgent: input.askAgent, now: input.now, threshold,
      ...(log === undefined ? {} : { log })
    })
    if (detail.state !== 'ok' || detail.interpretation.length === 0) {
      input.store.markTopicInterpretationFailed(topic.slug, 'hot-topic-no-output')
      continue
    }
    const interpretation = [squareHotTopicsIdentityLine(topic), ...detail.interpretation].join('\n\n')
    input.store.applyTopicInterpretation({
      slug: topic.slug,
      interpretation,
      interpretedAt: input.now(),
      ...(detail.reasonCode === undefined ? {} : { reasonCode: detail.reasonCode })
    })
    interpreted += 1
  }

  input.log?.('info', 'Square hot topics classify', {
    marker: 'mi.square-hot-topics.classify', pending: pending.length, classified, failed, partial, interpreted
  })
  return { pending: pending.length, classified, failed, partial, interpreted }
}
