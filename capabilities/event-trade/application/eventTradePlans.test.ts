import { afterEach, describe, expect, it } from 'vitest'

import { createEventTradeSqliteStore, type EventTradeStore } from '../store/eventTradeStore'
import { configureEventTradeStore } from './readModels'
import { publishCompletedEventTradePlans, queryEventTradePlan } from './eventTradePlans'
import type { EventTradeTriggerRuntime } from './eventTradeTriggers'

const NOW = '2026-12-25T07:00:00.000Z'
const EVENT_KEY = 'bull:us-fomc-decision|2027-01-27'

function plan(label: string): Record<string, unknown> {
  return {
    schemaVersion: 1,
    kind: 'plan',
    branches: [
      { id: 'hike-25', match: 'hike-25', label, condition: '≥25bp', tone: 'high', primary: true, base: false, probability: 70, calls: [] },
      { id: 'hold', match: 'hold', label: '维持', condition: '不变', tone: 'mid', primary: false, base: false, probability: 30, calls: [] }
    ]
  }
}

function runtimeFor(input: Readonly<{
  conclusions: readonly Readonly<{ analysisRunId: string; summaryRef: string | null }>[]
  runs: Readonly<Record<string, unknown>>
  summaries: Readonly<Record<string, unknown>>
  eventRefs?: readonly string[]
}>): EventTradeTriggerRuntime {
  return {
    requestAnalysis: async () => 'queued',
    listConclusions: () => input.conclusions,
    getRun: (id: string) => input.runs[id],
    getSummary: (id: string) => input.summaries[id],
    getEventGroup: () => ({ eventRefs: input.eventRefs ?? [EVENT_KEY] })
  }
}

function run(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id, status: 'succeeded', triggerKey: 'event-trade.plan', triggerEventKey: EVENT_KEY,
    eventGroupId: 'event-trade:group-1', snapshotId: 'snap-1', snapshotHash: 'a'.repeat(64),
    completedAt: '2026-12-25T06:30:00.000Z', ...overrides
  }
}

let store: EventTradeStore | undefined
afterEach(() => {
  configureEventTradeStore(undefined)
  store?.close()
  store = undefined
})

function setup(): EventTradeStore {
  store = createEventTradeSqliteStore(':memory:')
  configureEventTradeStore(store)
  return store
}

describe('event-trade 预案发布与读口', () => {
  it('已完成的 event-trade.plan → 落库最新预案；同一 run 不重复发布；新 run 覆盖并 version+1', async () => {
    const s = setup()
    s.upsertPhaseRun({ eventKey: EVENT_KEY, phase: 'plan', requestedAt: '2026-12-25T06:00:00.000Z', status: 'requested', eventName: '美联储议息会议' })
    const runtime = runtimeFor({
      conclusions: [{ analysisRunId: 'run-1', summaryRef: 'sum-1' }],
      runs: { 'run-1': run('run-1') },
      summaries: { 'sum-1': { eventTradePlan: plan('加息 25bp') } }
    })
    const first = await publishCompletedEventTradePlans({ now: NOW, runtime })
    expect(first).toEqual({ state: 'completed', published: 1, skipped: 0 })
    const view = queryEventTradePlan({ eventKey: EVENT_KEY, asOf: NOW })
    expect(view).toMatchObject({
      state: 'available', asOf: NOW,
      record: {
        eventKey: EVENT_KEY, eventName: '美联储议息会议', version: 1, runId: 'run-1',
        generatedAt: '2026-12-25T06:30:00.000Z', snapshot: { id: 'snap-1', sha256: 'a'.repeat(64) }
      }
    })
    if (view.state === 'available') {
      expect(view.record.plan.branches).toHaveLength(2)
      expect(view.record.plan.branches[0]).toMatchObject({ id: 'hike-25', label: '加息 25bp', primary: true, probability: 70 })
    }
    // 同一 run 再扫：不重复、不涨 version
    expect(await publishCompletedEventTradePlans({ now: NOW, runtime })).toEqual({ state: 'completed', published: 0, skipped: 0 })
    expect(s.getEventTradePlan(EVENT_KEY)?.version).toBe(1)
    // 新 run 晚一些完成 → 覆盖为最新版
    const newer = runtimeFor({
      conclusions: [{ analysisRunId: 'run-1', summaryRef: 'sum-1' }, { analysisRunId: 'run-2', summaryRef: 'sum-2' }],
      runs: {
        'run-1': run('run-1'),
        'run-2': run('run-2', { completedAt: '2026-12-25T08:00:00.000Z', snapshotId: 'snap-2' })
      },
      summaries: { 'sum-1': { eventTradePlan: plan('加息 25bp') }, 'sum-2': { eventTradePlan: plan('加息 50bp') } }
    })
    expect(await publishCompletedEventTradePlans({ now: '2026-12-25T08:01:00.000Z', runtime: newer }))
      .toEqual({ state: 'completed', published: 1, skipped: 0 })
    const latest = s.getEventTradePlan(EVENT_KEY)!
    expect(latest).toMatchObject({ version: 2, runId: 'run-2', snapshot: { id: 'snap-2' } })
    expect(latest.plan.branches[0]?.label).toBe('加息 50bp')
    expect(s.readEventTradePlans()).toHaveLength(1)
  })

  it('形状不合 / 缺 eventTradePlan / 失败运行不入库；eventKey 可从事件组回退', async () => {
    const s = setup()
    const runtime = runtimeFor({
      conclusions: [
        { analysisRunId: 'bad-shape', summaryRef: 's-bad' },
        { analysisRunId: 'no-plan', summaryRef: 's-none' },
        { analysisRunId: 'failed', summaryRef: 's-failed' },
        { analysisRunId: 'group-ref', summaryRef: 's-ok' }
      ],
      runs: {
        'bad-shape': run('bad-shape'),
        'no-plan': run('no-plan'),
        failed: run('failed', { status: 'failed' }),
        'group-ref': run('group-ref', { triggerEventKey: null })
      },
      summaries: {
        's-bad': { eventTradePlan: { schemaVersion: 1, kind: 'plan', branches: [{ id: 'x', match: 'x' }] } },
        's-none': { eventTradeCall: {} },
        's-failed': { eventTradePlan: plan('不该入库') },
        's-ok': { eventTradePlan: plan('有效预案') }
      }
    })
    const result = await publishCompletedEventTradePlans({ now: NOW, runtime })
    expect(result.state).toBe('completed')
    if (result.state === 'completed') {
      expect(result.published).toBe(1)
      expect(result.skipped).toBeGreaterThanOrEqual(2)
    }
    expect(s.getEventTradePlan(EVENT_KEY)).toMatchObject({ runId: 'group-ref' })
    expect(s.getEventTradePlan(EVENT_KEY)?.plan.branches[0]?.label).toBe('有效预案')
  })

  it('读口区分：确实没有（empty）/ 未接线或读不到（unavailable）/ 参数非法（unavailable）', () => {
    const s = setup()
    expect(queryEventTradePlan({ eventKey: EVENT_KEY })).toMatchObject({ state: 'empty', eventKey: EVENT_KEY })
    expect(queryEventTradePlan({ eventKey: EVENT_KEY, asOf: 'not-a-time' })).toEqual({ state: 'unavailable', reason: 'invalid-as-of' })
    expect(queryEventTradePlan({ eventKey: '   ' })).toEqual({ state: 'unavailable', reason: 'invalid-event-key' })
    s.close()
    expect(queryEventTradePlan({ eventKey: EVENT_KEY })).toEqual({ state: 'unavailable', reason: 'store-unreadable' })
    configureEventTradeStore(undefined)
    expect(queryEventTradePlan({ eventKey: EVENT_KEY })).toEqual({ state: 'unavailable', reason: 'not-wired' })
  })
})
