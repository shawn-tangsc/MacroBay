import { describe, expect, it } from 'vitest'

import {
  analysisProfilesByCategory, analysisProfilesByModuleId, analysisProfileForRun, analysisProfileOf, listAnalysisProfiles
} from '../../../contracts/analysisProfiles'
import { moduleSignalPolicy } from '../../../contracts/moduleSignal'
import { triggerOriginOf, type TriggerOriginCategory } from './analysisTriggerOrigin'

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
  /** 十一档里的十档：`unknown` 刻意没有 profile。 */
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
    expect(analysisProfileOf(undefined)).toBeUndefined()
    expect(analysisProfileOf('made-up-category')).toBeUndefined()
  })

  it('agrees with the classifier: every category it can produce is mapped or unknown', () => {
    // 取几个真实键走一遍分类器，保证两边的词汇没有走散。
    const keys = ['schedule.asia.open', 'manual.refresh', 'signal.market-state.move', 'signal.news-sentiment.strong-story',
      'signal.etf-flows.etf-flow-anomaly', 'signal.macro-calendar.macro-surprise', 'signal.ust-rates.curve']
    for (const key of keys) {
      const origin = triggerOriginOf(key)
      expect(origin, key).toBeDefined()
      const category = origin!.category
      if (category === 'unknown') continue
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
