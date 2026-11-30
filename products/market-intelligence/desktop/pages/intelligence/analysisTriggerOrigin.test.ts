import { describe, expect, it } from 'vitest'

import { triggerOriginOf } from './analysisTriggerOrigin'

/**
 * 「这次分析是因为什么触发的」只有一处判定（用户 2026-11-27）。
 *
 * 这一组钉的是**判定的顺序与边界**，不是文案：
 * ① 先触发方式（定时盘口、读者自己那一路、日历刷新）；
 * ② 再信号模块（`signal.<moduleId>.<ruleId>` 按模块判，不看规则名）；
 * ③ 认不出的写 `unknown`——绝不把触发器名当来源猜。
 */
describe('triggerOriginOf', () => {
  it('reads the three session opens from the key and names which open it served', () => {
    expect(triggerOriginOf('schedule.asia.open')).toEqual({ category: 'scheduledOpen', detail: 'slot-asia' })
    expect(triggerOriginOf('schedule.europe.open')).toEqual({ category: 'scheduledOpen', detail: 'slot-europe' })
    expect(triggerOriginOf('schedule.us.open')).toEqual({ category: 'scheduledOpen', detail: 'slot-us' })
  })

  it('puts every reader-initiated key under one category and keeps how it was started', () => {
    expect(triggerOriginOf('manual.refresh')).toEqual({ category: 'readerRerun', detail: 'manual-refresh' })
    expect(triggerOriginOf('manual.initial')).toEqual({ category: 'readerRerun', detail: 'manual-initial' })
    expect(triggerOriginOf('news.manual')).toEqual({ category: 'readerRerun', detail: 'manual-news' })
  })

  it('treats a calendar refresh as a data landing, not as the reader asking', () => {
    expect(triggerOriginOf('calendar.refresh')).toEqual({ category: 'macroRelease' })
  })

  it('classifies a module signal by the module, never by the rule name', () => {
    // 规则名是模块自己的词：同一模块下换一条规则，分类不许跟着变。
    expect(triggerOriginOf('signal.etf-flows.outflow-3d')).toEqual({ category: 'funds', moduleId: 'etf-flows' })
    expect(triggerOriginOf('signal.etf-flows.another-rule')).toEqual({ category: 'funds', moduleId: 'etf-flows' })
    expect(triggerOriginOf('signal.open-interest.price-drop')).toEqual({ category: 'perpetualPosition', moduleId: 'open-interest' })
    // 费率符号反转是这条线的第二条规则，与持仓同一个分类；不补它就会写「来源未知」。
    expect(triggerOriginOf('signal.funding-rate.sign-flip')).toEqual({ category: 'perpetualPosition', moduleId: 'funding-rate' })
    expect(triggerOriginOf('signal.macro-calendar.surprise-high')).toEqual({ category: 'macroRelease', moduleId: 'macro-calendar' })
    // 舆情：自动触发重新接上后，强新闻这一类必须认得出来（用户 2026-11-27）。
    expect(triggerOriginOf('signal.news-sentiment.strong-story')).toEqual({ category: 'keySentiment', moduleId: 'news-sentiment' })
    // 市场状态与国债收益率（2026-11-27 登记模块 id）：不补，事件跑起来抽屉顶上会写「来源未知」。
    expect(triggerOriginOf('signal.market-state.impulse')).toEqual({ category: 'marketStatus', moduleId: 'market-state' })
    expect(triggerOriginOf('signal.ust-rates.curve-shift')).toEqual({ category: 'treasuryYield', moduleId: 'ust-rates' })
    // 资金面（2026-11-28 登记 `signal.capital.*`）：稳定币的变化归「资金面」，与 ETF 同一分类、
    // 不同模块 id——分类相同不代表可以借 id，账本分组按 id 走。
    expect(triggerOriginOf('signal.capital.stablecoin-flow')).toEqual({ category: 'funds', moduleId: 'capital' })
    // 恐惧贪婪（2026-11-28 登记模块 id）：指数与偏斜两条规则同属「恐惧贪婪」一档，不按规则名分。
    expect(triggerOriginOf('signal.fear-greed.index-move')).toEqual({ category: 'fearGreed', moduleId: 'fear-greed' })
    expect(triggerOriginOf('signal.fear-greed.skew-move')).toEqual({ category: 'fearGreed', moduleId: 'fear-greed' })
  })

  it('answers "unknown" for a signal whose module is not registered, instead of guessing one', () => {
    // 认不出分类，但模块 id 照样带出去：徽记按模块取，不因为分类表漏登记就退成「来源未知」。
    expect(triggerOriginOf('signal.not-a-module.some-rule')).toEqual({ category: 'unknown', moduleId: 'not-a-module' })
    expect(triggerOriginOf('signal.malformed')).toEqual({ category: 'unknown' })
    expect(triggerOriginOf('')).toEqual({ category: 'unknown' })
  })

  /**
   * 历史前缀映射（Chief 2026-11-30 定）：服务端把 `moduleId` 带出来之前，条目路径写下的键
   * 按**写死的前缀清单**归，表外仍「来源未知」。
   *
   * 口径变更记录：这里原本断的是 `macro.actual.first-confirmed` → unknown，理由是「这些是触发器
   * 的名字，不是来源」。改按前缀归是用户/Chief 的决定，为的是让今天的 255 行历史记录有个徽记；
   * 代价写在 `LEGACY_TRIGGER_PREFIXES` 的注释里。
   */
  it('places the historical item keys by the explicit prefix table, and leaves the rest unknown', () => {
    expect(triggerOriginOf('macro.actual.first-confirmed')).toEqual({ category: 'macroRelease' })
    expect(triggerOriginOf('calendar.publish.confirmed')).toEqual({ category: 'macroRelease' })
    expect(triggerOriginOf('market-reaction.15m')).toEqual({ category: 'marketStatus' })
    expect(triggerOriginOf('unrecognized.key')).toEqual({ category: 'unknown' })
  })

  it('says nothing at all when the record carries no trigger key', () => {
    // 「这条记录没带」与「带了我认不出」是两件事：前者不显示这一行，后者写「来源未知」。
    expect(triggerOriginOf(undefined)).toBeUndefined()
  })
})