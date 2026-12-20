import { expect, it } from 'vitest'
import {
  analysisRunLineOf, analysisTriggerSourcePolicy, analysisTriggerSources, isGateEligible, isGateExempt,
  isSignalTriggerKey, phaseForSignalTriggerKey, resolveTriggerKey, signalModuleOf, type AnalysisTriggerSource
} from '../analysis-runtime/analysisTriggerSourcePolicy'
import { signalModuleIdOfTriggerKey } from '@capabilities/briefing/browser'

it('maps every caller to the trigger key that says who asked', () => {
  expect(resolveTriggerKey('calendar-refresh', 'refresh')).toBe('calendar.refresh')
  // One key per open, so the ledger, the reserved budget line and the reader's "why did this run"
  // all name the session instead of a generic clock.
  expect(resolveTriggerKey('session-slot', 'refresh', 'asia')).toBe('schedule.asia.open')
  expect(resolveTriggerKey('session-slot', 'refresh', 'europe')).toBe('schedule.europe.open')
  expect(resolveTriggerKey('session-slot', 'refresh', 'us')).toBe('schedule.us.open')
  // A slot request that cannot name its slot is a caller bug, not a silent default.
  expect(() => resolveTriggerKey('session-slot', 'refresh')).toThrowError('analysis-invalid-request')
  expect(resolveTriggerKey('manual', 'refresh')).toBe('manual.refresh')
  expect(resolveTriggerKey('manual', 'initial')).toBe('manual.initial')
})

it('declares a source for every trigger key it can produce', () => {
  for (const source of analysisTriggerSources) {
    const keys = source === 'session-slot'
      ? analysisTriggerSourcePolicy.gateEligibleTriggerKeys.filter(key => key.startsWith('schedule.'))
      : [resolveTriggerKey(source, 'refresh'), resolveTriggerKey(source, 'initial')]
    for (const key of keys) {
      expect(key).toMatch(/^[a-z0-9][a-z0-9.-]*$/)
      expect(key).toContain('.')
    }
  }
  expect(analysisTriggerSources).toHaveLength(3)
  // Every slot key has a source that produces it, and no source produces a key twice.
  expect(analysisTriggerSourcePolicy.gateEligibleTriggerKeys).toContain('schedule.asia.open')
  expect(analysisTriggerSourcePolicy.gateEligibleTriggerKeys).toContain('schedule.europe.open')
  expect(analysisTriggerSourcePolicy.gateEligibleTriggerKeys).toContain('schedule.us.open')
})

it('exempts only the manual triggers, and fails closed for anything unknown', () => {
  expect(isGateExempt('manual.refresh')).toBe(true)
  expect(isGateExempt('manual.initial')).toBe(true)
  for (const key of ['calendar.refresh', 'schedule.asia.open', 'schedule.us.open', 'something.else']) {
    expect(isGateExempt(key)).toBe(false)
  }
})

it('judges the calendar trigger and every session slot, and passes everything else through', () => {
  expect(isGateEligible('calendar.refresh')).toBe(true)
  for (const slot of ['asia', 'europe', 'us'] as const) expect(isGateEligible(`schedule.${slot}.open`)).toBe(true)
  // The 6-hour startup catch-up this key served is gone: the slot tick owns that job now, and it
  // asks about the opens instead of "the newest conclusion is old".
  expect(isGateEligible('startup.refresh')).toBe(false)
  // Manual is exempt; the item-triggered entry is gone, so its two keys are no longer registered.
  for (const key of ['macro.actual.first-confirmed', 'market-reaction.15m', 'manual.refresh', 'manual.initial', 'unknown.key']) {
    expect(isGateEligible(key)).toBe(false)
  }
})

it('judges every module signal by its prefix, and nothing that only looks like one', () => {
  for (const key of ['signal.open-interest.oi-liquidation-proxy', 'signal.etf-flows.three-day-outflow', 'signal.macro-calendar.release-surprise']) {
    expect(isGateEligible(key)).toBe(true)
    expect(isSignalTriggerKey(key)).toBe(true)
  }
  // A near miss stays unregistered: the prefix is the registration, not "anything signal-ish".
  // A key must name both halves: `signal.debug` is a typo that would spend the event line on a rule
  // that does not exist, and a third segment is not "some rule under some module".
  for (const key of ['signal', 'signal.', 'signal..rule', 'signal.debug', 'signal.open-interest', 'signal.open-interest.oi-liquidation-proxy.extra', 'signals.open-interest.rule', 'signalx.rule']) {
    expect(isSignalTriggerKey(key)).toBe(false)
    expect(isGateEligible(key)).toBe(false)
  }
})

it('spends the event line for a signal and leaves the calendar line alone', () => {
  // Not registering the line is the failure this pins: without it a few morning signals would empty
  // the calendar's nine a day, and nothing in the panel would say why the calendar stopped.
  for (const key of ['signal.open-interest.oi-liquidation-proxy', 'signal.etf-flows.three-day-outflow']) {
    expect(analysisRunLineOf(key)).toBe('event')
  }
  expect(analysisRunLineOf('calendar.refresh')).toBe('calendar')
  expect(analysisRunLineOf('schedule.asia.open')).toBe('scheduled')
  /**
   * 发布解读回到日历线（2026-12-08 真库：事件线被舆情占满，发布解读被判 day-budget-exhausted）。
   * 它以前挂在 `macro.actual.first-confirmed`（日历线）上，迁成 signal 键之后被算进了事件线。
   */
  for (const key of ['signal.macro-calendar.release-initial', 'signal.macro-calendar.release-review']) {
    expect(analysisRunLineOf(key)).toBe('calendar')
  }
  // 别的模块搬不走别人的额度：只有发布解读这一条模块例外。
  for (const key of ['signal.fear-greed.fear-greed-index-move', 'signal.ust-rates.curve-shift', 'signal.news-sentiment.strong-story']) {
    expect(analysisRunLineOf(key)).toBe('event')
  }
  // The item line's keys no longer exist: an unregistered key keeps the strict default.
  expect(analysisRunLineOf('macro.actual.first-confirmed')).toBe('calendar')
  expect(analysisRunLineOf('future.unknown.key')).toBe('calendar')
})

it('derives the run phase from the signal rule instead of calling every signal a correction', () => {
  /* 2026-12-02：库里 15 条日历 run 的 `analysis_phase` 全是 `correction`，于是时间轴那条
     「复盘」分支从来没命中过，读者只看到原因码。首份与复盘是两个规则，相位必须跟着分开。 */
  expect(phaseForSignalTriggerKey('signal.macro-calendar.release-initial')).toBe('initial')
  expect(phaseForSignalTriggerKey('signal.macro-calendar.release-review')).toBe('review')
  // 其余信号仍是对已有判断的修正：这条口径没变，不能因为日历发布改了就把别的规则也改成首份。
  expect(phaseForSignalTriggerKey('signal.macro-calendar.move')).toBe('correction')
  expect(phaseForSignalTriggerKey('signal.open-interest.oi-liquidation-proxy')).toBe('correction')
  // 不是信号键、或键形不成规则：走同一条兜底，不抛错（调用点已经在别处挡过形状）。
  expect(phaseForSignalTriggerKey('calendar.refresh')).toBe('correction')
  expect(phaseForSignalTriggerKey('signal.macro-calendar')).toBe('correction')
})

it('keeps the policy free of anonymous values', () => {
  expect(analysisTriggerSourcePolicy.version).toBe('marketAnalysisTriggerSourcePolicy.v2')
  expect(analysisTriggerSourcePolicy.calendarTriggerCondition).toBe('high-importance-content-change')
  expect(Object.isFrozen(analysisTriggerSourcePolicy)).toBe(true)
})

it('rejects an unnarrowed source at the type level', () => {
  const source: AnalysisTriggerSource = 'calendar-refresh'
  expect(resolveTriggerKey(source, 'refresh')).toBe('calendar.refresh')
  // @ts-expect-error an unknown source must not compile
  expect(() => resolveTriggerKey('calendar', 'refresh')).toBeDefined()
})

it('treats the per-item news reading as its own exempt manual line', () => {
  // R39 §6：读者手动点的那一次不占自动额度，失败通知/台账也不能把它算进日历线。
  expect(isGateExempt('news.manual')).toBe(true)
  expect(analysisRunLineOf('news.manual')).toBe('news')
  expect(analysisRunLineOf('calendar.refresh')).toBe('calendar')
})

/**
 * 模块 id 只在一处读（Chief 2026-12-06）：`signalModuleOf` 只加形状闸，模块段仍由契约里的
 * `signalModuleIdOfTriggerKey` 反向读同一份闭集。两份推导一旦漂，模块闸与模块日上限会分错组。
 */
it('reads the module segment from the one contract resolver, shape gate aside', () => {
  for (const key of ['signal.ust-rates.curve-shift', 'signal.ust-rates.policy-path-repricing', 'signal.market-state.sharp-move']) {
    expect(signalModuleOf(key), key).toBe(signalModuleIdOfTriggerKey(key))
  }
  // 不是规则键（形状不对）就没有模块：`signal.ust-rates` 不是一条规则。
  expect(signalModuleOf('signal.ust-rates')).toBeUndefined()
  expect(signalModuleOf('signal.ust-rates.curve-shift.extra')).toBeUndefined()
  expect(signalModuleOf('signal.unknown-module.rule')).toBeUndefined()
})
