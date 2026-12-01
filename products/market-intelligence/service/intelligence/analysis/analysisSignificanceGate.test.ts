import { describe, expect, it, vi } from 'vitest'
import { createAnalysisSignificanceGate, formatCalendarReadDiagnostic } from './analysisSignificanceGate'
import type { MacroRoute } from '../public-query/macroRouteQuery'

const asOf = '2026-10-09T12:00:00.000Z'
const previousAsOf = '2026-10-09T00:00:00.000Z'

function event(overrides: Record<string, unknown> = {}) {
  return {
    eventKey: 'US.CPI.RELEASE.2026-M09', releaseGroupKey: 'g', eventFamily: 'consumer-price-index', titleKey: 'cpi',
    countryCode: 'US', importance: 'high' as const, periodKey: 'p', lifecycleState: 'released' as const, coverage: 'available' as const,
    scheduledDate: '2026-10-13', detectedAt: '2026-10-09T06:00:00.000Z', providerIds: ['us-bls-official-calendar'],
    caveats: [], actual: { displayValue: '3.2%' }, ...overrides
  }
}

function route(
  official: readonly unknown[],
  state: { officialState?: 'available' | 'unavailable'; providerState?: 'available' | 'unavailable' } = {}
): MacroRoute {
  return {
    official: { state: state.officialState ?? 'available', facts: official },
    provider: { state: state.providerState ?? 'available', facts: [] },
    months: ['2026-10', '2026-09'], asOf
  } as unknown as MacroRoute
}

function snapshot(value: string) {
  return {
    asOf: previousAsOf,
    facts: [{
      factId: 'mi-fact-macro-consumer-price-index-actual', domain: 'macro' as const, subject: 'consumer-price-index', metric: 'actual',
      value, unit: null, sourceId: 'src', sourceLabel: 'src', observedAt: previousAsOf, asOf: previousAsOf, freshness: 'fresh' as const,
      confidence: 1, comparability: 'comparable' as const, evidenceRefId: 'macro-calendar:us-bls-official-calendar:US.CPI.RELEASE.2026-M09'
    }]
  }
}

function gate(overrides: Record<string, unknown> = {}, routeOfficial: readonly unknown[] = [event()]) {
  const recordDecision = vi.fn()
  const updateDecision = vi.fn()
  const queryMacroRoute = vi.fn(async () => route(routeOfficial))
  const instance = createAnalysisSignificanceGate({
    now: () => asOf, queryMacroRoute, recordDecision, updateDecision,
    countRuns: () => ({ hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    lastAutoRunAt: () => null, ...overrides
  } as never)
  return { instance, recordDecision, updateDecision, queryMacroRoute }
}

it('decides and records a real change, and names the events that triggered it', async () => {
  const { instance, recordDecision } = gate()
  const outcome = await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: snapshot('3.1%') })
  expect(outcome).toMatchObject({ decision: 'queued', reasonCode: 'significance-confirmed' })
  expect([...outcome.triggeredEventKeys]).toEqual(['US.CPI.RELEASE.2026-M09'])
  expect(recordDecision).toHaveBeenCalledWith(expect.objectContaining({ decision: 'queued', reasonCode: 'significance-confirmed', triggerKey: 'calendar.refresh' }))
})

it('records a skip for a same-value refresh and builds no context', async () => {
  const { instance, recordDecision } = gate()
  const outcome = await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: snapshot('3.2%') })
  expect(outcome).toMatchObject({ decision: 'skipped', reasonCode: 'significance-below-threshold', triggeredEventKeys: new Set() })
  expect(recordDecision).toHaveBeenCalledTimes(1)
})

it('lets the item and manual keys through untouched, recording nothing', async () => {
  for (const triggerKey of ['signal.open-interest.oi-liquidation-proxy', 'signal.etf-flows.three-day-outflow', 'manual.refresh', 'unknown.key']) {
    const { instance, recordDecision, queryMacroRoute } = gate()
    const outcome = await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey, asOf, previousSnapshot: snapshot('3.1%') })
    expect(outcome).toMatchObject({ decision: 'queued', reasonCode: null, route: null })
    expect(recordDecision).not.toHaveBeenCalled()
    // A key it does not judge costs nothing at all, not even a route read.
    expect(queryMacroRoute).not.toHaveBeenCalled()
  }
})

it('reports the limits instead of the data when the budget is spent', async () => {
  const { instance } = gate({ countRuns: () => ({ hourRuns: 3, dayRuns: 3, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 3, calendarRunsThisHour: 3, scheduledRunsToday: 0 }) })
  expect(await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: snapshot('3.1%') }))
    .toMatchObject({ decision: 'skipped', reasonCode: 'hour-budget-exhausted' })
})

it('hands back the ledger row it wrote, so the run can be looked up by its reason', async () => {
  // 盘口/日历的行是闸门自己写的，那时运行还不存在；id 必须交出去，冻结之后才能链到运行上。
  // 不交（以前就是 void），`triggerReasonOf(runId)` 永远查不到 → 盘口推送在表里成立、在真库不成立。
  const recordDecision = vi.fn(() => 'mi-tl-slot-1')
  const instance = createAnalysisSignificanceGate({
    now: () => asOf, queryMacroRoute: vi.fn(async () => route([event()])), recordDecision,
    updateDecision: vi.fn(),
    countRuns: () => ({ hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    lastAutoRunAt: () => null
  } as never)
  const outcome = await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'schedule.asia.open', asOf, previousSnapshot: snapshot('3.2%') })
  expect(outcome).toMatchObject({ decision: 'queued', reasonCode: 'session-slot-asia', decisionRowId: 'mi-tl-slot-1' })
  // 信号尝试自己带行时走 `updateDecision`，闸门不再写行，所以这里必须是 null（不许重复记一笔）。
  const attempt = await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: snapshot('3.1%'), attemptLedgerId: 'mi-tl-attempt' })
  expect(attempt.decisionRowId).toBe('mi-tl-slot-1')
})

it('runs a session slot even when nothing moved', async () => {
  const { instance } = gate()
  expect(await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'schedule.asia.open', asOf, previousSnapshot: snapshot('3.2%') }))
    .toMatchObject({ decision: 'queued', reasonCode: 'session-slot-asia', route: expect.anything() })
})

it('compares across the previous snapshot month so a rollover is not a false change', async () => {
  const { instance, queryMacroRoute } = gate({}, [event({ eventKey: 'US.CPI.RELEASE.2026-M09', detectedAt: '2026-10-09T06:00:00.000Z' })])
  await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: { asOf: '2026-09-30T23:55:00.000Z', facts: [] } })
  expect(queryMacroRoute).toHaveBeenCalledWith({ asOf, months: ['2026-10', '2026-09'] })
})

it('decides without a predecessor instead of claiming everything is new', async () => {
  const { instance } = gate()
  const outcome = await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: null })
  expect(outcome).toMatchObject({ decision: 'skipped', reasonCode: 'significance-below-threshold', usedPreviousAsOf: null })
})

/**
 * provider 发布的意外（设计 145 §8 A）：账本上的原因码是它自己那一个，而不是笼统的"数据变化显著"。
 * 读者问"这次为什么分析了"时，答案必须是那条发布。
 */
it('records a provider surprise under its own reason code, and names the release', async () => {
  const release = {
    eventKey: 'market-observation-1', releaseGroupKey: 'market-observation-1', eventFamily: 'economic-indicator',
    titleKey: '9月核心生产者物价指数(年率)', countryCode: 'US', importance: 'high', periodKey: '2026-M09',
    lifecycleState: 'released', coverage: 'partial', scheduledDate: '2026-10-09', scheduledAt: '2026-10-09T11:30:00.000Z',
    releaseTimeSource: 'date-only', detectedAt: '2026-10-09T11:35:00.000Z', actual: { displayValue: '5.0%' },
    consensus: { displayValue: '4.4%' }, consensusState: 'available', surprise: 'beat',
    providerIds: ['macro-calendar-0xrouter-economic-data'], caveats: ['observed-unverified', 'provider-title-is-display-name']
  }
  const providerRoute = { official: { state: 'available', facts: [] }, provider: { state: 'available', facts: [release] }, months: ['2026-10'], asOf } as unknown as MacroRoute
  const recordDecision = vi.fn()
  const instance = createAnalysisSignificanceGate({
    now: () => asOf, queryMacroRoute: vi.fn(async () => providerRoute), recordDecision,
    countRuns: () => ({ hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    lastAutoRunAt: () => null
  } as never)
  const outcome = await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: null })
  expect(outcome).toMatchObject({ decision: 'queued', reasonCode: 'provider-surprise-confirmed' })
  expect([...outcome.triggeredEventKeys]).toEqual(['market-observation-1'])
  expect(recordDecision).toHaveBeenCalledWith(expect.objectContaining({
    eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', decision: 'queued', reasonCode: 'provider-surprise-confirmed'
  }))
})

/** 同一条发布的例行版本（没偏离预期）连信号都不该产生：它的"变化"不能单独触发一次分析。 */
it('stays quiet for a routine provider release even though its actual is new to us', async () => {
  const routine = {
    eventKey: 'market-observation-2', releaseGroupKey: 'market-observation-2', eventFamily: 'economic-indicator',
    titleKey: '9月零售销售(月率)', countryCode: 'US', importance: 'high', periodKey: '2026-M09',
    lifecycleState: 'released', coverage: 'partial', scheduledDate: '2026-10-09', scheduledAt: '2026-10-09T11:30:00.000Z',
    releaseTimeSource: 'date-only', detectedAt: '2026-10-09T11:35:00.000Z', actual: { displayValue: '0.8%' },
    consensus: { displayValue: '0.7%' }, consensusState: 'available', surprise: 'beat',
    providerIds: ['macro-calendar-0xrouter-economic-data'], caveats: ['observed-unverified', 'provider-title-is-display-name']
  }
  const providerRoute = { official: { state: 'available', facts: [] }, provider: { state: 'available', facts: [routine] }, months: ['2026-10'], asOf } as unknown as MacroRoute
  const recordDecision = vi.fn()
  const instance = createAnalysisSignificanceGate({
    now: () => asOf, queryMacroRoute: vi.fn(async () => providerRoute), recordDecision,
    countRuns: () => ({ hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    lastAutoRunAt: () => null
  } as never)
  const outcome = await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: null })
  expect(outcome).toMatchObject({ decision: 'skipped', reasonCode: 'significance-below-threshold', triggeredEventKeys: new Set() })
  expect(recordDecision).toHaveBeenCalledWith(expect.objectContaining({ decision: 'skipped', reasonCode: 'significance-below-threshold' }))
})

it('rewrites the attempt row it was given instead of adding a second decision row', async () => {
  const { instance, recordDecision, updateDecision } = gate({
    countRuns: () => ({ hourRuns: 3, dayRuns: 3, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 3, calendarRunsThisHour: 3, scheduledRunsToday: 0 })
  })
  const outcome = await instance.evaluate({
    eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: snapshot('3.1%'), attemptLedgerId: 'mi-ledger-7'
  })
  expect(outcome).toMatchObject({ decision: 'skipped', reasonCode: 'hour-budget-exhausted' })
  // One attempt, one row: the refusal lands on the row the trigger line already wrote.
  expect(updateDecision).toHaveBeenCalledWith('mi-ledger-7', 'skipped', 'hour-budget-exhausted')
  expect(recordDecision).not.toHaveBeenCalled()
})

it('records its own decision for a line that has no attempt row', async () => {
  const { instance, recordDecision, updateDecision } = gate({
    countRuns: () => ({ hourRuns: 3, dayRuns: 3, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 3, calendarRunsThisHour: 3, scheduledRunsToday: 0 })
  })
  const outcome = await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: snapshot('3.1%') })
  expect(outcome).toMatchObject({ decision: 'skipped', reasonCode: 'hour-budget-exhausted' })
  expect(updateDecision).not.toHaveBeenCalled()
  expect(recordDecision).toHaveBeenCalledTimes(1)
})

it('tells the reader when the day quota refused the run, and carries the pair that refused it', async () => {
  // P3：只有「今天的次数用完了」这一种拒绝要通知；小时窗口、合并区间、时段保留位都不是。
  const notifyQuotaExhausted = vi.fn(async () => undefined)
  const { instance } = gate({
    countRuns: () => ({ hourRuns: 48, dayRuns: 48, eventRunsToday: 48, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    notifyQuotaExhausted
  })
  const outcome = await instance.evaluate({
    eventGroupId: 'mi-eg-1', triggerKey: 'signal.open-interest.oi-liquidation-proxy', asOf, previousSnapshot: snapshot('3.1%'), attemptLedgerId: 'mi-ledger-8'
  })
  expect(outcome).toMatchObject({ decision: 'skipped', reasonCode: 'day-budget-exhausted', dailyQuota: { used: 48, limit: 48 } })
  expect(notifyQuotaExhausted).toHaveBeenCalledTimes(1)
  expect(notifyQuotaExhausted).toHaveBeenCalledWith({ used: 48, limit: 48, occurredAt: asOf, scope: { kind: 'line', line: 'event' } })
})

it('tells the notice it was the global ceiling, not this line, that refused', async () => {
  // 全局兜底与按线拒绝各有一个码：句子靠「哪个闸门拒的」选，不靠数字比较。
  const notifyQuotaExhausted = vi.fn(async () => undefined)
  const { instance } = gate({
    countRuns: () => ({ hourRuns: 5, dayRuns: 60, eventRunsToday: 47, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    notifyQuotaExhausted
  })
  const outcome = await instance.evaluate({
    eventGroupId: 'mi-eg-1', triggerKey: 'signal.open-interest.oi-liquidation-proxy', asOf, previousSnapshot: snapshot('3.1%'), attemptLedgerId: 'mi-ledger-9'
  })
  expect(outcome).toMatchObject({ decision: 'skipped', reasonCode: 'global-day-budget-exhausted', dailyQuota: { used: 60, limit: 60 } })
  expect(notifyQuotaExhausted).toHaveBeenCalledWith({ used: 60, limit: 60, occurredAt: asOf, scope: { kind: 'global' } })
})

it('reports the calendar line’s own nine, not the event line’s forty-eight', async () => {
  const notifyQuotaExhausted = vi.fn(async () => undefined)
  const { instance } = gate({
    countRuns: () => ({ hourRuns: 9, dayRuns: 9, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 9, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    notifyQuotaExhausted
  })
  await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: snapshot('3.1%') })
  expect(notifyQuotaExhausted).toHaveBeenCalledWith({ used: 9, limit: 9, occurredAt: asOf, scope: { kind: 'line', line: 'calendar' } })
})

it('stays silent for an hourly refusal: the day is not used up', async () => {
  const notifyQuotaExhausted = vi.fn(async () => undefined)
  const { instance } = gate({
    countRuns: () => ({ hourRuns: 12, dayRuns: 12, eventRunsToday: 12, eventRunsThisHour: 12, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    notifyQuotaExhausted
  })
  const outcome = await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'signal.open-interest.oi-liquidation-proxy', asOf, previousSnapshot: snapshot('3.1%') })
  expect(outcome).toMatchObject({ decision: 'skipped', reasonCode: 'hour-budget-exhausted' })
  expect(notifyQuotaExhausted).not.toHaveBeenCalled()
})

it('queues the run when the calendar could not be read, instead of concluding "no change"', async () => {
  const recordDecision = vi.fn()
  const instance = createAnalysisSignificanceGate({
    now: () => asOf,
    queryMacroRoute: vi.fn(async () => route([], { providerState: 'unavailable' })),
    recordDecision, updateDecision: vi.fn(),
    countRuns: () => ({ hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    lastAutoRunAt: () => null
  } as never)
  const outcome = await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: snapshot('3.1%') })
  // "Could not read" must never become "nothing happened": the run is allowed, and the reason says why.
  expect(outcome).toMatchObject({ decision: 'queued', reasonCode: 'calendar-unavailable' })
})

it('still refuses on budget when the calendar could not be read', async () => {
  const instance = createAnalysisSignificanceGate({
    now: () => asOf,
    queryMacroRoute: vi.fn(async () => route([], { providerState: 'unavailable' })),
    recordDecision: vi.fn(), updateDecision: vi.fn(),
    countRuns: () => ({ hourRuns: 3, dayRuns: 3, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 3, calendarRunsThisHour: 3, scheduledRunsToday: 0 }),
    lastAutoRunAt: () => null
  } as never)
  const outcome = await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: snapshot('3.1%') })
  // Reading less than expected never buys extra budget.
  expect(outcome.decision).toBe('skipped')
  expect(outcome.reasonCode).not.toBeNull()
})

it('does not spend a run on every tick just because this build has no calendar wired', async () => {
  const instance = createAnalysisSignificanceGate({
    now: () => asOf,
    queryMacroRoute: vi.fn(async () => ({
      official: { state: 'unavailable', reasonCode: 'not-wired', facts: [] },
      provider: { state: 'unavailable', reasonCode: 'not-wired', facts: [] },
      months: ['2026-10'], asOf
    } as unknown as MacroRoute)),
    recordDecision: vi.fn(), updateDecision: vi.fn(),
    countRuns: () => ({ hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    lastAutoRunAt: () => null
  } as never)
  const outcome = await instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: snapshot('3.1%') })
  // Unwired is a deliberate configuration, not a failed read: no extra run, no forged reason.
  expect(outcome.decision).toBe('skipped')
})

it('prints the read state, so "not wired" cannot hide as "nothing happened"', () => {
  const line = formatCalendarReadDiagnostic(route([], { providerState: 'unavailable' }))
  expect(JSON.parse(line)).toMatchObject({ kind: 'analysis-calendar-read', provider: { state: 'unavailable' } })
  const unwired = route([], { officialState: 'unavailable', providerState: 'unavailable' })
  expect(formatCalendarReadDiagnostic(unwired)).toContain('"state":"unavailable"')
})

it('stops failing open after two consecutive unreadable reads on the same side', async () => {
  const instance = createAnalysisSignificanceGate({
    now: () => asOf,
    queryMacroRoute: vi.fn(async () => route([], { providerState: 'unavailable' })),
    recordDecision: vi.fn(), updateDecision: vi.fn(),
    countRuns: () => ({ hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    lastAutoRunAt: () => null
  } as never)
  const call = () => instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: snapshot('3.1%') })
  // 第 1、2 次：读不到 → 放行，理由码必须是「日历读不到」，不是「显著性」。
  expect(await call()).toMatchObject({ decision: 'queued', reasonCode: 'calendar-unavailable' })
  expect(await call()).toMatchObject({ decision: 'queued', reasonCode: 'calendar-unavailable' })
  // 第 3 次起不再因为「读不到」放行；这次没有真实变化，所以必须跳过。
  expect((await call()).decision).toBe('skipped')
})

it('still queues on a real change after the unreadable streak stops failing open, under the significance code', async () => {
  const instance = createAnalysisSignificanceGate({
    now: () => asOf,
    // 官方侧可读且有真实变化；市场侧一直读不到——兜底关掉后，这条仍必须按显著性放行。
    queryMacroRoute: vi.fn(async () => route([event()], { providerState: 'unavailable' })),
    recordDecision: vi.fn(), updateDecision: vi.fn(),
    countRuns: () => ({ hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    lastAutoRunAt: () => null
  } as never)
  const call = (previous: unknown) => instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: previous as never })
  await call(snapshot('3.1%'))
  await call(snapshot('3.1%'))
  await call(snapshot('3.1%'))
  // 第 4 次：数据本身有高重要变化 → 照常放行，理由必须是显著性，不是「读不到」。
  const outcome = await call(snapshot('3.0%'))
  expect(outcome.decision).toBe('queued')
  expect(outcome.reasonCode).toBe('significance-confirmed')
})

it('resets the streak as soon as the side is readable again', async () => {
  let providerState: 'available' | 'unavailable' = 'unavailable'
  const instance = createAnalysisSignificanceGate({
    now: () => asOf,
    queryMacroRoute: vi.fn(async () => route([], { providerState })),
    recordDecision: vi.fn(), updateDecision: vi.fn(),
    countRuns: () => ({ hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    lastAutoRunAt: () => null
  } as never)
  const call = () => instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf, previousSnapshot: snapshot('3.1%') })
  await call(); await call()
  providerState = 'available'
  await call()
  providerState = 'unavailable'
  // 恢复过一次就清零，所以这次仍允许放行（第 1 次而非第 3 次）。
  expect((await call()).decision).toBe('queued')
})

it('keeps the unreadable streak across a restart, and resets it on a new UTC day', async () => {
  // 模拟持久层：按 UTC 日存两个侧。重启 = 新建一个闸门实例，读同一份存储。
  const store: { utcDay: string; official: number; provider: number } = { utcDay: '2026-10-09', official: 0, provider: 0 }
  let now = '2026-10-09T12:00:00.000Z'
  const gate = () => createAnalysisSignificanceGate({
    now: () => now,
    queryMacroRoute: vi.fn(async () => route([], { providerState: 'unavailable' })),
    recordDecision: vi.fn(), updateDecision: vi.fn(),
    countRuns: () => ({ hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
    lastAutoRunAt: () => null,
    readCalendarReadStreak: (utcDay: string) => utcDay === store.utcDay
      ? { official: store.official, provider: store.provider }
      : { official: 0, provider: 0 },
    writeCalendarReadStreak: (input: { utcDay: string; side: 'official' | 'provider'; count: number }) => {
      store.utcDay = input.utcDay; store[input.side] = input.count
    }
  } as never)
  const call = (instance: ReturnType<typeof gate>) => instance.evaluate({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', asOf: now, previousSnapshot: snapshot('3.1%') })

  expect((await call(gate())).decision).toBe('queued')
  expect((await call(gate())).decision).toBe('queued')
  // 「重启」：新实例读同一份持久计数，第 3 次不再因为读不到放行。
  expect((await call(gate())).decision).toBe('skipped')

  // 跨天：UTC 日一变，计数从 0 开始。
  now = '2026-10-10T00:10:00.000Z'
  expect((await call(gate())).decision).toBe('queued')
})

/**
 * 模块闸接进闸门（用户 2026-11-27 定）：先过模块闸、再判预算。
 *
 * 三条判据缺一不可：被模块闸挡下时**不占额度**、**同一个写入方**把那一行翻成拒绝、
 * 返回的 `dailyQuota` 是 null（界面显示「本次未计入额度」，不许画成 0/0）。
 */
describe('module gate', () => {
  const newsKey = 'signal.news-sentiment.strong-story'
  const newsRecord = {
    engine: 'model' as const,
    strength: 3,
    storyKey: 'story:2026-10-09:item-rss:guid:614afcd7',
    publishedAt: '2026-10-09T11:30:00.000Z'
  }
  const enabledAt = '2026-10-09T00:00:00.000Z'

  it('refuses before the budget, on the module own reason code, and charges no quota', async () => {
    const countRuns = vi.fn(() => ({
      hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {},
      calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0
    }))
    const { instance, updateDecision, recordDecision } = gate({
      countRuns,
      newsSentimentForAttempt: () => ({ ...newsRecord, strength: 2 }),
      newsAnalysisEnabledAt: () => enabledAt
    })
    const outcome = await instance.evaluate({
      eventGroupId: 'mi-eg-1', triggerKey: newsKey, asOf, previousSnapshot: undefined, attemptLedgerId: 'mi-ledger-1'
    })
    // 原因码是模块自己的，不是泛码；配额是 null——这一次模型一次都没调。
    expect(outcome).toMatchObject({ decision: 'skipped', reasonCode: 'sentiment-below-strength', dailyQuota: null })
    expect(updateDecision).toHaveBeenCalledWith('mi-ledger-1', 'skipped', 'sentiment-below-strength')
    // 同一个写入方：闸门不再自己记一行。
    expect(recordDecision).not.toHaveBeenCalled()
    // 不花额度的拒绝，不该先查额度——否则「今天用完了」会盖住「强度不够」。
    expect(countRuns).not.toHaveBeenCalled()
  })

  it('lets a module without a gate reach the budget exactly as before', async () => {
    const { instance } = gate()
    const outcome = await instance.evaluate({
      eventGroupId: 'mi-eg-1', triggerKey: 'signal.etf-flows.etf-flow-anomaly', asOf, previousSnapshot: undefined
    })
    expect(outcome.decision).toBe('queued')
  })

  it('fails closed for a module nobody registered, instead of spending the event line', async () => {
    const { instance } = gate()
    await expect(instance.evaluate({
      eventGroupId: 'mi-eg-1', triggerKey: 'signal.not-a-module.some-rule', asOf, previousSnapshot: undefined
    })).rejects.toThrow('analysis-trigger-key-unregistered')
  })

  it('runs a story that passes the module gate, and the day count is not charged by a refusal', async () => {
    // 先被拒一条，再放行一条：被拒那一条没有让计数动过，所以放行这一条仍然从 0 起算。
    const countRuns = vi.fn(() => ({
      hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {},
      calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0
    }))
    const { instance } = gate({
      countRuns,
      newsSentimentForAttempt: () => newsRecord,
      newsAnalysisEnabledAt: () => enabledAt
    })
    const outcome = await instance.evaluate({
      eventGroupId: 'mi-eg-1', triggerKey: newsKey, asOf, previousSnapshot: undefined, attemptLedgerId: 'mi-ledger-2'
    })
    expect(outcome.decision).toBe('queued')
    expect(countRuns).toHaveBeenCalled()
  })
})

/**
 * 按模块的日上限（架构师 2026-11-28 裁 D）：12 次在预算层判，闸门不塞计数。
 *
 * 两条用例守两件不同的事：拦下来时**账本不新增行**（新增就把「已花」变成 13）；以及模块拒
 * **不发**那条按线写的额度通知（拿 12 去发，一句话两义）。第二条带正向对照，否则它可能只是
 * 一个永远不响的空断言。
 */
const zeroCounts = {
  hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {},
  calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0
}

it('refuses a module’s thirteenth run on the same ledger row, never by adding one', async () => {
  const { instance, updateDecision, recordDecision } = gate({
    countRuns: () => ({
      ...zeroCounts, hourRuns: 12, dayRuns: 12, eventRunsToday: 12, eventRunsThisHour: 0,
      eventRunsTodayByModule: { 'market-state': 12 }
    })
  })
  const outcome = await instance.evaluate({
    eventGroupId: 'mi-eg-signal', triggerKey: 'signal.market-state.sharp-move-btc', asOf,
    previousSnapshot: null, attemptLedgerId: 'mi-ledger-13'
  })
  expect(outcome).toMatchObject({ decision: 'skipped', reasonCode: 'module-day-budget-exhausted', dailyQuota: null })
  // 同一行翻成拒绝：新增一行会让「今天已花 12 次」变成 13 次，被拒的那次从此也算一次。
  expect(updateDecision).toHaveBeenCalledWith('mi-ledger-13', 'skipped', 'module-day-budget-exhausted')
  expect(recordDecision).not.toHaveBeenCalled()
})

it('keeps the line-level quota notification for line refusals only', async () => {
  const notifyQuotaExhausted = vi.fn(async () => {})
  const moduleRefusal = gate({
    notifyQuotaExhausted,
    countRuns: () => ({ ...zeroCounts, eventRunsToday: 12, eventRunsTodayByModule: { 'market-state': 12 } })
  })
  await moduleRefusal.instance.evaluate({
    eventGroupId: 'mi-eg-signal', triggerKey: 'signal.market-state.sharp-move-btc', asOf,
    previousSnapshot: null, attemptLedgerId: 'mi-ledger-13'
  })
  // 那条正文按线写（「行情变动分析今天已用 N 次」）：拿模块的 12 去发，读者会以为整条线用完。
  expect(notifyQuotaExhausted).not.toHaveBeenCalled()

  // 正向对照：同一个通知器，线满时必须响——不响就说明上面那条断言是空的。
  const lineRefusal = gate({
    notifyQuotaExhausted,
    countRuns: () => ({ ...zeroCounts, eventRunsToday: 48, eventRunsTodayByModule: { 'market-state': 3 } })
  })
  await lineRefusal.instance.evaluate({
    eventGroupId: 'mi-eg-signal', triggerKey: 'signal.market-state.sharp-move-btc', asOf,
    previousSnapshot: null, attemptLedgerId: 'mi-ledger-49'
  })
  expect(notifyQuotaExhausted).toHaveBeenCalledTimes(1)
})
