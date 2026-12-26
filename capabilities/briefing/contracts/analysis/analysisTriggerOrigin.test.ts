import { describe, expect, it } from 'vitest'

import { triggerOriginOf, ustRatesRuleCategories, type TriggerOriginCategory } from '@capabilities/briefing/browser'
import { moduleSignalPolicy } from '@capabilities/briefing/browser'
import type { UstRatesRuleId } from '@capabilities/macro-research/browser'

/**
 * 「这次分析是因为什么触发的」只有一处判定（架构师 2026-12-01：判据搬进契约层）。
 *
 * 这一组钉的是**判定的顺序与边界**，不是文案：
 * ① 先触发方式（定时盘口、读者自己那一路、日历刷新）；
 * ② 再信号模块——分类只看运行行的 `moduleId`，键里的模块段只用来确认「这是信号键」；
 * ③ 认不出的写 `unknown`——绝不把触发器名当来源猜。
 *
 * 与旧版（渲染层 `triggerOriginOf(string)`）的差别：输入多了一个 `moduleId`，signal 键的每条用例
 * 都要带上它；另加两条——`moduleId: null` → `unknown`；`moduleId` 与键里那段不一致时以 `moduleId` 为准。
 */
function signal(triggerKey: string, moduleId: string | null = null) {
  return triggerOriginOf({ triggerKey, moduleId: moduleId as never })
}

describe('triggerOriginOf', () => {
  /**
   * 同一模块内部按精确规则 id 细分（架构师 2026-12-06 裁定，Chief 采纳）：先模块、后规则，
   * 规则 id 只经 `signalRuleIdOfTriggerKey` 取，未登记回落模块分类——绝不落「来源未知」。
   */
  it('splits the one ust-rates module into curve and policy-path by exact rule id', () => {
    expect(signal('signal.ust-rates.curve-shift', 'ust-rates'))
      .toEqual({ kind: 'signal', category: 'treasuryYield' })
    expect(signal('signal.ust-rates.policy-path-repricing', 'ust-rates'))
      .toEqual({ kind: 'signal', category: 'ratePath' })
    // 没登记的规则回落模块分类（粗略但正确），不是「来源未知」。
    expect(signal('signal.ust-rates.curve-shift-v2', 'ust-rates'))
      .toEqual({ kind: 'signal', category: 'treasuryYield' })
    // 先模块后规则：别的模块哪怕规则同名，也不许被这张表改标签。
    expect(signal('signal.macro-calendar.curve-shift', 'macro-calendar'))
      .toEqual({ kind: 'signal', category: 'macroRelease' })
    // 键与运行行不一致时仍以运行行为准（2026-12-01 那条没有放宽）。
    expect(signal('signal.ust-rates.curve-shift', 'market-state'))
      .toEqual({ kind: 'signal', category: 'marketStatus' })
    // 老行没有 moduleId：不按键反推，仍写「来源未知」。
    expect(signal('signal.ust-rates.curve-shift'))
      .toEqual({ kind: 'signal', category: 'unknown' })
  })

  /**
   * 两向对齐守卫（架构师 2026-12-06）：生产者发出的规则 id 与这张表必须一一对应——
   * 少一条，那条规则会被错标成「美债利率」；多一条，是永远没人命中的死键。
   * `satisfies Record<UstRatesRuleId, true>` 让生产侧加规则忘登记在**编译期**就红。
   */
  it('keeps the rule table aligned with the producer rule ids in both directions', () => {
    const producerRuleIds = { 'curve-shift': true, 'policy-path-repricing': true } satisfies Record<UstRatesRuleId, true>
    expect(Object.keys(ustRatesRuleCategories).sort()).toEqual(Object.keys(producerRuleIds).sort())
  })

  it('reads the three session opens from the key and names which open it served', () => {
    expect(triggerOriginOf({ triggerKey: 'schedule.asia.open' }))
      .toEqual({ kind: 'schedule', category: 'scheduledOpen', detail: 'slot-asia' })
    expect(triggerOriginOf({ triggerKey: 'schedule.europe.open' }))
      .toEqual({ kind: 'schedule', category: 'scheduledOpen', detail: 'slot-europe' })
    expect(triggerOriginOf({ triggerKey: 'schedule.us.open' }))
      .toEqual({ kind: 'schedule', category: 'scheduledOpen', detail: 'slot-us' })
    // 27 新档 08:00 定调：定时盘口类，不认旧 slot 细节；不落 unknown。
    expect(triggerOriginOf({ triggerKey: 'schedule.daily.open' }))
      .toEqual({ kind: 'schedule', category: 'scheduledOpen' })
  })

  it('shows the panel "run now" as the open it is', () => {
    // 用户 2026-12-06：面板上点「立即分析」= 手动触发盘口 → 酉鸡 · 开盘钟楼，不写「读者重跑」。
    expect(triggerOriginOf({ triggerKey: 'manual.refresh' }))
      .toEqual({ kind: 'manual', category: 'scheduledOpen', detail: 'manual-refresh' })
    expect(triggerOriginOf({ triggerKey: 'manual.initial' }))
      .toEqual({ kind: 'manual', category: 'scheduledOpen', detail: 'manual-initial' })
  })

  /**
   * 2026-12-07 09:5x：「立即分析」加了链路下拉，读者选哪一档就显示哪一档
   * （**不是**「读者重跑」——他选的是跑哪条链，不是把一条已有结论再生成一遍）。
   * 这条覆盖了 12-06 那条「带 moduleId 一律读者重跑」的旧口径。
   */
  it('shows the chain the reader picked from the run-now dropdown', () => {
    expect(triggerOriginOf({ triggerKey: 'manual.refresh', moduleId: 'market-state' }))
      .toEqual({ kind: 'manual', category: 'marketStatus', detail: 'manual-refresh' })
    expect(triggerOriginOf({ triggerKey: 'manual.refresh', moduleId: 'fear-greed' }))
      .toEqual({ kind: 'manual', category: 'fearGreed', detail: 'manual-refresh' })
    expect(triggerOriginOf({ triggerKey: 'manual.refresh', moduleId: 'capital' }))
      .toEqual({ kind: 'manual', category: 'funds', detail: 'manual-refresh' })
    expect(triggerOriginOf({ triggerKey: 'manual.refresh', moduleId: 'open-interest' }))
      .toEqual({ kind: 'manual', category: 'perpetualPosition', detail: 'manual-refresh' })
    // 宏观页「叫辰龙解读」：辰龙管整条宏观线，手动这一跑落「宏观解读」，不叫美债利率
    // （用户 2026-12-07）。信号触发那两条仍按规则分，见下面那条。
    expect(triggerOriginOf({ triggerKey: 'manual.refresh', moduleId: 'ust-rates' }))
      .toEqual({ kind: 'manual', category: 'macroReading', detail: 'manual-refresh' })
    // 认不出（不在闭集里）仍是读者重跑：手动入口的事实没变，但不猜一个模块名给他看。
    expect(triggerOriginOf({ triggerKey: 'manual.initial', moduleId: 'no-such-module' as never }))
      .toEqual({ kind: 'manual', category: 'readerRerun', detail: 'manual-initial' })
  })

  it('keeps the item interpretation a reader re-run', () => {
    // 舆情按条解读不在这一档，不许被吞。
    expect(triggerOriginOf({ triggerKey: 'news.manual' }))
      .toEqual({ kind: 'manual', category: 'readerRerun', detail: 'manual-news' })
    expect(triggerOriginOf({ triggerKey: 'news.manual', moduleId: 'news-sentiment' }))
      .toEqual({ kind: 'manual', category: 'readerRerun', detail: 'manual-news' })
  })

  it('treats a calendar refresh as a data landing, not as the reader asking', () => {
    expect(triggerOriginOf({ triggerKey: 'calendar.refresh' })).toEqual({ kind: 'calendar', category: 'macroRelease' })
  })

  it('classifies a module signal by the module id the run carries, never by the rule name', () => {
    // 规则名是模块自己的词：同一模块下换一条规则，分类不许跟着变。
    expect(signal('signal.etf-flows.outflow-3d', 'etf-flows')).toMatchObject({ category: 'marketFlows' })
    expect(signal('signal.etf-flows.another-rule', 'etf-flows')).toMatchObject({ category: 'marketFlows' })
    expect(signal('signal.open-interest.price-drop', 'open-interest')).toMatchObject({ category: 'perpetualPosition' })
    expect(signal('signal.funding-rate.sign-flip', 'funding-rate')).toMatchObject({ category: 'perpetualPosition' })
    expect(signal('signal.macro-calendar.surprise-high', 'macro-calendar')).toMatchObject({ category: 'macroRelease' })
    expect(signal('signal.news-sentiment.strong-story', 'news-sentiment')).toMatchObject({ category: 'keySentiment' })
    expect(signal('signal.market-state.impulse', 'market-state')).toMatchObject({ category: 'marketStatus' })
    expect(signal('signal.ust-rates.curve-shift', 'ust-rates')).toMatchObject({ category: 'treasuryYield' })
    expect(signal('signal.capital.stablecoin-flow', 'capital')).toMatchObject({ category: 'funds' })
    expect(signal('signal.fear-greed.index-move', 'fear-greed')).toMatchObject({ category: 'fearGreed' })
    expect(signal('signal.fear-greed.skew-move', 'fear-greed')).toMatchObject({ category: 'fearGreed' })
  })

  it('prefers the module id on the run when the key segment disagrees with it', () => {
    // 键是过去的阶段，模块归属以运行行为准：两者不一致时不许按旧的段判。
    expect(signal('signal.etf-flows.outflow-3d', 'market-state')).toMatchObject({ category: 'marketStatus' })
    expect(signal('signal.market-state.impulse', 'fear-greed')).toMatchObject({ category: 'fearGreed' })
  })

  it('answers "unknown" for a signal run whose module id is null — historical rows do not get a guess', () => {
    // 列落地前的那批行没有 `module_id`：不按键里那段反推，宁可写「来源未知」。
    expect(signal('signal.market-state.impulse', null)).toEqual({ kind: 'signal', category: 'unknown' })
    expect(triggerOriginOf({ triggerKey: 'signal.market-state.impulse' }))
      .toEqual({ kind: 'signal', category: 'unknown' })
  })

  it('answers "unknown" for a signal whose module is not registered, instead of guessing one', () => {
    expect(signal('signal.not-a-module.some-rule', 'not-a-module' as never)).toMatchObject({ category: 'unknown' })
    expect(signal('signal.malformed', 'market-state')).toMatchObject({ category: 'unknown' })
    expect(triggerOriginOf({ triggerKey: '' })).toMatchObject({ kind: 'unknown', category: 'unknown' })
  })

  /**
   * 历史条目键（R44）：`macro.*` / `calendar.*` / `market-reaction.*` 三组前缀猜测删净。
   * 那批键当年不是这些模块发出的，按前缀归等于给读者一个假来源。
   */
  it('leaves the historical item keys unknown instead of guessing a source from the prefix', () => {
    for (const triggerKey of ['macro.actual.first-confirmed', 'calendar.publish.confirmed', 'market-reaction.15m', 'unrecognized.key']) {
      expect(triggerOriginOf({ triggerKey })).toMatchObject({ kind: 'unknown', category: 'unknown' })
    }
  })

  it('says nothing at all when the record carries no trigger key', () => {
    expect(triggerOriginOf({ triggerKey: undefined })).toBeUndefined()
  })

  it('covers every module id the signal policy knows — a missing entry does not compile', () => {
    // `satisfies Record<ModuleSignalModuleId, …>` 让漏登记变成编译错误；这条再钉一次运行时的表现。
    for (const moduleId of moduleSignalPolicy.modules) {
      expect(signal(`signal.${moduleId}.some-rule`, moduleId)).not.toMatchObject({ category: 'unknown' })
    }
    // 九模块落在七档：`funding-rate` 与 `open-interest` 同属「永续持仓」，
    // `capital` 与 `etf-flows` **不再同档**（2026-12-03：两条线名字必须能分开），但账本分组仍按 moduleId 走。
    const categories = new Set<TriggerOriginCategory>(moduleSignalPolicy.modules.map(moduleId => signal(`signal.${moduleId}.r`, moduleId)!.category))
    // 九模块落在八档：`funding-rate` 与 `open-interest` 同属「永续持仓」，其余各一档。
    expect(categories.size).toBe(8)
    expect(categories.has('unknown')).toBe(false)
  })
})

describe('两条线不许同名（2026-12-03 用户报两个生肖都叫「资金面」）', () => {
  /**
   * 手动跑宏观这条线（用户 2026-12-07）：辰龙管的是整条宏观线，读者点的是「叫辰龙解读」，
   * 标题落「宏观解读」；别的档手动跑仍按模块名，信号触发那两条仍分曲线/路径。
   */
  it('names a manual macro read by the line it belongs to, not by the treasury module', () => {
    expect(triggerOriginOf({ triggerKey: 'manual.refresh', moduleId: 'ust-rates' }))
      .toEqual({ kind: 'manual', category: 'macroReading', detail: 'manual-refresh' })
    expect(triggerOriginOf({ triggerKey: 'manual.initial', moduleId: 'ust-rates' }))
      .toEqual({ kind: 'manual', category: 'macroReading', detail: 'manual-initial' })
    // 别的档手动跑不被顺手改成宏观解读。
    expect(triggerOriginOf({ triggerKey: 'manual.refresh', moduleId: 'market-state' }))
      .toMatchObject({ category: 'marketStatus' })
    // 信号触发那两条不变：读者要能分辨这次是曲线还是路径。
    expect(triggerOriginOf({ triggerKey: 'signal.ust-rates.curve-shift', moduleId: 'ust-rates' }))
      .toMatchObject({ category: 'treasuryYield' })
    expect(triggerOriginOf({ triggerKey: 'signal.ust-rates.policy-path-repricing', moduleId: 'ust-rates' }))
      .toMatchObject({ category: 'ratePath' })
  })

  it('routes etf-flows and capital to different categories', () => {
    // 徽记按 moduleId 分（卯兔/未羊），名字按分类取：两档同分类就都叫「资金面」。
    const etf = triggerOriginOf({ triggerKey: 'signal.etf-flows.etf-flow-anomaly', moduleId: 'etf-flows' })
    const capital = triggerOriginOf({ triggerKey: 'signal.capital.stablecoin-shrink', moduleId: 'capital' })
    expect(etf?.category).toBe('marketFlows')
    expect(capital?.category).toBe('funds')
    expect(etf?.category).not.toBe(capital?.category)
  })
})
