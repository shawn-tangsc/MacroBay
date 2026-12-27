import { describe, expect, it, vi } from 'vitest'

import type { NewsSentimentRecord } from '../schema/newsSentiment'
import type { NewsAnalysisDispatchRow } from './newsAnalysisDispatchStore'
import {
  applyTriggerOutcomeToDispatch,
  NEWS_DISPATCH_MAX_ATTEMPTS,
  NEWS_DISPATCH_RETRY_DELAY_MS,
  succeededItemIdsOfRuns,
  sweepNewsAnalysisDispatches
} from './newsSentimentDispatch'

const NOW = '2026-12-25T02:00:00.000Z'
const FRESH_PUBLISHED = '2026-12-25T01:00:00.000Z'
const STALE_PUBLISHED = '2026-12-24T20:00:00.000Z'

function record(itemId = 'item-a', publishedAt = FRESH_PUBLISHED): NewsSentimentRecord {
  return {
    itemId, sourceId: 'binance-square-news', publishedAt, scoredAt: '2026-12-25T01:01:00.000Z',
    polarity: 'neutral', confidence: 0, symbols: [], reasonCode: 'other', engine: 'model', caveats: [],
    promptVersion: 'news-admission-v1'
  } as unknown as NewsSentimentRecord
}

function harness(input: {
  rows: readonly Partial<NewsAnalysisDispatchRow>[]
  ledger?: readonly Readonly<{ changeHash: string; decision: string; reasonCode: string | null; analysisRunId: string | null }>[]
  runs?: Readonly<Record<string, string | Readonly<{ status: string; failureCode?: string | null }>>>
  record?: NewsSentimentRecord | undefined
  outcome?: { state: string }
}) {
  const rows = input.rows.map((row) => ({
    itemId: 'item-a', dedupeKey: 'item:item-a', publishedAt: FRESH_PUBLISHED,
    admittedAt: '2026-12-25T01:01:00.000Z', state: 'pending', attempts: 0, ...row
  })) as NewsAnalysisDispatchRow[]
  const store = {
    listOpenDispatches: () => rows,
    getDispatch: (itemId: string) => rows.find((row) => row.itemId === itemId),
    getLatestSentiment: () => input.record === undefined ? record() : input.record,
    markDispatchQueued: vi.fn(({ itemId }: { itemId: string }) => {
      const row = rows.find((entry) => entry.itemId === itemId); if (row) (row as { state: string }).state = 'queued'; return 1
    }),
    markDispatchRetryWait: vi.fn(({ itemId, attempts, nextRetryAt }: { itemId: string; attempts: number; nextRetryAt: string }) => {
      const row = rows.find((entry) => entry.itemId === itemId)
      if (row) Object.assign(row, { state: 'retry-wait', attempts, nextRetryAt })
      return 1
    }),
    markDispatchTerminal: vi.fn(({ itemId, reasonCode }: { itemId: string; reasonCode: string }) => {
      const row = rows.find((entry) => entry.itemId === itemId)
      if (row) Object.assign(row, { state: 'terminal', reasonCode })
      return 1
    }),
    markDispatchSucceeded: vi.fn(({ itemId }: { itemId: string }) => {
      const row = rows.find((entry) => entry.itemId === itemId); if (row) (row as { state: string }).state = 'succeeded'; return 1
    })
  }
  const requestAnalysis = vi.fn(async (_request: unknown) => (input.outcome ?? { state: 'queued' }) as never)
  const ledger = {
    listLatestSignalLedgerStates: vi.fn(() => input.ledger ?? [])
  }
  const runs = {
    getRun: vi.fn((id: string) => {
      const value = input.runs?.[id]
      if (value === undefined) return undefined
      return typeof value === 'string' ? { status: value } : value
    })
  }
  return { store, ledger, runs, requestAnalysis, rows }
}

describe('applyTriggerOutcomeToDispatch', () => {
  it('marks queued for queued/duplicate/in-flight and retry-wait for disabled', () => {
    const h = harness({ rows: [{ itemId: 'item-a' }, { itemId: 'item-b' }] })
    applyTriggerOutcomeToDispatch({ store: h.store, itemId: 'item-a', outcome: { state: 'queued' }, now: NOW })
    expect(h.store.getDispatch('item-a')?.state).toBe('queued')
    applyTriggerOutcomeToDispatch({ store: h.store, itemId: 'item-b', outcome: { state: 'disabled' }, now: NOW })
    expect(h.store.getDispatch('item-b')).toMatchObject({ state: 'retry-wait', attempts: 1, nextRetryAt: new Date(Date.parse(NOW) + NEWS_DISPATCH_RETRY_DELAY_MS).toISOString() })
  })
})

describe('succeededItemIdsOfRuns（旧 admission 行迁移的成功集合）', () => {
  it('collects item: ids from succeeded runs only, stripping retry suffixes and ignoring story keys/failed runs', () => {
    const ids = succeededItemIdsOfRuns({
      runs: [
        { id: 'run-1', status: 'succeeded' },
        { id: 'run-2', status: 'succeeded' },
        { id: 'run-3', status: 'succeeded' },
        { id: 'run-4', status: 'failed' },
        { id: 'run-5', status: 'running' }
      ],
      triggerOf: (id) => ({
        'run-1': { changeHash: 'item:item-succeeded:retry1' },
        'run-2': { changeHash: 'story:2026-12-20:item-story' },
        'run-3': { changeHash: 'item:item-succeeded-2#backoff' },
        'run-4': { changeHash: 'item:item-failed' },
        'run-5': { changeHash: 'item:item-running' }
      } as Record<string, { changeHash: string }>)[id]
    })
    expect(ids).toEqual(['item-succeeded', 'item-succeeded-2'])
  })
})

describe('sweepNewsAnalysisDispatches', () => {
  it('reconciles a succeeded run to succeeded and leaves no retry', async () => {
    const h = harness({
      rows: [{ itemId: 'item-a' }],
      ledger: [{ changeHash: 'item:item-a', decision: 'queued', reasonCode: 'sentiment-story-strong', analysisRunId: 'run-1' }],
      runs: { 'run-1': 'succeeded' }
    })
    const result = await sweepNewsAnalysisDispatches({ store: h.store, ledger: h.ledger, runs: h.runs, requestAnalysis: h.requestAnalysis, now: () => NOW })
    expect(result).toMatchObject({ considered: 1, succeeded: 1 })
    expect(h.rows[0]?.state).toBe('succeeded')
    expect(h.requestAnalysis).not.toHaveBeenCalled()
  })

  it('retries a failed/skipped run inside the window with attempts+1 and next_retry_at = now+10min', async () => {
    const h = harness({
      rows: [{ itemId: 'item-a', state: 'queued', attempts: 0 }],
      ledger: [{ changeHash: 'item:item-a', decision: 'skipped', reasonCode: 'market-state-cooldown', analysisRunId: null }],
      runs: {}
    })
    const result = await sweepNewsAnalysisDispatches({ store: h.store, ledger: h.ledger, runs: h.runs, requestAnalysis: h.requestAnalysis, now: () => NOW })
    expect(result).toMatchObject({ considered: 1, retried: 1 })
    expect(h.requestAnalysis).toHaveBeenCalledTimes(1)
    expect(h.rows[0]).toMatchObject({ state: 'retry-wait', attempts: 1, nextRetryAt: new Date(Date.parse(NOW) + NEWS_DISPATCH_RETRY_DELAY_MS).toISOString() })
  })

  it('does not retry before next_retry_at and terminalizes after the 3h window with the last ledger reason', async () => {
    const future = new Date(Date.parse(NOW) + 60_000).toISOString()
    const waiting = harness({
      rows: [{ itemId: 'item-a', state: 'retry-wait', attempts: 1, nextRetryAt: future }],
      ledger: [{ changeHash: 'item:item-a', decision: 'skipped', reasonCode: 'market-state-cooldown', analysisRunId: null }],
      runs: {}
    })
    await sweepNewsAnalysisDispatches({ store: waiting.store, ledger: waiting.ledger, runs: waiting.runs, requestAnalysis: waiting.requestAnalysis, now: () => NOW })
    expect(waiting.requestAnalysis).not.toHaveBeenCalled()
    expect(waiting.rows[0]?.state).toBe('retry-wait')

    const stale = harness({
      rows: [{ itemId: 'item-a', publishedAt: STALE_PUBLISHED, state: 'retry-wait', attempts: 1 }],
      ledger: [{ changeHash: 'item:item-a', decision: 'skipped', reasonCode: 'signal-batch-oversized', analysisRunId: null }],
      runs: {}
    })
    await sweepNewsAnalysisDispatches({ store: stale.store, ledger: stale.ledger, runs: stale.runs, requestAnalysis: stale.requestAnalysis, now: () => NOW })
    expect(stale.requestAnalysis).not.toHaveBeenCalled()
    expect(stale.rows[0]).toMatchObject({ state: 'terminal', reasonCode: 'signal-batch-oversized' })
  })

  it('terminalizes with sentiment-stale when the window is over and there is no ledger reason', async () => {
    const h = harness({ rows: [{ itemId: 'item-a', publishedAt: STALE_PUBLISHED }] })
    await sweepNewsAnalysisDispatches({ store: h.store, ledger: h.ledger, runs: h.runs, requestAnalysis: h.requestAnalysis, now: () => NOW })
    expect(h.rows[0]).toMatchObject({ state: 'terminal', reasonCode: 'sentiment-stale' })
  })

  it('stops retrying once attempts reach the cap', async () => {
    const h = harness({
      rows: [{ itemId: 'item-a', state: 'retry-wait', attempts: NEWS_DISPATCH_MAX_ATTEMPTS }],
      ledger: [{ changeHash: 'item:item-a', decision: 'skipped', reasonCode: 'market-state-cooldown', analysisRunId: null }],
      runs: {}
    })
    await sweepNewsAnalysisDispatches({ store: h.store, ledger: h.ledger, runs: h.runs, requestAnalysis: h.requestAnalysis, now: () => NOW })
    expect(h.requestAnalysis).not.toHaveBeenCalled()
    expect(h.rows[0]?.state).toBe('terminal')
  })

  it('规则拒收（过期/低分）不重试：failed 运行直接终态，不重排模型、不再 attempt', async () => {
    for (const failureCode of ['analysis-event-stale', 'analysis-news-score-below-threshold']) {
      const h = harness({
        rows: [{ itemId: 'item-a', state: 'queued', attempts: 0 }],
        ledger: [{ changeHash: 'item:item-a', decision: 'queued', reasonCode: null, analysisRunId: 'run-1' }],
        runs: { 'run-1': { status: 'failed', failureCode } }
      })
      const result = await sweepNewsAnalysisDispatches({
        store: h.store, ledger: h.ledger, runs: h.runs, requestAnalysis: h.requestAnalysis, now: () => NOW
      })
      expect(result, failureCode).toMatchObject({ considered: 1, terminal: 1, retried: 0 })
      expect(h.requestAnalysis, failureCode).not.toHaveBeenCalled()
      expect(h.rows[0], failureCode).toMatchObject({ state: 'terminal', reasonCode: failureCode })
    }
  })

  it('真失败（provider/shape 等）仍在窗口内重试：failed 运行重排 attempt+1', async () => {
    const h = harness({
      rows: [{ itemId: 'item-a', state: 'queued', attempts: 0 }],
      ledger: [{ changeHash: 'item:item-a', decision: 'queued', reasonCode: null, analysisRunId: 'run-1' }],
      runs: { 'run-1': { status: 'failed', failureCode: 'analysis-provider-error' } }
    })
    const result = await sweepNewsAnalysisDispatches({
      store: h.store, ledger: h.ledger, runs: h.runs, requestAnalysis: h.requestAnalysis, now: () => NOW
    })
    expect(result).toMatchObject({ considered: 1, retried: 1, terminal: 0 })
    expect(h.requestAnalysis).toHaveBeenCalledTimes(1)
    expect(h.rows[0]).toMatchObject({ state: 'retry-wait', attempts: 1 })
  })
})
