import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '../contracts/intelligenceIdentity'
import {
  renderSquareHotTopicsNewBatch,
  SQUARE_HOT_TOPICS_NEW_BATCH_MAX_ITEMS,
  squareHotTopicsNewBatchKey,
  type SquareHotTopicsNewBatch,
  type SquareHotTopicsNewTopicLedgerRow,
  type SquareHotTopicsNewTopic
} from '../contracts/hotTopicsNewArrivalSentences'

/**
 * 新上榜热点整批通知（2026-12-24 §12/§十七）。
 *
 * 一批 = 一条通知：最多 10 条话题，按 rank 升序全部列出；不筛 worthy/分类/解读。
 * 提交之外只有两件事：在提交**被平台接受**（accepted/merged）后把 slug 记入已推账本；
 * 提交失败/被拒/被日上限折叠一律不记，下一轮账本里这些 slug 仍是新的（可重试，不自动重推投递失败）。
 */
export type SquareHotTopicsNewArrivalBody = Omit<NotificationSubmitRequest, 'eventTypeId'>

export type SquareHotTopicsNewArrivalSubmit = (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>

export type SquareHotTopicsNewArrivalPlan = Readonly<{
  picked: readonly SquareHotTopicsNewTopic[]
  batchKey: string
  body: SquareHotTopicsNewArrivalBody
}>

export type SquareHotTopicsNewArrivalNoticeResult =
  | Readonly<{ state: 'submitted'; outcomeKind: 'accepted' | 'merged'; batchKey: string; count: number; recordId: string }>
  | Readonly<{ state: 'skipped'; reason: 'no-new-topics' | 'submit-unavailable' | 'render-failed' }>
  | Readonly<{ state: 'not-accepted'; outcomeKind: string; reason?: string; batchKey: string }>
  | Readonly<{ state: 'failed'; batchKey?: string; reason: string }>

function validTopic(topic: SquareHotTopicsNewTopic): boolean {
  return topic.slug.trim().length > 0 && topic.topicTag.trim().length > 0
    && Number.isInteger(topic.rank) && topic.rank > 0
}

function orderedBatchTopics(topics: readonly SquareHotTopicsNewTopic[]): readonly SquareHotTopicsNewTopic[] {
  const seen = new Set<string>()
  return [...topics]
    .filter(validTopic)
    .sort((left, right) => left.rank - right.rank || left.slug.localeCompare(right.slug))
    .filter((topic) => {
      if (seen.has(topic.slug)) return false
      seen.add(topic.slug)
      return true
    })
    .slice(0, SQUARE_HOT_TOPICS_NEW_BATCH_MAX_ITEMS)
}

/**
 * 纯函数：选出本批并渲染好中英三段（不提交、不写账本）。
 * 无有效话题或渲染失败返回 undefined。
 */
export function planSquareHotTopicsNewArrival(
  input: Readonly<{ capturedAt: string; topics: readonly SquareHotTopicsNewTopic[] }>
): SquareHotTopicsNewArrivalPlan | undefined {
  const picked = orderedBatchTopics(input.topics)
  if (picked.length === 0) return undefined
  const batch: SquareHotTopicsNewBatch = {
    batchKey: squareHotTopicsNewBatchKey(picked.map((topic) => topic.slug)),
    capturedAt: input.capturedAt,
    items: picked.map((topic) => ({
      rank: topic.rank,
      tag: topic.topicTag,
      ...(topic.discussingCount === undefined ? {} : { discussingCount: topic.discussingCount })
    }))
  }
  const zh = renderSquareHotTopicsNewBatch(batch, 'zh-CN')
  const en = renderSquareHotTopicsNewBatch(batch, 'en-US')
  if (zh === undefined || en === undefined) return undefined
  return {
    picked,
    batchKey: batch.batchKey,
    body: {
      dedupeVars: { builder: 'template', vars: { batchKey: batch.batchKey } },
      rendered: { 'zh-CN': zh, 'en-US': en },
      actions: [],
      occurredAt: input.capturedAt
    }
  }
}

export type NotifySquareHotTopicsNewArrivalInput = Readonly<{
  capturedAt: string
  topics: readonly SquareHotTopicsNewTopic[]
  submit?: SquareHotTopicsNewArrivalSubmit
  /** 提交前调用（只对选进本批的 slug 记一次尝试；失败/rejected 不再重推）。 */
  markAttempted?: (topics: readonly SquareHotTopicsNewTopic[]) => void
  /** 提交被接受后调用；由调用方把 notified_at/notification_record_id 写进持久账本。 */
  markNotified?: (topics: readonly SquareHotTopicsNewTopic[], notifiedAt: string, recordId: string) => void
  now?: () => string
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}>

/**
 * 提交一批新上榜热点通知。异常全部吞成结果/日志：调用方（采集路径）不能被通知失败拖垮。
 * `eventTypeId` 写在 `submit` 实参上（生产者门禁认的是提交那一刻）。
 */
export async function notifySquareHotTopicsNewArrival(
  input: NotifySquareHotTopicsNewArrivalInput
): Promise<SquareHotTopicsNewArrivalNoticeResult> {
  if (input.topics.length === 0) return { state: 'skipped', reason: 'no-new-topics' }
  if (input.submit === undefined) {
    input.log?.('warn', 'Square hot topics new-arrival submit is not wired', {
      marker: 'mi.square-hot-topics.new-arrival', state: 'skipped', reason: 'submit-unavailable'
    })
    return { state: 'skipped', reason: 'submit-unavailable' }
  }
  const plan = planSquareHotTopicsNewArrival({ capturedAt: input.capturedAt, topics: input.topics })
  if (plan === undefined) return { state: 'skipped', reason: 'no-new-topics' }

  try {
    input.markAttempted?.(plan.picked)
  } catch (error) {
    input.log?.('warn', 'Square hot topics new-arrival attempt ledger write failed', {
      marker: 'mi.square-hot-topics.new-arrival', state: 'attempting', batchKey: plan.batchKey,
      reason: error instanceof Error ? error.message : String(error)
    })
  }

  let outcome: NotificationSubmitOutcome
  try {
    outcome = await input.submit({
      eventTypeId: INTELLIGENCE_NOTIFICATION_EVENT_IDS.squareHotTopicsNewTopics,
      ...plan.body
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    input.log?.('warn', 'Square hot topics new-arrival submit failed', {
      marker: 'mi.square-hot-topics.new-arrival', state: 'failed', batchKey: plan.batchKey, reason
    })
    return { state: 'failed', batchKey: plan.batchKey, reason }
  }

  if (outcome.kind === 'accepted' || outcome.kind === 'merged') {
    try {
      input.markNotified?.(plan.picked, (input.now ?? (() => new Date().toISOString()))(), outcome.recordId)
    } catch (error) {
      // 提交已经成功；账本写失败只留痕，不改写「这一批已提交」的事实。
      input.log?.('warn', 'Square hot topics new-arrival ledger write failed', {
        marker: 'mi.square-hot-topics.new-arrival', state: 'submitted', batchKey: plan.batchKey,
        reason: error instanceof Error ? error.message : String(error)
      })
    }
    input.log?.('info', 'Square hot topics new-arrival submitted', {
      marker: 'mi.square-hot-topics.new-arrival', state: 'submitted', outcomeKind: outcome.kind,
      batchKey: plan.batchKey, count: plan.picked.length
    })
    return { state: 'submitted', outcomeKind: outcome.kind, batchKey: plan.batchKey, count: plan.picked.length, recordId: outcome.recordId }
  }

  const reason = 'reason' in outcome ? outcome.reason : outcome.kind
  input.log?.('warn', 'Square hot topics new-arrival not accepted', {
    marker: 'mi.square-hot-topics.new-arrival', state: 'not-accepted', outcomeKind: outcome.kind,
    batchKey: plan.batchKey, reason
  })
  return {
    state: 'not-accepted',
    outcomeKind: outcome.kind,
    batchKey: plan.batchKey,
    ...(typeof reason === 'string' ? { reason } : {})
  }
}

/** 采集时写新话题账本的最小端口（store 实现；测试可用替身）。 */
export type SquareHotTopicsNewTopicCaptureStore = Readonly<{
  listTopicStates: () => readonly Readonly<{ slug: string; topicTag: string; topicUrl: string; rank: number; discussingCount?: number }>[]
  insertNewTopics: (input: { capturedAt: string; items: readonly SquareHotTopicsNewTopic[] }) =>
    readonly SquareHotTopicsNewTopicLedgerRow[]
}>

/** 分类出 market-info 结论后推送/记账的最小端口。 */
export type SquareHotTopicsNewArrivalLedgerStore = Readonly<{
  listNewTopics: () => readonly SquareHotTopicsNewTopicLedgerRow[]
  markNewTopicsPushAttempted: (input: { slugs: readonly string[]; attemptedAt: string }) => number
  markNewTopicsNotified: (input: { slugs: readonly string[]; notifiedAt: string; notificationRecordId?: string }) => number
}>

/**
 * 采集成功后：当前榜不在账本的 slug 写入账本（INSERT OR IGNORE），记首次读数与时刻。
 * 只是记账，不发手机通知（§十九：要等 market-info 判出「有市场信息」才推）。
 * 采集失败/空榜不调用；返回本次新插入的行（供诊断/测试）。
 */
export function recordNewTopicsOnCapture(input: Readonly<{
  store: SquareHotTopicsNewTopicCaptureStore
  capturedAt: string
}>): readonly SquareHotTopicsNewTopicLedgerRow[] {
  const items: SquareHotTopicsNewTopic[] = input.store.listTopicStates().map((state) => ({
    slug: state.slug,
    topicTag: state.topicTag,
    topicUrl: state.topicUrl,
    rank: state.rank,
    ...(state.discussingCount === undefined ? {} : { discussingCount: state.discussingCount })
  }))
  return input.store.insertNewTopics({ capturedAt: input.capturedAt, items })
}

/** 本批一次 market-info 结论（回调/补问交出）；未判（undefined）不落账本、不推。 */
export type SquareHotTopicsMarketInfoDecision = Readonly<{ slug: string; marketInfo?: boolean }>

/** 回调消费端口：写结论 + 读账本 + 记尝试/已推。 */
export type SquareHotTopicsMarketInfoLedgerStore = SquareHotTopicsNewArrivalLedgerStore & Readonly<{
  applyNewTopicsMarketInfo: (entries: readonly SquareHotTopicsMarketInfoDecision[]) => number
}>

/**
 * 青尾 `market-info` 这一问得出本批结论后的消费口：先把 true/false 结论写进账本
 * （未判跳过、等下一轮补判），再只把账本里 `marketInfo===true` 且从未尝试推送的新话题
 * 按 rank 升序发一批手机通知。true/false 写入是首次写（`market_info is null`），
 * 重复回调/后续兜底 notify 由 `push_attempted_at` 挡住，不会重推。
 */
/**
 * 给 `processSquareHotTopicsBatch` 的 `onMarketInfoDecided` 回调用的现成处理器：
 * 取当前最新抓取时刻作为 occurredAt，调用 `applyMarketInfoDecisionsAndNotify`。
 * 自身吞掉全部异常只记日志——回调抛错不能拖垮分类（申猴的两阶段也在调回调处兜了 log）。
 */
export function createMarketInfoDecisionNotifier(input: Readonly<{
  store: SquareHotTopicsMarketInfoLedgerStore & Readonly<{ readLatest: (now: string) => Readonly<{ capture: Readonly<{ capturedAt: string }> }> | undefined }>
  submit?: SquareHotTopicsNewArrivalSubmit
  now?: () => string
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}>): (decisions: readonly SquareHotTopicsMarketInfoDecision[]) => Promise<void> {
  return async (decisions) => {
    try {
      const now = input.now ?? (() => new Date().toISOString())
      const latest = input.store.readLatest(now())
      await applyMarketInfoDecisionsAndNotify({
        store: input.store,
        decisions,
        capturedAt: latest?.capture.capturedAt ?? now(),
        ...(input.submit === undefined ? {} : { submit: input.submit }),
        now,
        ...(input.log === undefined ? {} : { log: input.log })
      })
    } catch (error) {
      input.log?.('warn', 'Square hot topics market-info decision handling failed', {
        marker: 'mi.square-hot-topics.new-arrival', state: 'failed',
        reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
      })
    }
  }
}

export async function applyMarketInfoDecisionsAndNotify(input: Readonly<{
  store: SquareHotTopicsMarketInfoLedgerStore
  decisions: readonly SquareHotTopicsMarketInfoDecision[]
  capturedAt: string
  submit?: SquareHotTopicsNewArrivalSubmit
  now?: () => string
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}>): Promise<SquareHotTopicsNewArrivalNoticeResult> {
  const decided = input.decisions.filter((entry) => entry.marketInfo === true || entry.marketInfo === false)
  if (decided.length > 0) input.store.applyNewTopicsMarketInfo(decided)
  return notifyDecidedNewTopicsAfterMarketInfo({
    store: input.store,
    capturedAt: input.capturedAt,
    ...(input.submit === undefined ? {} : { submit: input.submit }),
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.log === undefined ? {} : { log: input.log })
  })
}

/**
 * 青尾 market-info 判出之后：只取账本里 `marketInfo===true` 且尚未推过的行，发一批手机通知；
 * 提交被接受才补 notified_at/record id。false 留在账本当已过滤记录、不占已推；
 * 未判（marketInfo 缺席）不推，等下一轮补问。
 */
export async function notifyDecidedNewTopicsAfterMarketInfo(input: Readonly<{
  store: SquareHotTopicsNewArrivalLedgerStore
  capturedAt: string
  submit?: SquareHotTopicsNewArrivalSubmit
  now?: () => string
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}>): Promise<SquareHotTopicsNewArrivalNoticeResult> {
  const decided = input.store.listNewTopics().filter((row) =>
    row.marketInfo === true && row.notifiedAt === undefined && row.notificationRecordId === undefined
    && row.pushAttemptedAt === undefined)
  if (decided.length === 0) return { state: 'skipped', reason: 'no-new-topics' }
  return notifySquareHotTopicsNewArrival({
    capturedAt: input.capturedAt,
    topics: decided.map((row) => ({
      slug: row.slug,
      topicTag: row.topicTag,
      topicUrl: row.topicUrl,
      rank: row.rank,
      ...(row.discussingCount === undefined ? {} : { discussingCount: row.discussingCount })
    })),
    ...(input.submit === undefined ? {} : { submit: input.submit }),
    markAttempted: (topics) => {
      input.store.markNewTopicsPushAttempted({
        slugs: topics.map((topic) => topic.slug),
        attemptedAt: (input.now ?? (() => new Date().toISOString()))()
      })
    },
    markNotified: (topics, notifiedAt, recordId) => {
      input.store.markNewTopicsNotified({
        slugs: topics.map((topic) => topic.slug),
        notifiedAt,
        notificationRecordId: recordId
      })
    },
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.log === undefined ? {} : { log: input.log })
  })
}
