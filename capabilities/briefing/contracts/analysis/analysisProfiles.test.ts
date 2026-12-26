import { describe, expect, it } from 'vitest'

import { analysisProfileTexts } from '@capabilities/briefing/browser'
import {
  analysisProfilesByCategory, analysisProfilesByModuleId, analysisProfileForRun, analysisProfileOf, listAnalysisProfiles,
  resolveAnalysisProfileForTrigger
} from '@capabilities/briefing/browser'
import { moduleSignalPolicy } from '@capabilities/briefing/browser'
import { triggerOriginOf, type TriggerOriginCategory } from '@capabilities/briefing/browser'

/**
 * 分类档 → 导读 profile：**一张表、一个键集合**。
 *
 * 这里钉的是三件事，都是「迟早会悄悄坏」的：
 * 1. 映射的键与 `analysisTriggerOrigin` 的分类**完全一致**（少一档 = 那条线的分析没有导读，
 *    而界面上标签照旧显示，没人会发现）；
 * 2. 每一份 profile 的 id 带版本（`<基名>@<版本>`）——文本改了不换版本，同一份快照能得出两套结论；
 * 3. 「来源未知」没有 profile：认不出就不许退回某一份具体线，那会把结论说成另一条线跑的。
 */
describe('trigger category → analysis profile', () => {
  /**
   * 有导读的分类档。**没有 profile 的三档**：`unknown`（认不出来源）、`marketFlows`（ETF 那条腿
   * 走模块 id 路由、分类只是标签）、`dailyBriefing`（日报不是分析运行，没有导读）。
   */
  const categoriesWithProfile: readonly TriggerOriginCategory[] = [
    'marketStatus', 'keySentiment', 'treasuryYield', 'fearGreed', 'funds',
    'perpetualPosition', 'ratePath', 'macroRelease', 'scheduledOpen', 'readerRerun'
  ]

  it('maps every category that has a profile, and nothing else', () => {
    expect(Object.keys(analysisProfilesByCategory).sort()).toEqual([...categoriesWithProfile].sort())
  })

  it('carries a version on every profile id', () => {
    for (const profile of listAnalysisProfiles()) {
      expect(profile.id, profile.file).toMatch(/^[a-z0-9-]+@\d+$/)
    }
  })

  it('shares one profile between treasury yields and the rate path', () => {
    // 同一条线的两个档：拆成两份就会有两套口径。
    expect(analysisProfileOf('treasuryYield')).toBe(analysisProfileOf('ratePath'))
  })

  it('gives no profile to an unknown origin, and never falls back to another line', () => {
    expect(analysisProfileOf('unknown')).toBeUndefined()
    // 分类是标签、不是路由：这两档没有导读，也不会回退到别的线。
    expect(analysisProfileOf('marketFlows')).toBeUndefined()
    expect(analysisProfileOf('dailyBriefing')).toBeUndefined()
    expect(analysisProfileOf(undefined)).toBeUndefined()
    expect(analysisProfileOf('made-up-category')).toBeUndefined()
  })

  it('agrees with the classifier: every category it can produce is mapped or unknown', () => {
    // 取几个真实键走一遍分类器，保证两边的词汇没有走散。
    const keys: readonly (readonly [string, string | null])[] = [
      ['schedule.asia.open', null], ['manual.refresh', null],
      ['signal.market-state.move', 'market-state'], ['signal.news-sentiment.strong-story', 'news-sentiment'],
      ['signal.etf-flows.etf-flow-anomaly', 'etf-flows'], ['signal.macro-calendar.macro-surprise', 'macro-calendar'],
      ['signal.ust-rates.curve', 'ust-rates']
    ]
    for (const [key, moduleId] of keys) {
      const origin = triggerOriginOf({ triggerKey: key, moduleId: moduleId as never })
      expect(origin, key).toBeDefined()
      const category = origin!.category
      if (category === 'unknown' || category === 'marketFlows' || category === 'dailyBriefing') continue
      expect(categoriesWithProfile, key).toContain(category)
    }
  })
})

/**
 * 路由键是**模块 id**（Chief 2026-11-28 定）：分类档只给「触发来源」那一行显示。
 *
 * 这条守卫钉两个方向：模块 id 闭集里有一个没登记 → 那条线永远拿不到导读（而界面上标签照旧显示，
 * 没人会发现）；表里多出一个闭集里没有的键 → 那是一份谁也走不到的死档。
 */
describe('module id → analysis profile', () => {
  it('covers the module id closed set exactly, both directions', () => {
    const fromPolicy = moduleSignalPolicy.modules
    expect(fromPolicy.length).toBeGreaterThan(0)
    expect(Object.keys(analysisProfilesByModuleId).sort()).toEqual([...fromPolicy].sort())
  })

  it('routes two legs of the same reader label to two different profiles', () => {
    // 「资金面」这个标签下两条腿：稳定币与 ETF 净流。按模块 id 分得开，按分类档分不开。
    expect(analysisProfileForRun({ moduleId: 'capital' })!.file).toBe('04-capital.md')
    expect(analysisProfileForRun({ moduleId: 'etf-flows' })!.file).toBe('05-etf-flows.md')
  })

  it('falls back to nothing for an unknown module, and never to some other line profile', () => {
    expect(analysisProfileForRun({ moduleId: 'not-a-module' })).toBeUndefined()
    expect(analysisProfileForRun({})).toBeUndefined()
    // 非模块触发仍按触发方式取档。
    expect(analysisProfileForRun({ category: 'scheduledOpen' })!.file).toBe('09-session-open.md')
    expect(analysisProfileForRun({ category: 'unknown' })).toBeUndefined()
  })
})

/**
 * 运行时解析：调用点只问这一个函数，不自己判键形。
 *
 * 这里钉两件事：认不出来源是**正常路径**（返回 undefined，按骨架跑，不抛）；
 * 只有装配错——路由给了档、编译期常量里却没有这份正文——才抛。
 */
describe('resolve the profile for one run', () => {
  const texts = { '01-market-state.md': '市场状态正文', '08-macro-calendar.md': '日历正文', '09-session-open.md': '盘口正文', '10-manual-rerun.md': '重跑正文' }

  it('takes the module id segment for a module signal', () => {
    expect(resolveAnalysisProfileForTrigger('signal.market-state.move', texts, 'market-state')).toEqual({ id: '01-market-state@1', text: '市场状态正文' })
    // ETF 净流与稳定币在读者眼里同在「资金面」标签下，但导读按模块 id 分开——
    // 这里正文缺失，正好证明它走的是 05 而不是 04：装配错就抛，不会串到别一节。
    expect(() => resolveAnalysisProfileForTrigger('signal.etf-flows.etf-flow-anomaly', texts, 'etf-flows')).toThrow('analysis-profile-text-missing')
  })

  it('takes the trigger form for the non-module triggers', () => {
    expect(resolveAnalysisProfileForTrigger('schedule.us.open', texts)?.id).toBe('09-session-open@1')
    // 「立即分析」不带链路＝默认酉鸡那档（`90969aa72` 加下拉时定的：与加下拉之前逐字一致）。
    expect(resolveAnalysisProfileForTrigger('manual.refresh', texts)?.id).toBe('09-session-open@1')
    // 新闻手动解读仍是「读者重跑」；带了模块却认不出也落这一档（手动入口的事实没变，只是推不出哪条链路）。
    expect(resolveAnalysisProfileForTrigger('news.manual', texts)?.id).toBe('10-manual-rerun@1')
    expect(resolveAnalysisProfileForTrigger('manual.refresh', texts, 'not-a-module' as never)?.id).toBe('10-manual-rerun@1')
  })

  it('returns nothing for an origin it cannot name (normal path, never a fallback)', () => {
    expect(resolveAnalysisProfileForTrigger(undefined, texts)).toBeUndefined()
    expect(resolveAnalysisProfileForTrigger('', texts)).toBeUndefined()
    expect(resolveAnalysisProfileForTrigger('macro.actual.first-confirmed', texts)).toBeUndefined()
    expect(resolveAnalysisProfileForTrigger('signal.not-a-module.rule', texts)).toBeUndefined()
  })

  it('throws when the route named a profile whose text is missing', () => {
    // 装配错：宁可红一次，不静默降级成没有导读的结论。
    expect(() => resolveAnalysisProfileForTrigger('signal.market-state.move', {}, 'market-state')).toThrow('analysis-profile-text-missing')
  })
})

/**
 * 十份导读各有自己的开场口径：旧三层开场（01/03/04/05/08/10）保留「我刚发现了什么」那套；
 * 02 是辰龙短判断五问、06 是戌狗三问单段、09 是酉鸡结构化 strategyCall 定调——三档按新口径
 * 各自断言稳定句，不再要求旧三层口号。
 */
describe('every profile keeps its own opening contract', () => {
  const profileEntries = Object.entries(analysisProfileTexts) as readonly (readonly [string, string])[]
  const profileTexts = profileEntries.map(([, text]) => text)
  const oldOpeningFiles = new Set([
    '01-market-state.md', '03-fear-greed.md', '04-capital.md', '05-etf-flows.md',
    '08-macro-calendar.md', '10-manual-rerun.md'
  ])
  const textOf = (file: string): string => {
    const entry = profileEntries.find(([name]) => name === file)
    expect(entry, `missing profile: ${file}`).toBeDefined()
    return entry![1]
  }

  it('has one entry per profile file', () => {
    expect(profileTexts.length).toBe(10)
  })

  it('keeps the three-layer opening for the profiles that still use it', () => {
    for (const file of oldOpeningFiles) {
      const text = textOf(file)
      expect(text).toContain('第一句说我刚发现了什么')
      expect(text).toContain('这对读者意味着什么')
      expect(text).toContain('说到交易上')
      // 不许按数据清单的顺序说
      expect(text).toContain('按发现的顺序说')
      // 数据来源那段必须留下（源名仍由代码给）
      expect(text).toContain('数据来源怎么念')
    }
  })

  it('checks the macro short-judgment profile (02) against its own five-question opening', () => {
    const text = textOf('02-ust-rates-policy-path.md')
    expect(text).toContain('你给读者看的是一份**短判断**，不是研报')
    expect(text).toContain('## 读者能看到的结构')
    expect(text).toContain('**一句结论**')
    expect(text).toContain('先说宏观状态')
    expect(text).toContain('总长 200–300 字')
    expect(text).not.toContain('第一句说我刚发现了什么')
    expect(text).not.toContain('按发现的顺序说')
  })

  it('checks the cross-asset strategist profile (09) against its own structured-call opening', () => {
    const text = textOf('09-session-open.md')
    expect(text).toContain('只交一份结构化 `strategyCall`（JSON）')
    expect(text).toContain('整体一条**今天的主线**')
    expect(text).toContain('第一句要短（不超过 60 字）')
    expect(text).toContain('不把旧档三场开盘 / 五问 / 四段 / 盘口额度带进来')
  })

  it('checks the positioning three-question single-paragraph profile (06) against its new opening', () => {
    const text = textOf('06-positioning.md')
    expect(text).toContain('先想清楚三问，只交一段')
    expect(text).toContain('第一句给判断和该做什么')
    expect(text).toContain('只引 2–3 个真正支撑结论的读数')
    expect(text).toContain('不套小标题')
    expect(text).toContain('数据来源怎么念')
    expect(text).not.toContain('第一句说我刚发现了什么')
    expect(text).not.toContain('这对读者意味着什么')
    expect(text).not.toContain('按发现的顺序说')
  })

  it('keeps the news profile own five-paragraph structure', () => {
    // 舆情档（07）：走五段写法（身份行由代码前置），不在这组旧三层/新短判断判据里。
    // 那一档的详细结构判据在 `analysisNewsIdentityRule.test.ts`，两处各管自己那条线。
    // 舆情档单独一条：五段顺序 + 身份行由代码给。
    const news = profileTexts.find(candidate => candidate.startsWith('# 重点舆情'))!
    expect(news).toContain('五段')
    expect(news).toContain('由代码')
    expect(news).toContain('数据来源怎么念')
  })

  it('removes the old ordering instruction everywhere', () => {
    for (const text of profileTexts) {
      expect(text).not.toContain('先说这是哪个盘口')
      expect(text).not.toContain('再说结论')
    }
  })
})
