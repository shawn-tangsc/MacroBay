import { describe, expect, it } from 'vitest'

import type { MacroSeriesReadingsResultDto } from '../../../../contracts/macro/macroSeriesReadingsContracts'
import { capitalLeadGroupsOf } from './capitalLeadReadings'

/**
 * 资金面卡「外部资金条件」（用户 2026-12-13 选定方案 C，卡底通栏）。
 *
 * 这一组只守四条会静默骗人的规则：
 * 1. 两组都在：信用利差（HY/IG 同图，画较窗口起点的 bp 差）与美元供给（逆回购一图）；
 * 2. 三种「没有」分开：未接入 / 没读到 / 没有读数——谁也不写成 0；
 * 3. 「较上次」只有两条读数时才有，只有一天时整列撤掉；
 * 4. 只有一天数据时不画线（点不成线）。
 */
const available = (series: string, readings: readonly Readonly<{ date: string; value: number }>[]): MacroSeriesReadingsResultDto =>
  Object.freeze({ state: 'available', series, readings: Object.freeze(readings.map((reading) => Object.freeze(reading))) })

const HY = available('credit-spread-hy', [
  { date: '2026-12-09', value: 3.65 },
  { date: '2026-12-10', value: 3.76 }
])
const IG = available('credit-spread-ig', [
  { date: '2026-12-09', value: 0.95 },
  { date: '2026-12-10', value: 0.97 }
])
const RRP = available('reverse-repo', [
  { date: '2026-12-10', value: 0.401 },
  { date: '2026-12-11', value: 0.376 }
])
const JPY = available('usd-jpy', [
  { date: '2026-12-03', value: 156.9 },
  { date: '2026-12-04', value: 157.84 }
])

describe('外部资金条件：两组与三种「没有」', () => {
  it('两组都画：HY/IG 同图（bp 差），逆回购单独一图（百万美元）', () => {
    const groups = capitalLeadGroupsOf({ 'credit-spread-hy': HY, 'credit-spread-ig': IG, 'reverse-repo': RRP, 'usd-jpy': JPY })
    expect(groups.credit.rows.map((row) => row.state)).toEqual(['value', 'value'])
    expect(groups.credit.chart?.kind).toBe('basis-point-diff')
    expect(groups.credit.chart?.series.map((series) => series.id)).toEqual(['credit-spread-hy', 'credit-spread-ig'])
    // 较窗口起点的差：376bp − 365bp = +11bp。
    expect(groups.credit.chart?.series[0]?.points.map((point) => point.value)).toEqual([0, 11])
    expect(groups.usd.chart?.kind).toBe('million-usd')
    expect(groups.usd.chart?.series[0]?.points.map((point) => point.value)).toEqual([401, 376])
  })

  it('三种「没有」分开：未接入 / 没读到 / 没有读数，谁也不写成 0', () => {
    const groups = capitalLeadGroupsOf({
      'credit-spread-hy': HY,
      // 没读到：读库失败。
      'credit-spread-ig': { state: 'unavailable', series: 'credit-spread-ig', reasonCode: 'read-failed' },
      // 没有读数：序列认识但一条都没有。
      'reverse-repo': { state: 'unavailable', series: 'reverse-repo', reasonCode: 'no-readings' }
      // tga 根本没请求 → 未接入。
    })
    const states = [...groups.credit.rows, ...groups.usd.rows].map((row) => [row.id, row.state])
    expect(states).toEqual([
      ['credit-spread-hy', 'value'],
      ['credit-spread-ig', 'unavailable'],
      ['reverse-repo', 'no-readings'],
      ['tga', 'not-integrated'],
      ['usd-jpy', 'not-integrated']
    ])
    for (const row of [...groups.credit.rows, ...groups.usd.rows]) {
      if (row.state === 'value') expect(Number.isFinite(row.value)).toBe(true)
      else expect(row).not.toHaveProperty('value')
    }
  })

  it('只有一天读数：「较上次」整列撤掉，也不画线', () => {
    const single = available('credit-spread-hy', [{ date: '2026-12-10', value: 3.76 }])
    const groups = capitalLeadGroupsOf({ 'credit-spread-hy': single })
    const row = groups.credit.rows[0]
    expect(row?.state).toBe('value')
    if (row?.state !== 'value') throw new Error('unreachable')
    expect(row.change).toBeUndefined()
    expect(groups.credit.chart).toBeUndefined()
  })

  it('窗口按**自然日**截：块头写「近 90 天」，跨过 90 天的旧读数不进窗', () => {
    // 2026-09-01 距 2026-12-10 超过 90 天：只留窗内那条 12-10，于是没有「较上次」也没有线。
    const groups = capitalLeadGroupsOf({
      'credit-spread-hy': available('credit-spread-hy', [
        { date: '2026-09-01', value: 3.1 },
        { date: '2026-12-10', value: 3.76 }
      ])
    })
    const row = groups.credit.rows[0]
    if (row?.state !== 'value') throw new Error('unreachable')
    expect(row.window.map((point) => point.date)).toEqual(['2026-12-10'])
    expect(row.change).toBeUndefined()
  })

  it('利差走阔按 bp 记，方向词是「走阔」不是「上升」', () => {
    const groups = capitalLeadGroupsOf({ 'credit-spread-hy': HY })
    const row = groups.credit.rows[0]
    if (row?.state !== 'value') throw new Error('unreachable')
    expect(row.change).toEqual({ direction: 'widen', magnitude: 11, unit: 'bp' })
    expect(row.observedAt).toBe('2026-12-10')
  })
})
