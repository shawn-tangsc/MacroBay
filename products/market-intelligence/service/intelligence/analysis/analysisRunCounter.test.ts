import { describe, expect, it } from 'vitest'
import { analysisRunCounterPolicy, countAnalysisRuns, countModelCallsToday, lastAutoRunAt } from './analysisRunCounter'

const now = '2026-10-09T12:00:00.000Z'
const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'mi-ledger-row', triggerKey: 'calendar.refresh', reasonCode: 'significance-confirmed', decision: 'queued', createdAt: now, ...overrides
})
const repository = (groups: Record<string, readonly ReturnType<typeof row>[]>) => ({
  listEventGroups: () => Object.keys(groups).map(id => ({ id })),
  listTriggerLedger: (eventGroupId: string) => groups[eventGroupId] ?? []
})

it('states its version and how compensation is recognised', () => {
  expect(analysisRunCounterPolicy.version).toBe('marketAnalysisRunCounterPolicy.v2')
  expect(analysisRunCounterPolicy.restartReasonPrefix).toBe('restart-')
  expect(Object.isFrozen(analysisRunCounterPolicy)).toBe(true)
})

it('counts delivered runs across every group, not per group', () => {
  const counts = countAnalysisRuns(repository({
    a: [row(), row({ createdAt: '2026-10-09T11:00:00.000Z' })],
    b: [row({ triggerKey: 'schedule.asia.open', reasonCode: 'session-slot' })]
  }), now)
  // The slot sits inside the hour too, so `hourRuns` counts it and the event-only hour does not.
  // The slot sits inside the hour too, so `hourRuns` counts it and the event-only hour does not.
  expect(counts).toEqual({
    hourRuns: 2, dayRuns: 3,
    eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {},
    calendarRunsToday: 2, calendarRunsThisHour: 1,
    scheduledRunsToday: 1
  })
})

it('counts a failed run and its retry as two lines: failures are never refunded', () => {
  // 一次运行一行、失败也计：重试是**新的**一行，不是把上一行改成成功。
  const counts = countAnalysisRuns(repository({
    a: [row({ id: 'mi-ledger-first' }), row({ id: 'mi-ledger-retry', createdAt: '2026-10-09T12:30:00.000Z' })]
  }), '2026-10-09T13:00:00.000Z')
  expect(counts.dayRuns).toBe(2)
  expect(counts.calendarRunsToday).toBe(2)
})

it('answers "how many model calls today" from the call record, not from the run count', () => {
  const calls = countModelCallsToday({
    analysisIo: { countCreatedSince: (iso: string) => {
      expect(iso).toBe('2026-10-09T00:00:00.000Z')
      return 7
    } }
  }, now)
  expect(calls).toEqual({ day: '2026-10-09', calls: 7 })
  // 没有 IO 记录（老库/未接）时如实报 0，不拿运行数冒充调用数。
  expect(countModelCallsToday({}, now)).toEqual({ day: '2026-10-09', calls: 0 })
})

it('ignores skips, other days, and restart compensation', () => {
  const counts = countAnalysisRuns(repository({
    a: [
      row({ decision: 'skipped', reasonCode: 'interval-active' }),
      row({ createdAt: '2026-10-08T12:00:00.000Z' }),
      row({ reasonCode: 'restart-initial-compensated' }),
      row({ reasonCode: 'restart-review-compensated', triggerKey: 'signal.etf-flows.three-day-outflow' }),
      row({ createdAt: '2026-10-09T13:00:00.000Z' })
    ]
  }), now)
  expect(counts).toEqual({ hourRuns: 1, dayRuns: 1, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 1, calendarRunsThisHour: 1, scheduledRunsToday: 0 })
})

it('counts only the last hour for the hourly gate', () => {
  const counts = countAnalysisRuns(repository({ a: [
    row({ createdAt: '2026-10-09T11:00:01.000Z' }),
    row({ createdAt: '2026-10-09T11:00:00.000Z' }),
    row({ createdAt: '2026-10-09T10:59:59.000Z' })
  ] }), now)
  // One millisecond inside the hour counts; exactly one hour ago has elapsed.
  expect(counts.hourRuns).toBe(1)
  expect(counts.dayRuns).toBe(3)
})

it('reports the group baseline from its latest delivered run', () => {
  const repo = repository({ a: [row({ createdAt: '2026-10-09T11:00:00.000Z' }), row({ createdAt: '2026-10-09T11:30:00.000Z' })] })
  expect(lastAutoRunAt(repo, 'a', now)).toBe('2026-10-09T11:30:00.000Z')
  // A skip is not a run: it must not open the coalescing window.
  expect(lastAutoRunAt(repository({ a: [row({ decision: 'skipped', createdAt: '2026-10-09T11:59:00.000Z' })] }), 'a', now)).toBeNull()
  expect(lastAutoRunAt(repo, 'missing', now)).toBeNull()
})

it('tolerates a repository without the optional readers', () => {
  expect(countAnalysisRuns({}, now)).toEqual({ hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 })
  expect(lastAutoRunAt({}, 'a', now)).toBeNull()
})

it('counts a delivered signal and a delivered item change on the event line', () => {
  // 两条路径都在同一种「已入队、不是补跑」的账本行上：信号由 requestSignalAnalysis 写一行
  // queued，条目触发由 registerMarketAnalysisRuntime 写一行 queued。谁漏写这一行，谁就在
  // 花模型调用却不占额度——这条用例把「该计的没计」钉在这里。
  const counts = countAnalysisRuns(repository({
    a: [
      row({ triggerKey: 'signal.open-interest.rule-1', reasonCode: 'signal-high-triggered' }),
      row({ triggerKey: 'signal.open-interest.oi-liquidation-proxy', reasonCode: 'severity-confirmed' })
    ],
    b: [row({ id: 'mi-ledger-row-2', triggerKey: 'signal.etf-flows.three-day-outflow', reasonCode: 'market-reaction-confirmed' })]
  }), now)
  expect(counts.eventRunsToday).toBe(3)
  expect(counts.eventRunsThisHour).toBe(3)
  expect(counts.calendarRunsToday).toBe(0)
  expect(counts.dayRuns).toBe(3)
})

it('groups the event line by module in the same pass that totals it', () => {
  // 12 次的上限按模块算（架构师 2026-11-28 裁 D），所以计数必须能分出模块这一维；分组用的
  // 是**同一次 filter**，两条账才对得上——各算一遍就会在某天多出一条谁也对不上的差。
  const counts = countAnalysisRuns(repository({
    a: [
      row({ triggerKey: 'signal.market-state.sharp-move-btc', reasonCode: 'signal-medium-triggered' }),
      row({ triggerKey: 'signal.market-state.sharp-move-eth', reasonCode: 'signal-medium-triggered' }),
      row({ triggerKey: 'signal.open-interest.oi-liquidation-proxy', reasonCode: 'signal-high-triggered' }),
      row({ triggerKey: 'calendar.refresh' })
    ]
  }), now)
  expect(counts.eventRunsToday).toBe(3)
  expect(counts.eventRunsTodayByModule).toEqual({ 'market-state': 2, 'open-interest': 1 })
  // 分组之和必须等于线合计：不等就说明有一行被算进了模块、却没算进线（或反过来）。
  expect(Object.values(counts.eventRunsTodayByModule).reduce((total, value) => total + value, 0)).toBe(counts.eventRunsToday)
})

describe('冻结失败不占事件线额度（架构师 2026-12-02 §3）', () => {
  const at = '2026-12-02T06:30:00.000Z'
  const row = (index: number, decision: string, reasonCode: string) => ({
    id: `row-${index}`, triggerKey: 'signal.news-sentiment.strong-story', reasonCode, decision,
    createdAt: '2026-12-02T06:05:00.000Z'
  })

  it('counts nothing when twelve attempts failed to freeze', () => {
    // 失败行翻成 skipped（reasonCode=signal-freeze-job-failed）之后必须退出计数：
    // 一次没跑成的尝试不该把整小时的额度吃掉。
    const repository = {
      listEventGroups: () => [{ id: 'g-1' }],
      listTriggerLedger: () => Array.from({ length: 12 }, (_, index) => row(index, 'skipped', 'signal-freeze-job-failed'))
    }
    const counts = countAnalysisRuns(repository as never, at)
    expect(counts.hourRuns).toBe(0)
    expect(counts.eventRunsThisHour).toBe(0)
    expect(counts.eventRunsToday).toBe(0)
  })
})

describe('额度按「交付时刻」划窗（收口 B）', () => {
  const at = '2026-12-02T06:30:00.000Z'
  const row = (overrides: Record<string, unknown>) => ({
    id: 'r-1', triggerKey: 'signal.news-sentiment.strong-story', reasonCode: 'signal-high-triggered',
    decision: 'queued', createdAt: '2026-12-02T02:00:00.000Z', ...overrides
  })
  const repo = (rows: readonly Record<string, unknown>[]) => ({
    listEventGroups: () => [{ id: 'g-1' }],
    listTriggerLedger: () => rows.map(row => ({
      id: String(row.id), triggerKey: String(row.triggerKey), reasonCode: String(row.reasonCode),
      decision: String(row.decision), createdAt: String(row.createdAt), deliveredAt: row.deliveredAt as string | null | undefined
    }))
  })

  it('counts a retried row in the hour it was actually delivered', () => {
    // 行是 02:00 建的，重试后交付时刻刷成 06:20 → 必须计入当前小时（否则 12 条/小时被绕过）。
    const counts = countAnalysisRuns(repo([row({ deliveredAt: '2026-12-02T06:20:00.000Z' })]), at)
    expect(counts.hourRuns).toBe(1)
    expect(counts.eventRunsThisHour).toBe(1)
  })

  it('falls back to created_at when the column is absent or null (old rows)', () => {
    expect(countAnalysisRuns(repo([row({})]), at).hourRuns).toBe(0)
    expect(countAnalysisRuns(repo([row({ deliveredAt: null })]), at).hourRuns).toBe(0)
  })
})

describe('合并窗基线取交付时刻（阻断 4）', () => {
  it('returns the delivered moment, not the creation moment, for a retried row', () => {
    const repo = {
      listEventGroups: () => [{ id: 'g-1' }],
      listTriggerLedger: () => [{
        id: 'r-1', triggerKey: 'signal.news-sentiment.strong-story', reasonCode: 'signal-high-triggered',
        decision: 'queued', createdAt: '2026-12-02T02:00:00.000Z',
        deliveredAt: '2026-12-02T06:20:00.000Z'
      }]
    }
    // 用创建时刻会得到一个偏早的基线，30 分钟合并窗就会把本该合并的两次拆开。
    expect(lastAutoRunAt(repo as never, 'g-1', '2026-12-02T06:30:00.000Z')).toBe('2026-12-02T06:20:00.000Z')
  })
})
