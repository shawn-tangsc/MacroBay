import { ProductFundsLedgerUiProvider } from './ProductFundsLedgerUiProvider'
import { describe, expect, it } from 'vitest'

import type { MacroSeriesReadingsResultDto } from '../../../../contracts/macro/macroSeriesReadingsContracts'
import { capitalLeadGroupsOf } from '@capabilities/funds-ledger/ui'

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
/**
 * TGA 走财政部每日报表（DTS，用户 2026-12-13 定 B 案）：库里的值是**原始美元**，
 * 屏上折成十亿美元。用 2026-12-11 的真库量级当夹具（799.7B，较 12-10 的 812B 少 12.3B）。
 */
const TGA = available('tga', [
  { date: '2026-12-10', value: 812_000_000_000 },
  { date: '2026-12-11', value: 799_700_000_000 }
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
      // 调用方没请求 → 未接入（TGA 现在会请求，这里只是模型层的兜底口径）。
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

/**
 * 财政部账户（TGA）2026-12-13 起接 DTS 日频：序列 id 与行键都是 `tga`，库里的值是**原始美元**。
 * 这一组守四件事：有值就要显示（不许再硬写「未接入」）、读不到与没登记要分开、
 * 「较上次」的口径与其它行相同、进图规则与日元一样（只给数字）。
 */
describe('财政部账户（TGA）', () => {
  it('有值：状态是 value、原值仍是原始美元，截止日是数据日', () => {
    const groups = capitalLeadGroupsOf({ tga: TGA })
    const row = groups.usd.rows.find((candidate) => candidate.id === 'tga')
    expect(row?.state).toBe('value')
    if (row?.state !== 'value') throw new Error('unreachable')
    expect(row.value).toBe(799_700_000_000)
    expect(row.unit).toBe('rawUsd')
    expect(row.observedAt).toBe('2026-12-11')
    // 差值是当前值 − 上一条（原始美元），折成十亿美元：12.3B。
    expect(row.change).toEqual({ direction: 'down', magnitude: 12.3, unit: 'billionUsd' })
  })

  it('读不到 → 没读到（不是未接入）', () => {
    const groups = capitalLeadGroupsOf({ tga: { state: 'unavailable', series: 'tga', reasonCode: 'read-failed' } })
    const row = groups.usd.rows.find((candidate) => candidate.id === 'tga')
    expect(row?.state).toBe('unavailable')
  })

  it('序列没登记 → 未接入；登记了但一条都没有 → 没有读数（两种「没有」不合并）', () => {
    const unknown = capitalLeadGroupsOf({ tga: { state: 'unavailable', series: 'tga', reasonCode: 'unknown-series' } })
    expect(unknown.usd.rows.find((row) => row.id === 'tga')?.state).toBe('not-integrated')
    const empty = capitalLeadGroupsOf({ tga: { state: 'unavailable', series: 'tga', reasonCode: 'no-readings' } })
    expect(empty.usd.rows.find((row) => row.id === 'tga')?.state).toBe('no-readings')
  })

  it('只有一条读数：「较上次」撤掉，也不进图（TGA 只给数字）', () => {
    const groups = capitalLeadGroupsOf({ tga: available('tga', [{ date: '2026-12-11', value: 812_000_000_000 }]) })
    const row = groups.usd.rows.find((candidate) => candidate.id === 'tga')
    if (row?.state !== 'value') throw new Error('unreachable')
    expect(row.change).toBeUndefined()
    expect(groups.usd.chart?.series.map((series) => series.id) ?? []).not.toContain('tga')
  })
})
