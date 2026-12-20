import { expect, it } from 'vitest'
import { projectTriggerStatus, triggerStatusPolicy } from './triggerStatusProjection'

/** 读者时区固定下来：开盘时刻按它换算，用例不跟着跑测试的机器漂。 */
const TIME_ZONE = 'Asia/Shanghai'

const row = (overrides: Record<string, unknown> = {}) => ({
  triggerKey: 'calendar.refresh', reasonCode: 'significance-below-threshold', decision: 'skipped', createdAt: '2026-10-09T12:00:00.000Z', ...overrides
})
const run = (overrides: Record<string, unknown> = {}) => ({
  id: 'mi-ar-1', triggerKey: 'calendar.refresh', queuedAt: '2026-10-09T12:30:00.000Z', completedAt: '2026-10-09T12:31:00.000Z', ...overrides
})

it('states its version and the codes it can explain', () => {
  expect(triggerStatusPolicy.version).toBe('marketAnalysisTriggerStatusPolicy.v1')
  expect(Object.values(triggerStatusPolicy.explainableReasonCodes)).toContain('sentiment-stale')
  // Every slot the gate can be asked about, plus the historical startup key, which stays
  // explainable so rows recorded under it keep their line after the schedule replaced that path.
  expect(triggerStatusPolicy.explainableTriggerKeys).toEqual([
    'calendar.refresh', 'schedule.asia.open', 'schedule.europe.open', 'schedule.us.open', 'startup.refresh'
  ])
  for (const code of ['session-slot-asia', 'session-slot-europe', 'session-slot-us']) {
    expect(Object.values(triggerStatusPolicy.explainableReasonCodes)).toContain(code)
  }
  expect(Object.isFrozen(triggerStatusPolicy)).toBe(true)
})

it('says which open a session-slot run served, and whether it was a catch-up', () => {
  // The reader's question ("这个是欧洲盘吗？") came from this line: a 16:00 open analysed at 01:21 the
  // next morning read like a mistake because nothing said which open it was or that it was late.
  const europe = { triggerKey: 'schedule.europe.open', reasonCode: 'session-slot-europe', decision: 'queued', createdAt: '2026-10-13T17:21:16.780Z' }
  const delayed = projectTriggerStatus([europe], run({
    triggerKey: 'schedule.europe.open', queuedAt: '2026-10-13T17:21:16.919Z', completedAt: '2026-10-13T17:22:28.753Z'
  }), TIME_ZONE)
  expect(delayed?.slotOpenAt).toBe('2026-10-13T08:00:00.000Z')
  expect(delayed?.slotDelayed).toBe(true)

  // 可见判据（产品经理 2026-12-15 拍）：晚于开盘超过文案容忍（60 秒）就是迟到补跑。
  // 九分钟不再算准时——时间轴那一行本来就写着「这次晚 9 分开跑」，旧布尔与它自相矛盾。
  const lateByNineMinutes = projectTriggerStatus([{ ...europe, triggerKey: 'schedule.us.open', reasonCode: 'session-slot-us', createdAt: '2026-10-13T16:00:30.000Z' }],
    run({ triggerKey: 'schedule.us.open', queuedAt: '2026-10-13T16:09:00.000Z', completedAt: '2026-10-13T16:10:00.000Z' }), TIME_ZONE)
  expect(lateByNineMinutes?.slotOpenAt).toBe('2026-10-13T16:00:00.000Z')
  expect(lateByNineMinutes?.slotDelayed).toBe(true)
  // 秒级抖动不算：晚 30 秒仍是准时。
  const onTime = projectTriggerStatus([{ ...europe, triggerKey: 'schedule.us.open', reasonCode: 'session-slot-us', createdAt: '2026-10-13T16:00:00.000Z' }],
    run({ triggerKey: 'schedule.us.open', queuedAt: '2026-10-13T16:00:30.000Z', completedAt: '2026-10-13T16:01:00.000Z' }), TIME_ZONE)
  expect(onTime?.slotOpenAt).toBe('2026-10-13T16:00:00.000Z')
  expect(onTime?.slotDelayed).toBe(false)
  // A non-slot run carries neither field: nothing about it is session-shaped.
  expect(projectTriggerStatus([row()], run(), TIME_ZONE)).toEqual({ triggerKey: 'calendar.refresh', reasonCode: 'significance-below-threshold', decidedAt: '2026-10-09T12:00:00.000Z' })
})

it('explains the run with the newest decision for its own trigger key', () => {
  expect(projectTriggerStatus([row(), row({ reasonCode: 'significance-confirmed', decision: 'queued', createdAt: '2026-10-09T12:30:00.000Z' })], run(), TIME_ZONE))
    .toEqual({ triggerKey: 'calendar.refresh', reasonCode: 'significance-confirmed', decidedAt: '2026-10-09T12:30:00.000Z' })
})

it('attributes a manual run to the reader instead of to another key\u2019s decision', () => {
  // The reported defect: a 重新分析 row showed the staleness floor's "since the day before
  // yesterday" wording, because the group's newest explainable decision was the floor's.
  const floorRow = row({ triggerKey: 'schedule.asia.open', reasonCode: 'session-slot-asia', decision: 'queued', createdAt: '2026-10-12T07:02:09.203Z' })
  expect(projectTriggerStatus([floorRow], run({ triggerKey: 'manual.refresh', queuedAt: '2026-10-13T14:41:32.883Z', completedAt: '2026-10-13T14:42:55.801Z' }), TIME_ZONE))
    .toEqual({ triggerKey: 'manual.refresh', reasonCode: 'manual-request', decidedAt: '2026-10-13T14:41:32.883Z' })
  // A manual run is not session-shaped, so it carries no open: `withSlotOpen` only adds them for a
  // slot key, which is what keeps the wording honest.
  expect(projectTriggerStatus([floorRow], run({ triggerKey: 'manual.initial', queuedAt: '2026-10-13T14:41:32.883Z' }), TIME_ZONE)?.reasonCode).toBe('manual-request')
})

it('keeps the floor\u2019s own wording on a floor run', () => {
  const floorRow = row({ triggerKey: 'schedule.asia.open', reasonCode: 'session-slot-asia', decision: 'queued', createdAt: '2026-10-12T07:02:09.203Z' })
  // The open it served and whether it was late ride along with the wording.
  expect(projectTriggerStatus([floorRow], run({ triggerKey: 'schedule.asia.open', queuedAt: '2026-10-13T12:16:56.497Z', completedAt: '2026-10-13T12:17:44.957Z' }), TIME_ZONE))
    .toMatchObject({ triggerKey: 'schedule.asia.open', reasonCode: 'session-slot-asia', decidedAt: '2026-10-12T07:02:09.203Z', slotDelayed: true })
})

it('never borrows another key\u2019s decision, and never one made after the run finished', () => {
  expect(projectTriggerStatus([row({ reasonCode: 'interval-active' })], run({ triggerKey: 'schedule.asia.open' }), TIME_ZONE)).toBeNull()
  expect(projectTriggerStatus([row({ createdAt: '2026-10-09T13:00:00.000Z', reasonCode: 'interval-active' })], run(), TIME_ZONE)).toBeNull()
})

it('says nothing for a retired item-path run, even when its decision row is still in the ledger', () => {
  // 2026-11-27：条目触发整条删掉，它的两个键不再可解释。历史行还躺在账本里，但时间轴
  // 不再给这类运行配一句「为什么」——那会让人以为这条路还在跑。
  const itemRun = run({ triggerKey: 'macro.actual.first-confirmed', queuedAt: '2026-10-13T15:14:03.000Z', completedAt: '2026-10-13T15:14:48.000Z' })
  expect(projectTriggerStatus([row({ triggerKey: 'macro.actual.first-confirmed', reasonCode: 'severity-confirmed', decision: 'queued', createdAt: '2026-10-13T15:14:03.000Z' })], itemRun, TIME_ZONE))
    .toBeNull()
  const reviewRun = run({ triggerKey: 'market-reaction.15m', queuedAt: '2026-10-13T15:14:03.000Z', completedAt: '2026-10-13T15:14:48.000Z' })
  expect(projectTriggerStatus([row({ triggerKey: 'market-reaction.15m', reasonCode: 'market-reaction-confirmed', decision: 'queued', createdAt: '2026-10-13T15:14:03.000Z' })], reviewRun, TIME_ZONE))
    .toBeNull()
})

it('prefers the decision that names this run over one that merely precedes it in time', () => {
  // Same key, two decisions: only the one carrying this run's id caused it.
  const calendarRun = run({ id: 'mi-ar-67947ded', triggerKey: 'calendar.refresh', queuedAt: '2026-10-13T15:14:03.000Z', completedAt: '2026-10-13T15:14:48.000Z' })
  const ledger = [
    row({ triggerKey: 'calendar.refresh', reasonCode: 'calendar-unavailable', decision: 'skipped', createdAt: '2026-10-09T15:15:38.000Z', analysisRunId: null }),
    row({ triggerKey: 'calendar.refresh', reasonCode: 'significance-confirmed', decision: 'queued', createdAt: '2026-10-13T15:14:03.000Z', analysisRunId: 'mi-ar-67947ded' })
  ]
  expect(projectTriggerStatus(ledger, calendarRun, TIME_ZONE))
    .toEqual({ triggerKey: 'calendar.refresh', reasonCode: 'significance-confirmed', decidedAt: '2026-10-13T15:14:03.000Z' })
})

it('explains a module signal run from its own ledger row, by prefix', () => {
  // One key per rule, so the key cannot be listed in the policy array: without the prefix the
  // signal's run loses its line and the timeline shows a reason-less analysis.
  const key = 'signal.open-interest.oi-liquidation-proxy'
  const signalRun = run({ triggerKey: key, queuedAt: '2026-11-03T02:07:00.000Z', completedAt: '2026-11-03T02:08:00.000Z' })
  // 规则 id 从触发键第三段取：`signalBasis` 让那一行能说出「哪条规则」（用户名由渲染层给）。
  expect(projectTriggerStatus([row({ triggerKey: key, reasonCode: 'signal-high-triggered', decision: 'queued', createdAt: '2026-11-03T02:07:00.000Z' })], signalRun, TIME_ZONE))
    .toEqual({
      triggerKey: key, reasonCode: 'signal-high-triggered', decidedAt: '2026-11-03T02:07:00.000Z',
      // 这一行没有证据：只给规则 id，读数留空——绝不补一个看起来合理的数。
      signalBasis: { ruleId: 'oi-liquidation-proxy', readings: [] }
    })
  // A skipped signal explains the non-run too: that is the reader's "why was this not analysed".
  expect(projectTriggerStatus([row({ triggerKey: key, reasonCode: 'sentiment-stale', decision: 'skipped', createdAt: '2026-11-03T02:06:00.000Z' })], signalRun, TIME_ZONE)?.reasonCode)
    .toBe('sentiment-stale')
  // A key outside the registry stays unexplained: the prefix is the only thing added.
  const unknown = run({ triggerKey: 'future.unknown.key' })
  expect(projectTriggerStatus([row({ triggerKey: 'future.unknown.key' })], unknown, TIME_ZONE)).toBeNull()
})

it('says which rule fired, on which data day, with the readings it wrote — never a made-up number', () => {
  const key = 'signal.etf-flows.etf-flow-anomaly'
  const signalRun = run({ triggerKey: key, queuedAt: '2026-12-07T06:25:00.000Z', completedAt: null })
  // 账本行的证据：一条信号（数据日 12-04）+ 两个读数 + 两个覆盖率数（覆盖率不是读数）。
  const evidenceJson = JSON.stringify({
    signalCount: 1,
    signals: [{
      severity: 'medium', observedAt: '2026-12-04T00:00:00.000Z',
      window: { unit: 'trading-days', amount: 3, upperBoundMs: null },
      values: { netFlowUsd: -480_000_000, percent: -0.12, coveredDays: 3, requiredDays: 3 },
      moduleId: 'etf-flows', ruleId: 'etf-flow-anomaly', asset: 'btc'
    }]
  })
  const basis = projectTriggerStatus(
    [row({ triggerKey: key, reasonCode: 'signal-medium-triggered', decision: 'queued', createdAt: '2026-12-07T06:25:00.000Z', evidenceJson })],
    signalRun, TIME_ZONE
  )?.signalBasis
  // 规则 id 从触发键第三段取；数据日是信号自己的（ETF 交易日），不是扫描时刻。
  expect(basis?.ruleId).toBe('etf-flow-anomaly')
  expect(basis?.dataDay).toBe('2026-12-04')
  expect(basis?.readings).toEqual([{ key: 'netFlowUsd', value: -480_000_000 }, { key: 'percent', value: -0.12 }])

  // 证据读不出来：只给规则 id，读数留空——绝不补一个看起来合理的数。
  const unreadable = projectTriggerStatus(
    [row({ triggerKey: key, reasonCode: 'signal-medium-triggered', decision: 'queued', createdAt: '2026-12-07T06:25:00.000Z', evidenceJson: 'not-json' })],
    signalRun, TIME_ZONE
  )?.signalBasis
  expect(unreadable).toEqual({ ruleId: 'etf-flow-anomaly', readings: [] })
})

it('registers every reason a signal decision can carry, so the timeline can translate it', () => {
  for (const code of ['signal-high-triggered', 'signal-medium-triggered',
    'signal-freeze-unavailable']) {
    expect(Object.values(triggerStatusPolicy.explainableReasonCodes)).toContain(code)
  }
  // Budget refusals are the existing codes: a second synonym for the same limit is a second truth.
  expect(Object.values(triggerStatusPolicy.explainableReasonCodes)).not.toContain('signal-budget-exhausted')
})

it('says nothing for a run whose trigger key is not registered', () => {
  expect(projectTriggerStatus([row({ triggerKey: 'future.unknown.key' })], run({ triggerKey: 'future.unknown.key' }), TIME_ZONE)).toBeNull()
})

it('ignores codes the panel cannot translate rather than showing a raw token', () => {
  // `restart-expired` explains a run that was expired instead of published, so no row carries it.
  expect(projectTriggerStatus([row({ reasonCode: 'restart-expired' })], run(), TIME_ZONE)).toBeNull()
  expect(projectTriggerStatus([], run(), TIME_ZONE)).toBeNull()
  expect(projectTriggerStatus(undefined, run(), TIME_ZONE)).toBeNull()
})

it('says nothing when the entry\u2019s run cannot be read', () => {
  expect(projectTriggerStatus([row()], undefined, TIME_ZONE)).toBeNull()
})

it('applies the evidence options the caller injects (module closed set and member cap)', () => {
  const key = 'signal.etf-flows.etf-flow-anomaly'
  const signalRun = run({ triggerKey: key, queuedAt: '2026-12-07T06:25:00.000Z', completedAt: null })
  const evidenceJson = JSON.stringify({
    signalCount: 1,
    signals: [{
      severity: 'medium', observedAt: '2026-12-04T00:00:00.000Z',
      window: { unit: 'trading-days', amount: 3, upperBoundMs: null },
      values: { netFlowUsd: -480_000_000 },
      moduleId: 'etf-flows', ruleId: 'etf-flow-anomaly', asset: 'btc'
    }]
  })
  const ledger = [row({ triggerKey: key, reasonCode: 'signal-medium-triggered', decision: 'queued', createdAt: '2026-12-07T06:25:00.000Z', evidenceJson })]
  // 注入闭集里没有这个模块：证据判读不出，只给规则 id（不补读数）。
  expect(projectTriggerStatus(ledger, signalRun, TIME_ZONE, { allowedModules: ['open-interest'] })?.signalBasis)
    .toEqual({ ruleId: 'etf-flow-anomaly', readings: [] })
  // 注入闭集里认得它：照常读出数据日与读数。
  expect(projectTriggerStatus(ledger, signalRun, TIME_ZONE, { allowedModules: ['etf-flows'] })?.signalBasis)
    .toEqual({ ruleId: 'etf-flow-anomaly', dataDay: '2026-12-04', readings: [{ key: 'netFlowUsd', value: -480_000_000 }] })
})
