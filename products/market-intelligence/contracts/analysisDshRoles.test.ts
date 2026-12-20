import { describe, expect, it } from 'vitest'

import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { dshAnalysisRoleForTrigger } from '@products/market-intelligence/service/intelligence/analysis-runtime/analysisDshRoles'

/**
 * 分析运行的落款只看这张表：定时盘口 → 酉鸡。认不出来的触发键必须返回 undefined，
 * 不许退回「默认那只」——否则时间轴上会出现一枚不属于它的徽记。
 */
describe('分析运行该交给哪只生肖', () => {
  it('sends the three session-open triggers to 酉鸡, taken from the one role table', () => {
    const rooster = agentRoles.find((role) => role.zodiacKey === 'scheduledOpen')!
    for (const key of ['schedule.asia.open', 'schedule.europe.open', 'schedule.us.open']) {
      expect(dshAnalysisRoleForTrigger(key), key).toEqual({
        zodiacKey: 'scheduledOpen', agentId: rooster.agentId, skillIds: [...rooster.skillIds]
      })
    }
    expect(dshAnalysisRoleForTrigger('schedule.asia.open')?.agentId).toBe('zodiac-rooster')
  })

  it('sends the "run now" button to 酉鸡 too, but never swallows a news re-read', () => {
    for (const key of ['manual.refresh', 'manual.initial']) {
      expect(dshAnalysisRoleForTrigger(key)?.agentId, key).toBe('zodiac-rooster')
      expect(dshAnalysisRoleForTrigger(key, null)?.agentId, key).toBe('zodiac-rooster')
    }
    // 舆情按条解读：属申猴那档，等那边的切换，这里不许接管。
    expect(dshAnalysisRoleForTrigger('news.manual')).toBeUndefined()
    // 读者重跑某条已有结论：正文跟随那一条的生肖，不一律落盘口。
    // 2026-12-06 23:0x 之后各档切到自己的 agent，所以这里落子鼠（不再是 undefined）。
    expect(dshAnalysisRoleForTrigger('manual.refresh', 'market-state')?.agentId).toBe('zodiac-rat')
  })

  it('sends the manual news reading to the same author as the automatic one (2026-12-07)', () => {
    // 用户问「自动和手动一致了吗」：线、证据、提示词、校验、产出都一致了，差的是作者。
    // 自动靠 `signal.news-sentiment.strong-story` 解出模块；手动必须带上同一个模块 id，
    // 由「读者重跑跟随被重跑那条的模块」那一支解到同一枚生肖——不新加精确键、不改角色表。
    const automatic = dshAnalysisRoleForTrigger('signal.news-sentiment.strong-story', 'news-sentiment')
    const manual = dshAnalysisRoleForTrigger('news.manual', 'news-sentiment')
    expect(automatic?.zodiacKey).toBe('news-sentiment')
    expect(manual?.zodiacKey).toBe('news-sentiment')
    // 判据：两条路径解析出的作者**完全相同**（同一个 agentId 与 skillId），不是都「有值」。
    expect(manual).toEqual(automatic)
  })

  /**
   * 日历发布解读归**丑牛**（用户 2026-12 定、Chief 2026-12-10 派：丑牛从播报员变成维护员 + 解读员，
   * 用它自己那份 `ox-macro-event-analysis` skill；辰龙在这条链上不再被调用）。
   *
   * 两条精确触发键，以及「运行自己的模块就是 macro-calendar」——后者保证读者重跑一条日历发布时
   * 仍由丑牛写，不落回产品侧作者。美债利率那两条**没有**跟着移交，仍归辰龙。
   */
  it('sends the calendar release analysis to 丑牛, and leaves ust-rates with 辰龙', () => {
    for (const key of ['signal.macro-calendar.release-initial', 'signal.macro-calendar.release-review']) {
      const role = dshAnalysisRoleForTrigger(key, 'macro-calendar')
      expect(role?.zodiacKey, key).toBe('calendarBroadcast')
      expect(role?.agentId, key).toBe('zodiac-ox')
      // 挂的是它自己那本：移交的是「谁写」，不是「用谁的写法」。
      expect(role?.skillIds, key).toContain('ox-macro-event-analysis-skill-v1')
    }
    // 读者重跑：日历发布归丑牛；美债利率仍归辰龙。
    expect(dshAnalysisRoleForTrigger('manual.refresh', 'macro-calendar')?.agentId).toBe('zodiac-ox')
    expect(dshAnalysisRoleForTrigger('manual.refresh', 'ust-rates')?.agentId).toBe('zodiac-dragon')
    // 别的模块的重跑不跟着变成丑牛。
    expect(dshAnalysisRoleForTrigger('manual.refresh', 'market-state')?.agentId).not.toBe('zodiac-ox')
  })

  /**
   * 国债/利率路径（Chief 2026-12-06 拍板：不新建 `rate-path`，两条规则同挂 `ust-rates`）。
   * 运行行可能还没带 moduleId（重放、老账本），**精确键自己就得认得出**；前缀与近似键不许被认走。
   */
  it('sends the two ust-rates rule keys to 辰龙 by exact key, without relying on the module column', () => {
    for (const key of ['signal.ust-rates.curve-shift', 'signal.ust-rates.policy-path-repricing']) {
      expect(dshAnalysisRoleForTrigger(key)?.agentId, key).toBe('zodiac-dragon')
      expect(dshAnalysisRoleForTrigger(key, 'ust-rates')?.agentId, key).toBe('zodiac-dragon')
    }
    for (const key of ['signal.ust-rates.curve', 'signal.ust-rates.curve-shift-x', 'signal.ust-rates', 'signal.ust-rates.']) {
      expect(dshAnalysisRoleForTrigger(key), key).toBeUndefined()
    }
    // 别的模块的曲线类键不许沾光**到辰龙头上**：`ust-rates` 只认上面那两条精确键。
    // 注意 2026-12-06 23:0x 之后 `signal.market-state.*` 整族归子鼠（各档切到自己的 agent），
    // 所以这条断言的是「不是辰龙」，不再要求 undefined。
    expect(dshAnalysisRoleForTrigger('signal.market-state.curve-shift')?.agentId).not.toBe('zodiac-dragon')
  })

  it('answers "no role" for anything it has not been taught yet, instead of guessing', () => {
    // `signal.<moduleId>.*` 在 2026-12-06 23:0x 之后按模块闭集认领（见下一条用例），
    // 所以这里只留「认不出」的键。
    for (const key of ['manual.rerun', 'calendar.refresh', '', 'schedule', 'schedule.unknown.open', 'signal.unknown-module.x']) {
      expect(dshAnalysisRoleForTrigger(key), key).toBeUndefined()
    }
    expect(dshAnalysisRoleForTrigger(undefined)).toBeUndefined()
  })
})

/**
 * 各档切到自己的 agent（用户 2026-12-06 23:0x）：`signal.<moduleId>.*` 的第二段是闭集里的模块 id，
 * 按同一张角色表查生肖；认不出就是 undefined，不许拿默认 bot 顶上。
 */
describe('模块信号归各自的生肖 bot', () => {
  it('routes the four modules the user named to their own agents', () => {
    expect(dshAnalysisRoleForTrigger('signal.market-state.sharp-move')?.agentId).toBe('zodiac-rat')
    expect(dshAnalysisRoleForTrigger('signal.fear-greed.extreme')?.agentId).toBe('zodiac-tiger')
    expect(dshAnalysisRoleForTrigger('signal.capital.stablecoin-outflow')?.agentId).toBe('zodiac-goat')
    expect(dshAnalysisRoleForTrigger('signal.etf-flows.three-day-outflow')?.agentId).toBe('zodiac-goat')
    expect(dshAnalysisRoleForTrigger('signal.open-interest.oi-liquidation-proxy')?.agentId).toBe('zodiac-dog')
    expect(dshAnalysisRoleForTrigger('signal.funding-rate.funding-sign-flip')?.agentId).toBe('zodiac-dog')
  })

  it('keeps the reader re-run on the module it re-ran, and never borrows another module', () => {
    // 带 moduleId 的重跑跟随被重跑那条。
    expect(dshAnalysisRoleForTrigger('manual.refresh', 'fear-greed')?.agentId).toBe('zodiac-tiger')
    expect(dshAnalysisRoleForTrigger('manual.refresh', 'capital')?.agentId).toBe('zodiac-goat')
    expect(dshAnalysisRoleForTrigger('manual.refresh', 'open-interest')?.agentId).toBe('zodiac-dog')
    // 闭集外的第二段不认。
    expect(dshAnalysisRoleForTrigger('signal.option-expiry.x')).toBeUndefined()
  })
})
