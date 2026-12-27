import type { AnalysisRunPort, SignalLedgerPort, SignalRequestPort } from '../contracts/newsSentimentPorts'
import type { NewsSentimentRecord } from '../schema/newsSentiment'
import { signalLedgerBaseKey, signalLedgerKeyVariants } from '@platform/ai/analysis-run/run/signalLedgerKeys'
import type { NewsAnalysisDispatchRow } from './newsAnalysisDispatchStore'
import { newsSentimentSignalOf, newsSentimentSignalWindow } from './newsSentimentSignals'
import { newsSentimentTriggerPolicy } from './newsSentimentTriggerPolicy'

/** dispatch 可重试的 skipped/failed 原因（窗口内）；其它原因与窗外一律终态。 */
export const NEWS_DISPATCH_RETRYABLE_REASONS: readonly string[] = Object.freeze([
  'market-state-cooldown',
  'signal-batch-oversized',
  'signal-freeze-job-failed',
  'signal-freeze-job-failed-transient',
  'signal-freeze-job-failed-permanent',
  'signal-repeated-failure-backoff',
  'sentiment-no-judgment'
])
export const NEWS_DISPATCH_MAX_ATTEMPTS = 3
export const NEWS_DISPATCH_RETRY_DELAY_MS = 10 * 60 * 1000
/**
 * 规则拒收（不是失败）的原因码：事件过时、有效评分低于进列表门槛。
 * 这些结果不会因重试而改变（重试只会让门槛/时效来回抖、白跑模型），dispatch 直接终态，不再重排。
 */
export const NEWS_DISPATCH_TERMINAL_REJECTION_REASONS: readonly string[] = Object.freeze([
  'analysis-event-stale',
  'analysis-news-score-below-threshold'
])

export type NewsSentimentDispatchStorePort = Readonly<{
  listOpenDispatches: () => readonly NewsAnalysisDispatchRow[]
  getDispatch: (itemId: string) => NewsAnalysisDispatchRow | undefined
  getLatestSentiment: (itemId: string, asOf: string) => NewsSentimentRecord | undefined
  markDispatchQueued: (input: Readonly<{ itemId: string; updatedAt: string }>) => number
  markDispatchRetryWait: (input: Readonly<{
    itemId: string
    reasonCode?: string
    attempts: number
    nextRetryAt: string
    updatedAt: string
  }>) => number
  markDispatchTerminal: (input: Readonly<{ itemId: string; reasonCode: string; terminalAt: string }>) => number
  markDispatchSucceeded: (input: Readonly<{ itemId: string; updatedAt: string }>) => number
}>

/** 触发请求返回后的 dispatch 落值（queued/duplicate/in-flight → queued；disabled → retry-wait）。 */
export function applyTriggerOutcomeToDispatch(input: Readonly<{
  store: NewsSentimentDispatchStorePort
  itemId: string
  outcome: Readonly<{ state: string }> | undefined
  now: string
}>): void {
  const outcome = input.outcome
  if (outcome === undefined) return
  if (outcome.state === 'queued' || outcome.state === 'duplicate' || outcome.state === 'in-flight') {
    input.store.markDispatchQueued({ itemId: input.itemId, updatedAt: input.now })
    return
  }
  if (outcome.state === 'disabled') {
    const row = input.store.getDispatch(input.itemId)
    const attempts = (row?.attempts ?? 0) + 1
    const nextRetryAt = new Date(Date.parse(input.now) + NEWS_DISPATCH_RETRY_DELAY_MS).toISOString()
    input.store.markDispatchRetryWait({ itemId: input.itemId, attempts, nextRetryAt, updatedAt: input.now })
  }
}


/**
 * 从已成功运行反解 `item:<itemId>` 旧 admission 条目（r57 P0 迁移修正）：
 * 只认 `status==='succeeded'` 且触发账本 `changeHash` 剥后缀后以 `item:` 开头的运行；
 * story 键的旧行不在这里（迁移只按 item 匹配 admission 行）。
 */
export function succeededItemIdsOfRuns(input: Readonly<{
  runs: readonly Readonly<{ id: string; status: string }>[]
  triggerOf?: (runId: string) => Readonly<{ changeHash: string }> | undefined
}>): readonly string[] {
  const ids = new Set<string>()
  for (const run of input.runs) {
    if (run.status !== 'succeeded') continue
    const changeHash = input.triggerOf?.(run.id)?.changeHash
    if (changeHash === undefined) continue
    const base = signalLedgerBaseKey(changeHash)
    if (!base.startsWith('item:')) continue
    const itemId = base.slice('item:'.length)
    if (itemId.length > 0) ids.add(itemId)
  }
  return [...ids]
}

export type NewsDispatchSweepResult = Readonly<{
  considered: number
  succeeded: number
  retried: number
  terminal: number
  waiting: number
}>

/**
 * 10 分钟一轮的 dispatch sweeper：对账 ledger/run 置 succeeded/terminal，窗口内有限重试（≤3 次），
 * 窗外置 terminal（原因用账本最后原因，否则 sentiment-stale）；终态后永不重排。
 */
export async function sweepNewsAnalysisDispatches(input: Readonly<{
  store: NewsSentimentDispatchStorePort
  ledger: SignalLedgerPort
  runs: AnalysisRunPort
  requestAnalysis: SignalRequestPort<'news-sentiment'>['request']
  now: () => string
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}>): Promise<NewsDispatchSweepResult> {
  const nowIso = input.now()
  const nowMs = Date.parse(nowIso)
  let succeeded = 0
  let retried = 0
  let terminal = 0
  let waiting = 0
  const open = input.store.listOpenDispatches()
  for (const row of open) {
    const publishedMs = Date.parse(row.publishedAt)
    const within = Number.isFinite(publishedMs) && Number.isFinite(nowMs)
      && nowMs - publishedMs <= newsSentimentTriggerPolicy.freshnessWindowMs
    const variants = signalLedgerKeyVariants(row.dedupeKey)
    const ledgerRows = input.ledger.listLatestSignalLedgerStates(variants)
    const latest = ledgerRows.find((entry) => variants.includes(entry.changeHash))
    const run = latest?.analysisRunId == null ? undefined : input.runs.getRun(latest.analysisRunId)
    if (run?.status === 'succeeded') {
      input.store.markDispatchSucceeded({ itemId: row.itemId, updatedAt: nowIso })
      succeeded += 1
      continue
    }
    if (run !== undefined && (run.status === 'queued' || run.status === 'running')) {
      if (row.state !== 'queued') input.store.markDispatchQueued({ itemId: row.itemId, updatedAt: nowIso })
      waiting += 1
      continue
    }
    const reason = latest?.reasonCode ?? (run?.status === 'failed' ? 'sentiment-no-judgment' : undefined)
    if (run?.status === 'failed' && run.failureCode !== null
      && run.failureCode !== undefined
      && NEWS_DISPATCH_TERMINAL_REJECTION_REASONS.includes(run.failureCode)) {
      // 规则拒收：直接终态（拒绝原因留档），不重排、不再花模型调用。
      input.store.markDispatchTerminal({
        itemId: row.itemId,
        reasonCode: run.failureCode,
        terminalAt: nowIso
      })
      terminal += 1
      continue
    }
    if (!within) {
      input.store.markDispatchTerminal({
        itemId: row.itemId,
        reasonCode: reason ?? 'sentiment-stale',
        terminalAt: nowIso
      })
      terminal += 1
      continue
    }
    const retryable = run?.status === 'failed'
      || latest === undefined
      || (latest.decision === 'skipped' && NEWS_DISPATCH_RETRYABLE_REASONS.includes(latest.reasonCode ?? ''))
      || row.state === 'pending'
    if (!retryable) {
      input.store.markDispatchTerminal({
        itemId: row.itemId,
        reasonCode: reason ?? 'sentiment-stale',
        terminalAt: nowIso
      })
      terminal += 1
      continue
    }
    if (row.attempts >= NEWS_DISPATCH_MAX_ATTEMPTS) {
      input.store.markDispatchTerminal({
        itemId: row.itemId,
        reasonCode: reason ?? 'sentiment-stale',
        terminalAt: nowIso
      })
      terminal += 1
      continue
    }
    if (row.nextRetryAt !== undefined && Date.parse(row.nextRetryAt) > nowMs) {
      waiting += 1
      continue
    }
    const record = input.store.getLatestSentiment(row.itemId, nowIso)
    if (record === undefined) {
      input.store.markDispatchTerminal({ itemId: row.itemId, reasonCode: 'sentiment-no-judgment', terminalAt: nowIso })
      terminal += 1
      continue
    }
    const signal = newsSentimentSignalOf(record, { asOf: nowIso, enabledAt: undefined })
    if (signal === undefined) {
      input.store.markDispatchTerminal({ itemId: row.itemId, reasonCode: 'sentiment-no-judgment', terminalAt: nowIso })
      terminal += 1
      continue
    }
    const attempts = row.attempts + 1
    const nextRetryAt = new Date(nowMs + NEWS_DISPATCH_RETRY_DELAY_MS).toISOString()
    try {
      const outcome = await input.requestAnalysis({
        signals: newsSentimentSignalWindow(signal),
        groupType: 'sentiment'
      })
      input.store.markDispatchRetryWait({
        itemId: row.itemId,
        attempts,
        nextRetryAt,
        updatedAt: nowIso
      })
      retried += 1
      input.log?.('info', 'MI_NEWS_DISPATCH_RETRY', { itemId: row.itemId, outcome: outcome.state, attempts })
    } catch (error) {
      input.store.markDispatchRetryWait({
        itemId: row.itemId,
        attempts,
        nextRetryAt,
        updatedAt: nowIso
      })
      retried += 1
      input.log?.('warn', 'MI_NEWS_DISPATCH_RETRY_FAILED', {
        itemId: row.itemId,
        attempts,
        reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
      })
    }
  }
  return { considered: open.length, succeeded, retried, terminal, waiting }
}
