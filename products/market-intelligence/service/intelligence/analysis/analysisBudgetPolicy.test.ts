import { expect, it } from 'vitest'
import { analysisBudgetPolicy, decideBudget, type AnalysisBudgetInput } from './analysisBudgetPolicy'
import { analysisUpstreamRetryPolicy } from './analysisUpstreamRetry'
import { marketAnalysisJobPolicy } from '../jobs/registerMarketAnalysisJobs'

const now = '2026-10-09T12:00:00.000Z'
/** Enough headroom that only the rule under test can skip. */
const roomy: Omit<AnalysisBudgetInput, 'triggerKey'> = {
  now, lastAutoRunAt: null, hourRuns: 0, dayRuns: 0,
  eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {},
  calendarRunsToday: 0, calendarRunsThisHour: 0,
  scheduledRunsToday: 0
}
const calendar = (overrides: Partial<AnalysisBudgetInput> = {}) => decideBudget({ triggerKey: 'calendar.refresh', ...roomy, ...overrides })
const event = (overrides: Partial<AnalysisBudgetInput> = {}) => decideBudget({ triggerKey: 'signal.open-interest.oi-liquidation-proxy', ...roomy, ...overrides })
const slot = (overrides: Partial<AnalysisBudgetInput> = {}) => decideBudget({ triggerKey: 'schedule.asia.open', ...roomy, ...overrides })
const signal = (overrides: Partial<AnalysisBudgetInput> = {}) => decideBudget({ triggerKey: 'signal.open-interest.oi-liquidation-proxy', ...roomy, ...overrides })

it('states every quota in one frozen policy, one line at a time', () => {
  expect(analysisBudgetPolicy.version).toBe('marketAnalysisBudgetPolicy.v4')
  expect(analysisBudgetPolicy.lineQuotas.event).toEqual({ daily: 48, hourly: 12, coalesce: false })
  expect(analysisBudgetPolicy.lineQuotas.calendar).toEqual({ daily: 9, hourly: 3, coalesce: true })
  expect(analysisBudgetPolicy.reservedScheduledRunsPerDay).toBe(3)
  // The global gate is the approved ceiling (higher than the two lines' sum), not a third budget
  // the lines compete for: it only refuses once the whole day or hour has been spent.
  expect(analysisBudgetPolicy.maximumDailyRuns).toBe(60)
  expect(analysisBudgetPolicy.maximumHourlyRuns).toBe(15)
  expect(analysisBudgetPolicy.dayWindow).toBe('utc-calendar-day')
  expect(Object.isFrozen(analysisBudgetPolicy)).toBe(true)
  expect(Object.isFrozen(analysisBudgetPolicy.lineQuotas.event)).toBe(true)
})

it('gives each line its own daily quota, and lets neither spend the other', () => {
  expect(event({ eventRunsToday: 47 })).toEqual({ decision: 'queued', reasonCode: null })
  expect(event({ eventRunsToday: 48 })).toEqual({ decision: 'skipped', reasonCode: 'day-budget-exhausted', dailyQuota: { used: 48, limit: 48 } })
  expect(calendar({ calendarRunsToday: 8 })).toEqual({ decision: 'queued', reasonCode: null })
  expect(calendar({ calendarRunsToday: 9 })).toEqual({ decision: 'skipped', reasonCode: 'day-budget-exhausted', dailyQuota: { used: 9, limit: 9 } })
  // The old arrangement counted the calendar line against the event line's total: a busy event day
  // ate all nine calendar calls. A full event day must not move the calendar line at all.
  expect(calendar({ eventRunsToday: 48, calendarRunsToday: 8 })).toEqual({ decision: 'queued', reasonCode: null })
  expect(event({ eventRunsToday: 47, calendarRunsToday: 9 })).toEqual({ decision: 'queued', reasonCode: null })
})

it('gives each line its own hourly quota', () => {
  expect(event({ eventRunsThisHour: 11 })).toEqual({ decision: 'queued', reasonCode: null })
  expect(event({ eventRunsThisHour: 12 })).toEqual({ decision: 'skipped', reasonCode: 'hour-budget-exhausted' })
  expect(calendar({ calendarRunsThisHour: 2 })).toEqual({ decision: 'queued', reasonCode: null })
  expect(calendar({ calendarRunsThisHour: 3 })).toEqual({ decision: 'skipped', reasonCode: 'hour-budget-exhausted' })
  // A line inside its own hourly quota is still refused once the whole hour is spent — that is the
  // global gate, and it is what lets the combined guard be deleted without losing a ceiling.
  expect(event({ hourRuns: 14, eventRunsThisHour: 4 })).toEqual({ decision: 'queued', reasonCode: null })
  expect(event({ hourRuns: 15, eventRunsThisHour: 4 })).toEqual({ decision: 'skipped', reasonCode: 'hour-budget-exhausted' })
})

it('declares the coalescing window per line: calendar obeys it, the item line does not', () => {
  const recent = '2026-10-09T11:45:00.000Z'
  expect(calendar({ lastAutoRunAt: recent })).toEqual({ decision: 'skipped', reasonCode: 'interval-active' })
  // The item path already carries its own 30-minute phase cooldown; a second window here would
  // refuse attempts the old gate allowed, which is not an equivalent migration.
  expect(event({ lastAutoRunAt: recent })).toEqual({ decision: 'queued', reasonCode: null })
})

it('lets a slot through every quota but its own daily reserve', () => {
  expect(slot({ hourRuns: 99, dayRuns: 99, eventRunsToday: 48, calendarRunsToday: 9, lastAutoRunAt: now }))
    .toEqual({ decision: 'queued', reasonCode: null })
  expect(slot({ scheduledRunsToday: 2 })).toEqual({ decision: 'queued', reasonCode: null })
  expect(slot({ scheduledRunsToday: 3 })).toEqual({ decision: 'skipped', reasonCode: 'schedule-reserve-exhausted' })
})

it('never limits a manual request', () => {
  const exhausted = { hourRuns: 99, dayRuns: 99, eventRunsToday: 99, eventRunsThisHour: 99, calendarRunsToday: 99, calendarRunsThisHour: 99, scheduledRunsToday: 99, lastAutoRunAt: now }
  expect(decideBudget({ triggerKey: 'manual.refresh', ...roomy, ...exhausted })).toEqual({ decision: 'queued', reasonCode: null })
  expect(decideBudget({ triggerKey: 'manual.initial', ...roomy, ...exhausted })).toEqual({ decision: 'queued', reasonCode: null })
})

it('treats an unregistered key as the calendar line, never the generous one', () => {
  // A future source must be registered to get the item line's 48 a day; by default it is strict.
  expect(decideBudget({ triggerKey: 'future.unknown.key', ...roomy, calendarRunsToday: 9 }))
    .toEqual({ decision: 'skipped', reasonCode: 'day-budget-exhausted', dailyQuota: { used: 9, limit: 9 } })
  expect(decideBudget({ triggerKey: 'future.unknown.key', ...roomy, eventRunsToday: 47 }))
    .toEqual({ decision: 'queued', reasonCode: null })
})

it('puts every module signal on the event line, not the calendar\u2019s nine a day', () => {
  // The registration itself: a signal spends the event line's counts, so a busy calendar cannot
  // silence the signals and the signals cannot empty the calendar.
  expect(signal({ eventRunsToday: 47 })).toEqual({ decision: 'queued', reasonCode: null })
  expect(signal({ eventRunsToday: 48 })).toEqual({ decision: 'skipped', reasonCode: 'day-budget-exhausted', dailyQuota: { used: 48, limit: 48 } })
  expect(signal({ eventRunsThisHour: 11 })).toEqual({ decision: 'queued', reasonCode: null })
  expect(signal({ eventRunsThisHour: 12 })).toEqual({ decision: 'skipped', reasonCode: 'hour-budget-exhausted' })
  // A spent calendar line does not touch it.
  expect(signal({ calendarRunsToday: 9, calendarRunsThisHour: 3 })).toEqual({ decision: 'queued', reasonCode: null })
  // And it does not inherit the calendar's coalescing window: the signal path carries its own
  // cooldown, so a second window here would refuse attempts it never refused before.
  expect(signal({ lastAutoRunAt: '2026-10-09T11:45:00.000Z' })).toEqual({ decision: 'queued', reasonCode: null })
})

it('fails closed on counts or instants it cannot trust', () => {
  expect(calendar({ hourRuns: -1 })).toEqual({ decision: 'skipped', reasonCode: 'invalid-budget-input' })
  expect(calendar({ dayRuns: 1.5 })).toEqual({ decision: 'skipped', reasonCode: 'invalid-budget-input' })
  expect(calendar({ calendarRunsToday: Number.NaN })).toEqual({ decision: 'skipped', reasonCode: 'invalid-budget-input' })
  expect(event({ eventRunsThisHour: Number.NaN })).toEqual({ decision: 'skipped', reasonCode: 'invalid-budget-input' })
  expect(calendar({ now: '2026-10-09T12:00:00Z' })).toEqual({ decision: 'skipped', reasonCode: 'invalid-budget-input' })
  expect(calendar({ lastAutoRunAt: 'not-an-instant' })).toEqual({ decision: 'skipped', reasonCode: 'invalid-budget-input' })
})

/**
 * 记账口径只写在声明里，根数是别人的：一个运行内几次调用归 `analysisUpstreamRetryPolicy`，
 * job 重试几次归 `marketAnalysisJobPolicy`。这里钉「声明的数与那两处一致」，改了一边而另一边
 * 忘了改时红，而不是让读者看到的「最多 9 次」慢慢变成假话。
 */
it('accounts by run (failures included) and derives the worst case from the retry policies', () => {
  expect(analysisBudgetPolicy.accounting.unit).toBe('run')
  expect(analysisBudgetPolicy.accounting.failuresCount).toBe(true)
  expect(analysisBudgetPolicy.accounting.modelCallsPerRun).toBe(analysisUpstreamRetryPolicy.maximumCallsPerRun)
  expect(analysisBudgetPolicy.accounting.jobAttempts).toBe(marketAnalysisJobPolicy.runRetryPolicy.maxAttempts)
  expect(analysisBudgetPolicy.accounting.worstCaseModelCallsPerRun)
    .toBe(analysisUpstreamRetryPolicy.maximumCallsPerRun * marketAnalysisJobPolicy.runRetryPolicy.maxAttempts)
})

it('lets a per-item news reading through even when every automatic quota is spent', () => {
  // R39 §6：手动解读不占自动额度，但 IO 行照写（用量由模型调用那一层 +1）。
  expect(decideBudget({
    triggerKey: 'news.manual', ...roomy,
    hourRuns: analysisBudgetPolicy.maximumHourlyRuns, dayRuns: analysisBudgetPolicy.maximumDailyRuns,
    eventRunsToday: 48, calendarRunsToday: 9
  })).toEqual({ decision: 'queued', reasonCode: null })
})

/**
 * 按模块的日上限（架构师 2026-11-28 裁 D：12 次不进模块闸，进预算层）。
 *
 * 三种情形必须分开：线还有余量时是模块码、线自己也满了是线码、没声明额度的模块与今天一样。
 * 第三条是反向守卫——它证明这是「按模块」的额度，不是又一条线合计。
 */
const marketState = (overrides: Partial<AnalysisBudgetInput> = {}) =>
  decideBudget({ triggerKey: 'signal.market-state.sharp-move-btc', ...roomy, ...overrides })

it('caps one module’s day inside the event line, and names the module instead of the line', () => {
  expect(marketState({ eventRunsToday: 11, eventRunsTodayByModule: { 'market-state': 11 } }))
    .toEqual({ decision: 'queued', reasonCode: null })
  // 到 12 就用完，第 13 次被拒；**不带** dailyQuota：那条通知正文是按线写的，拿 12 去发会把
  // 「这个模块到顶」说成「整条线用完」。
  expect(marketState({ eventRunsToday: 12, eventRunsTodayByModule: { 'market-state': 12 } }))
    .toEqual({ decision: 'skipped', reasonCode: 'module-day-budget-exhausted' })
})

it('answers the line’s code when the line is out too, and the module’s only while the line has room', () => {
  // 两个上限同时成立时说「线用完」是真话；说「市场状态用完」会让读者以为别的模块还能跑。
  expect(marketState({ eventRunsToday: 48, eventRunsTodayByModule: { 'market-state': 12 } }))
    .toEqual({ decision: 'skipped', reasonCode: 'day-budget-exhausted', dailyQuota: { used: 48, limit: 48 } })
  // 线满、模块没满：还是线码（模块不该替线说话）。
  expect(marketState({ eventRunsToday: 48, eventRunsTodayByModule: { 'market-state': 3 } }))
    .toEqual({ decision: 'skipped', reasonCode: 'day-budget-exhausted', dailyQuota: { used: 48, limit: 48 } })
  // 线有余量、模块满：模块码。
  expect(marketState({ eventRunsToday: 47, eventRunsTodayByModule: { 'market-state': 12 } }))
    .toEqual({ decision: 'skipped', reasonCode: 'module-day-budget-exhausted' })
})

/**
 * 恐惧贪婪的模块日额度（用户 2026-11-28：每日 1 次 = 一个 UTC 发布日一个账本桶）。
 *
 * 偏斜不是门，不占第二次；与市场状态同一档形状：线还有余量时被模块码拒。
 */
const fearGreed = (overrides: Partial<AnalysisBudgetInput> = {}) =>
  decideBudget({ triggerKey: 'signal.fear-greed.index-move', ...roomy, ...overrides })

it('caps fear-greed at one run a day inside the event line', () => {
  expect(analysisBudgetPolicy.moduleQuotas['fear-greed']).toEqual({ daily: 1 })
  expect(fearGreed({ eventRunsToday: 0, eventRunsTodayByModule: {} }))
    .toEqual({ decision: 'queued', reasonCode: null })
  // 到 1 就用完；第 2 次是模块码，不是线码——线还有 47 次余量，说「今天用完」是假话。
  expect(fearGreed({ eventRunsToday: 1, eventRunsTodayByModule: { 'fear-greed': 1 } }))
    .toEqual({ decision: 'skipped', reasonCode: 'module-day-budget-exhausted' })
  // 别的模块花的钱不算到它头上。
  expect(fearGreed({ eventRunsToday: 2, eventRunsTodayByModule: { 'market-state': 2 } }))
    .toEqual({ decision: 'queued', reasonCode: null })
})

/**
 * 国债曲线与利率路径同挂 `ust-rates`：一天 2 次（曲线 1 + 路径 1，用户 2026-12-06 拍板不拆模块）。
 *
 * 第 3 次是模块码而不是线码：线还有四十几次余量，说「今天用完」是假话。
 */
const ustRates = (overrides: Partial<AnalysisBudgetInput> = {}) =>
  decideBudget({ triggerKey: 'signal.ust-rates.curve-shift', ...roomy, ...overrides })

it('caps ust-rates at two runs a day inside the event line', () => {
  expect(analysisBudgetPolicy.moduleQuotas['ust-rates']).toEqual({ daily: 2 })
  expect(ustRates({ eventRunsToday: 1, eventRunsTodayByModule: { 'ust-rates': 1 } }))
    .toEqual({ decision: 'queued', reasonCode: null })
  // 同日两条规则各一次正好用满。
  expect(ustRates({ eventRunsToday: 2, eventRunsTodayByModule: { 'ust-rates': 2 } }))
    .toEqual({ decision: 'skipped', reasonCode: 'module-day-budget-exhausted' })
  // 别的模块花的钱不算到它头上。
  expect(ustRates({ eventRunsToday: 2, eventRunsTodayByModule: { 'market-state': 2 } }))
    .toEqual({ decision: 'queued', reasonCode: null })
})

it('leaves a module without a declared quota exactly as it is today', () => {
  // 反向守卫：只登记声明过的模块。ETF / 持仓 / 费率跑满 20 次仍然是线在管。
  // （舆情 2026-12-09 起登记了 daily 10、国债 2026-12-06 起登记了 daily 2，所以它们不在这一组里。）
  for (const moduleId of ['etf-flows', 'open-interest', 'funding-rate']) {
    expect(decideBudget({
      triggerKey: `signal.${moduleId}.some-rule`, ...roomy,
      eventRunsToday: 20, eventRunsTodayByModule: { [moduleId]: 20 }
    })).toEqual({ decision: 'queued', reasonCode: null })
  }
  // 它们线满时仍然是线码，不会突然冒出一个模块码。
  expect(decideBudget({
    triggerKey: 'signal.etf-flows.some-rule', ...roomy,
    eventRunsToday: 48, eventRunsTodayByModule: { 'etf-flows': 48 }
  })).toEqual({ decision: 'skipped', reasonCode: 'day-budget-exhausted', dailyQuota: { used: 48, limit: 48 } })
})

it('refuses to decide from module counts it cannot read', () => {
  // 计数读不出来就是输入坏了：不许当成 0（那等于把额度悄悄取消）。
  expect(marketState({ eventRunsTodayByModule: { 'market-state': Number.NaN } }))
    .toEqual({ decision: 'skipped', reasonCode: 'invalid-budget-input' })
  expect(marketState({ eventRunsTodayByModule: { 'market-state': -1 } }))
    .toEqual({ decision: 'skipped', reasonCode: 'invalid-budget-input' })
})

/**
 * 发布解读走**日历线**（2026-12-08 真库形状）：当天事件线 45 条舆情 + 2 条资金面 + 1 条 ETF = 48 已满，
 * 13:45 那场美国贸易账被判 `day-budget-exhausted` 拒掉——闸门判的是「该跑」，额度判的是「不让跑」。
 * 这一条钉住：事件线满不等于发布解读不能跑；同时别的 signal 键照旧被事件线挡住。
 */
// 12-08 13:45:56 那一瞬的真库计数（只数 decision='queued' 的行）：
// 事件线 45 舆绪 + 2 资金面 + 1 ETF = 48（满），日历线 0，日总 50（两个会话槽 + 48），近一小时 7。
const eventLineFull: Partial<AnalysisBudgetInput> = {
  hourRuns: 7, dayRuns: 50,
  eventRunsToday: 48, eventRunsThisHour: 7, eventRunsTodayByModule: { 'news-sentiment': 45, capital: 2, 'etf-flows': 1 },
  calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 2
}

it('keeps the release analysis runnable when the event line is spent by news', () => {
  expect(decideBudget({ triggerKey: 'signal.macro-calendar.release-initial', ...roomy, ...eventLineFull }).decision)
    .toBe('queued')
  expect(decideBudget({ triggerKey: 'signal.macro-calendar.release-review', ...roomy, ...eventLineFull }).decision)
    .toBe('queued')
  // 对照：同样是 signal 键，别的模块照旧被事件线挡住（不能顺手把别人的额度也放大）。
  expect(decideBudget({ triggerKey: 'signal.news-sentiment.strong-story', ...roomy, ...eventLineFull }))
    .toMatchObject({ decision: 'skipped', reasonCode: 'day-budget-exhausted' })
  // 日历线自己的 9 次用满时，发布解读照样被拒——它换的是线，不是没有上限。
  expect(decideBudget({ triggerKey: 'signal.macro-calendar.release-initial', ...roomy, ...eventLineFull, calendarRunsToday: 9 }))
    .toMatchObject({ decision: 'skipped', reasonCode: 'day-budget-exhausted' })
})

/**
 * 观察模式（用户 2026-12-08 22:5x：额度暂时全放开，看两天能到多少）。
 * 四处必须能红：窗内放行、窗外照挡、到点自动恢复、去重与合并窗不被放开。
 */
it('opens every numeric quota inside the observation window, and records what it would have blocked', () => {
  const inside = '2026-12-09T12:00:00.000Z'
  expect(event({ now: inside, eventRunsToday: 48 })).toEqual({
    decision: 'queued', reasonCode: null,
    observation: { wouldBlockedReason: 'day-budget-exhausted', used: 48, limit: 48, until: '2026-12-10T15:59:59.000Z' }
  })
  expect(calendar({ now: inside, calendarRunsToday: 9 })).toMatchObject({
    decision: 'queued', observation: { wouldBlockedReason: 'day-budget-exhausted' }
  })
  expect(slot({ now: inside, scheduledRunsToday: 3 })).toMatchObject({
    decision: 'queued', observation: { wouldBlockedReason: 'schedule-reserve-exhausted' }
  })
  expect(event({ now: inside, dayRuns: 60 })).toMatchObject({
    decision: 'queued', observation: { wouldBlockedReason: 'global-day-budget-exhausted' }
  })
  expect(event({ now: inside, eventRunsThisHour: 12 })).toMatchObject({
    decision: 'queued', observation: { wouldBlockedReason: 'hour-budget-exhausted' }
  })
  expect(decideBudget({ triggerKey: 'signal.market-state.sharp-move', ...roomy, now: inside, eventRunsTodayByModule: { 'market-state': 12 } })).toMatchObject({
    decision: 'queued', observation: { wouldBlockedReason: 'module-day-budget-exhausted' }
  })
})

it('still blocks the same input once the window has passed — this is not a permanent opening', () => {
  const after = '2026-12-11T00:01:00.000Z'
  expect(event({ now: after, eventRunsToday: 48 })).toEqual({
    decision: 'skipped', reasonCode: 'day-budget-exhausted', dailyQuota: { used: 48, limit: 48 }
  })
  // 窗口之前也一样按老规矩判（历史时间不能因为「以后会开」而放行）。
  expect(event({ now: '2026-12-08T12:00:00.000Z', eventRunsToday: 48 })).toMatchObject({ decision: 'skipped' })
})

it('keeps the breaker and the coalescing window inside observation mode', () => {
  const inside = '2026-12-09T12:00:00.000Z'
  // 熔断不是额度：一天 300 次仍停。
  expect(event({ now: inside, dayRuns: 300, eventRunsToday: 0 })).toEqual({ decision: 'skipped', reasonCode: 'budget-observation-breaker' })
  // 合并窗是去重不是额度：观察模式不放开它。
  expect(calendar({ now: inside, lastAutoRunAt: '2026-12-09T11:45:00.000Z' })).toEqual({
    decision: 'skipped', reasonCode: 'interval-active'
  })
  // 人去点的那一次仍然完全豁免。
  expect(decideBudget({ triggerKey: 'manual.refresh', ...roomy, now: inside })).toEqual({ decision: 'queued', reasonCode: null })
})

/**
 * 重点舆情自己的模块闸（申猴 2026-12-09 真库核查后定）。
 *
 * 背景：频道级 30 条额度被用户同日撤掉，但那是**共用一份**的额度，撤掉不等于这条线可以一天跑 41 次。
 * 同一天 41 个事件组各起一次运行、推送 28 条，读者看到的是刷屏；门槛与归并键都在按预期工作，
 * 缺的是这条线自己的频次闸。
 */
it('gives the news line its own daily gate, at the number the evidence supports', () => {
  expect(analysisBudgetPolicy.moduleQuotas['news-sentiment']).toEqual({ daily: 10 })
  const news = (overrides: Partial<AnalysisBudgetInput> = {}) =>
    decideBudget({ triggerKey: 'signal.news-sentiment.strong-story', ...roomy, ...overrides })
  expect(news({ eventRunsToday: 9, eventRunsTodayByModule: { 'news-sentiment': 9 } }))
    .toEqual({ decision: 'queued', reasonCode: null })
  expect(news({ eventRunsToday: 10, eventRunsTodayByModule: { 'news-sentiment': 10 } }))
    .toEqual({ decision: 'skipped', reasonCode: 'module-day-budget-exhausted' })
  // 别的模块的额度不动：同一天资金面照跑。
  expect(decideBudget({
    triggerKey: 'signal.capital.stablecoin-daily-arrival', ...roomy,
    eventRunsToday: 10, eventRunsTodayByModule: { 'news-sentiment': 10 }
  })).toEqual({ decision: 'queued', reasonCode: null })
})

it('keeps the news gate closed inside the observation window, and only that one', () => {
  const inside = '2026-12-09T12:00:00.000Z'
  // 观察窗放开的数字上限里**不含**这条：它是产品口径，不是这轮要量的调用量。
  // 不豁免的话，加多少额度都要等到 12-10 23:59 之后才生效，中间照样一天 40+。
  expect(decideBudget({
    triggerKey: 'signal.news-sentiment.strong-story', ...roomy, now: inside,
    eventRunsToday: 10, eventRunsTodayByModule: { 'news-sentiment': 10 }
  })).toEqual({ decision: 'skipped', reasonCode: 'module-day-budget-exhausted' })
  // 对照：市场状态的 12 次在窗内仍然按观察模式放行并留对照记录。
  expect(decideBudget({
    triggerKey: 'signal.market-state.sharp-move', ...roomy, now: inside,
    eventRunsTodayByModule: { 'market-state': 12 }
  })).toMatchObject({ decision: 'queued', observation: { wouldBlockedReason: 'module-day-budget-exhausted' } })
  // 窗外与窗内同一条判据，不许出现「窗外才挡」的两套语义。
  expect(decideBudget({
    triggerKey: 'signal.news-sentiment.strong-story', ...roomy, now: '2026-12-11T00:01:00.000Z',
    eventRunsToday: 10, eventRunsTodayByModule: { 'news-sentiment': 10 }
  })).toEqual({ decision: 'skipped', reasonCode: 'module-day-budget-exhausted' })
})
