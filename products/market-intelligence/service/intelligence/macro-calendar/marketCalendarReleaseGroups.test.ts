import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { marketCalendarReleaseGroupByMetricKey as groupOf, isPolicyRateDecisionKey,
  marketCalendarReleaseGroupPrimary as primaryOf, tierOf, tierOfMetricKey } from './marketCalendarReleaseGroups'
import { tierCoverageOf, untieredByDesign } from './marketCalendarTierCoverage'

/** 数据常量守卫：一个码一个组；每个组恰好一个主测度且属于该组。 */
describe('发布组常量', () => {
  it('166 个码各有唯一组，组名是稳定英文标识', () => {
    expect(Object.keys(groupOf)).toHaveLength(166)
    for (const [metricKey, group] of Object.entries(groupOf)) {
      expect(metricKey.startsWith('US.'), metricKey).toBe(true)
      expect(group, metricKey).toMatch(/^us-[a-z0-9-]+$/)
    }
    expect(new Set(Object.values(groupOf)).size).toBe(57)
  })

  it('每个组一个主测度，且主测度属于该组', () => {
    expect(new Set(Object.keys(primaryOf))).toEqual(new Set(Object.values(groupOf)))
    for (const [group, metricKey] of Object.entries(primaryOf)) {
      expect(groupOf[metricKey], `${group} → ${metricKey}`).toBe(group)
    }
  })

  /**
   * **一份数据两处存的守卫**：常量是从 19 号表生成的，两边数量必须一致。
   * 2026-11-13 实际漂过一回——CSV 已到 164 码 / 57 组，代码还停在 161 / 56，
   * 于是 `US.CURRENT_ACCOUNT.NONE.DIFF` 有码无组，表现为「按组取主测度」取不到。
   *
   * `docs-private` 是内部文档、不进版本库，所以在没有那份表的机器上这条只能跳过；
   * 跳过时**不算通过**，用例名字里写明「仅本机可查」，别让人把它当成已经验过。
   */
  const csvPath = 'docs-private/iterations/0.4.4-calendar-sources/19-releaseGroup-美国.csv'
  it.skipIf(!existsSync(csvPath))('代码常量与 19 号表同数（仅本机可查）', () => {
    const lines = readFileSync(csvPath, 'utf8').trim().split('\n').slice(1)
    const codes = lines.map((line) => line.split(',')[0])
    const groups = lines.map((line) => line.split(',')[1])
    expect(new Set(codes)).toEqual(new Set(Object.keys(groupOf)))
    expect(new Set(groups)).toEqual(new Set(Object.values(groupOf)))
  })

  it('nowcast 与实质 GDP 不是一个组', () => {
    expect(groupOf['US.GDP_NOWCAST.SA.ANNUALIZED_QOQ']).not.toBe(groupOf['US.GDP.SA.ANNUALIZED_QOQ'])
  })
})

/**
 * **分级带国家维度**（用户 2026-12-10「国家要分的」，Chief 并成一条）：美国的「利率发布＝一级」
 * 只作用于美国码；别国撞上同一个指标族不算美国的一级。
 *
 * 两个方向都要能红：美国那三样掉了是漏，别国（含 EMU/GB/JP）进去了是串。
 */
describe('利率发布：只有美国的算一级（分级带国家维度）', () => {
  it('美国的三种写法都是一级：美联储决议、联邦基金利率本身、美国政策利率', () => {
    expect(tierOf('US', 'US.FOMC.2026-12-09')).toBe(1)
    expect(tierOf('US', 'US.FOMC.2027-01-27')).toBe(1)
    expect(tierOf('US', 'US.FEDERAL_FUNDS_BENCHMARK.NONE.RATE')).toBe(1)
    expect(tierOf('US', 'US.POLICY_RATE.NONE.LEVEL')).toBe(1)
    // 按码自身推国家（老调用点走这条路）要得到同一结论。
    expect(tierOfMetricKey('US.FOMC.2026-12-09')).toBe(1)
    expect(tierOfMetricKey('US.FEDERAL_FUNDS_BENCHMARK.NONE.RATE')).toBe(1)
    expect(isPolicyRateDecisionKey('US.FOMC.2026-12-09')).toBe(true)
  })

  it('别国的政策利率一律未分级——新西兰/澳洲/加拿大，也包括欧元区/英国/日本', () => {
    for (const key of ['NZ.POLICY_RATE.NONE.LEVEL', 'AU.POLICY_RATE.NONE.LEVEL', 'CA.POLICY_RATE.NONE.LEVEL',
      'CH.POLICY_RATE.NONE.LEVEL', 'SE.POLICY_RATE.NONE.LEVEL', 'NO.POLICY_RATE.NONE.LEVEL']) {
      expect({ key, tier: tierOfMetricKey(key) }).toEqual({ key, tier: undefined })
      // Chief 判据原文的形式：先给国家、再给码。
      expect({ key, tier: tierOf(key.slice(0, key.indexOf('.')), key) }).toEqual({ key, tier: undefined })
    }
    // 上一版正是把这三家放进了一级：这条专门盯它。
    for (const key of ['EMU.POLICY_RATE.NONE.LEVEL', 'GB.POLICY_RATE.NONE.LEVEL', 'JP.POLICY_RATE.NONE.LEVEL']) {
      expect({ key, tier: tierOf(key.slice(0, key.indexOf('.')), key) }).toEqual({ key, tier: undefined })
      expect({ key, tier: tierOfMetricKey(key) }).toEqual({ key, tier: undefined })
    }
    expect(isPolicyRateDecisionKey('AU.POLICY_RATE.NONE.LEVEL')).toBe(false)
  })

  it('国家先定、再查那个国家自己的表：美国那一档不套到别国码上', () => {
    // 国家维度是**先定国家**：拿着美国这个国家、配额却是新西兰的码，不许因此给它一级。
    expect(tierOf('US', 'NZ.POLICY_RATE.NONE.LEVEL')).toBeUndefined()
    expect(tierOf('US', 'US.FOMC.2026-12-09')).toBe(1)
  })

  it('利率发布组内三条按组算一级：政策声明、联邦基金利率、新闻发布会', () => {
    for (const key of ['evt.monetary-policy-statement', 'US.FEDERAL_FUNDS_BENCHMARK.NONE.RATE',
      'evt.monetary-policy-press-conference']) {
      expect({ key, tier: tierOfMetricKey(key) }).toEqual({ key, tier: 1 })
    }
  })

  it('覆盖率例外清单里不再有 US.FEDERAL_FUNDS_BENCHMARK.（它现在是美国一级，不是「不计入分级」）', () => {
    // 清单本身不许再有那条例外——留着就是两种说法各说一套（加回去即红）。
    expect(untieredByDesign.filter((rule) => rule.prefix.startsWith('US.FEDERAL_FUNDS_BENCHMARK'))).toEqual([])
    // 而且覆盖率守卫要认同一处判据：问出来的是一级，不是「有意不纳入」。
    expect(tierCoverageOf('US.FEDERAL_FUNDS_BENCHMARK.NONE.RATE')).toEqual({ kind: 'tiered', tier: 1 })
  })

  it('别的码档位不变：别顺手抬成一级', () => {
    // 一个已登记二级的码，仍然二级。
    expect(tierOfMetricKey('US.EXISTING_HOME_SALES.SA.MOM')).toBe(2)
    // 未登记的码仍然「没有档」，不许被抬成一级。
    expect(tierOfMetricKey('US.SOME_UNREGISTERED.SA.LEVEL')).toBeUndefined()
    expect(isPolicyRateDecisionKey('US.ISM_MANUFACTURING.SA.LEVEL')).toBe(false)
  })
})
