import type { SquareHotTopicClassification, SquareHotTopicTopicState } from './squareHotTopicsStore'
import {
  parseSquareHotTopicsClassifyOutput,
  parseSquareHotTopicsInterpretOutput,
  squareHotTopicsIdentityLine,
  SQUARE_HOT_TOPICS_IMPORTANCE_THRESHOLD,
  type SquareHotTopicsClassifyItem,
  type SquareHotTopicsInterpretParse
} from './squareHotTopicsPrompts'

/**
 * 热点线第二段的处理层：批量分类 → 阈值 → 三段解读。**不直接认识 DSH**——模型调用由
 * 注入的两个 port 完成（装配处接申猴；用例接 mock），这一层只做批语义、校验与状态机。
 *
 * 三条硬判据（Chief 2026-12-07）：
 * 1. 一批**只调一次** classify；某条坏了只丢那一条（记 `classify-invalid:<原因>`、保持 pending），
 *    不许整批作废、不许静默标成已判；
 * 2. 重要性 ≥4 才出三段；不过阈值的只落分类、不出解读；
 * 3. 身份行由代码用 `#话题名` + 链接前置，模型不写；解读写进热点库，不主动推送。
 */

export type SquareHotTopicsClassifyPort = (topics: readonly SquareHotTopicTopicState[]) =>
  Promise<Readonly<{ ok: true; raw: unknown }> | Readonly<{ ok: false; code: string }>>

export type SquareHotTopicsInterpretPort = (
  topic: SquareHotTopicTopicState,
  classification: SquareHotTopicsClassifyItem
) => Promise<Readonly<{ ok: true; raw: unknown }> | Readonly<{ ok: false; code: string }>>

export type SquareHotTopicsProcessingStore = Readonly<{
  listTopicStates: () => SquareHotTopicTopicState[]
  applyTopicClassification: (input: {
    slug: string
    classification: SquareHotTopicClassification
    interpretedState: 'pending' | 'none'
  }) => void
  markTopicClassifyInvalid: (slug: string, code: string) => void
  markTopicClassifyFailed: (slugs: readonly string[], code: string) => void
  applyTopicInterpretation: (input: { slug: string; interpretation: string; interpretedAt: string }) => void
  markTopicInterpretationFailed: (slug: string, code: string) => void
}>

export type SquareHotTopicsProcessingSummary = Readonly<{
  pending: number
  classified: number
  rejected: number
  interpreted: number
  classifyFailed: boolean
}>

export async function processSquareHotTopicsBatch(input: {
  store: SquareHotTopicsProcessingStore
  classify: SquareHotTopicsClassifyPort
  interpret: SquareHotTopicsInterpretPort
  now: () => string
  threshold?: number
  /** 每轮结局留痕（`mi.square-hot-topics.classify`）：零待判也要打，不许静默。 */
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}): Promise<SquareHotTopicsProcessingSummary> {
  const pending = input.store.listTopicStates().filter((topic) => topic.classifyState === 'pending')
  if (pending.length === 0) {
    input.log?.('info', 'Square hot topics classify', {
      marker: 'mi.square-hot-topics.classify', pending: 0, classified: 0, rejected: 0, interpreted: 0, failed: 0
    })
    return { pending: 0, classified: 0, rejected: 0, interpreted: 0, classifyFailed: false }
  }
  const slugs = pending.map((topic) => topic.slug)
  const classified = await input.classify(pending)
  if (!classified.ok) {
    // 整批没答上来：全部留 pending，下一轮重试；不静默标成已判。
    input.store.markTopicClassifyFailed(slugs, `classify-failed:${classified.code}`)
    input.log?.('warn', 'Square hot topics classify failed', {
      marker: 'mi.square-hot-topics.classify', pending: pending.length, classified: 0, rejected: 0,
      interpreted: 0, failed: pending.length, failureCode: classified.code
    })
    return { pending: pending.length, classified: 0, rejected: 0, interpreted: 0, classifyFailed: true }
  }

  const parsed = parseSquareHotTopicsClassifyOutput(classified.raw, slugs)
  const threshold = input.threshold ?? SQUARE_HOT_TOPICS_IMPORTANCE_THRESHOLD
  const bySlug = new Map(pending.map((topic) => [topic.slug, topic]))
  for (const item of parsed.items) {
    input.store.applyTopicClassification({
      slug: item.slug,
      classification: item,
      interpretedState: item.importance >= threshold ? 'pending' : 'none'
    })
  }
  for (const rejected of parsed.rejected) {
    // 坏的那条只丢那一条：留回 pending 下轮重试，原因具名。
    input.store.markTopicClassifyInvalid(rejected.slug, rejected.code)
  }

  let interpreted = 0
  for (const item of parsed.items) {
    if (item.importance < threshold) continue
    const topic = bySlug.get(item.slug)
    if (topic === undefined) continue
    const outcome = await input.interpret(topic, item)
    if (!outcome.ok) {
      input.store.markTopicInterpretationFailed(item.slug, `interpret-failed:${outcome.code}`)
      continue
    }
    const reading: SquareHotTopicsInterpretParse = parseSquareHotTopicsInterpretOutput(outcome.raw)
    if (reading.state !== 'ok') {
      input.store.markTopicInterpretationFailed(item.slug, reading.code)
      continue
    }
    // 身份行只在这里前置一次：`#话题名` + 链接，来自条目本身，不来自任何标题。
    const interpretation = [
      squareHotTopicsIdentityLine(topic),
      ...reading.paragraphs
    ].join('\n\n')
    input.store.applyTopicInterpretation({ slug: item.slug, interpretation, interpretedAt: input.now() })
    interpreted += 1
  }

  input.log?.('info', 'Square hot topics classify', {
    marker: 'mi.square-hot-topics.classify', pending: pending.length, classified: parsed.items.length,
    rejected: parsed.rejected.length, interpreted, failed: parsed.rejected.length + (parsed.items.length - interpreted)
  })
  return {
    pending: pending.length,
    classified: parsed.items.length,
    rejected: parsed.rejected.length,
    interpreted,
    classifyFailed: false
  }
}
