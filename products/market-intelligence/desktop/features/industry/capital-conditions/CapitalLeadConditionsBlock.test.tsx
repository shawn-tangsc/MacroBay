import { ProductFundsLedgerUiProvider } from './ProductFundsLedgerUiProvider'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { describe, expect, it } from 'vitest'

import type { MacroSeriesReadingsResultDto } from '../../../../contracts/macro/macroSeriesReadingsContracts'
import { CapitalLeadConditionsBlock } from '@capabilities/funds-ledger/ui'
import { capitalLeadGroupsOf } from '@capabilities/funds-ledger/ui'

/**
 * 卡底「外部资金条件」的渲染判据（用户 2026-12-13 选定方案 C）。
 *
 * 四件事各一条，删掉任何一条都会让一种「静默改坏」通过：
 * 1. 两组都画（信用利差 / 美元供给）；
 * 2. 三种「没有」各有各的词：未接入 / 没读到 / 没有读数；
 * 3. 没有分析输出时**整行不出现**（不是空行、不是「暂无」）；
 * 4. 只有一天数据时「较上次」与折线都不出现。
 */
const available = (readings: readonly Readonly<{ date: string; value: number }>[]): MacroSeriesReadingsResultDto =>
  Object.freeze({ state: 'available', series: 'x', readings: Object.freeze(readings.map((reading) => Object.freeze(reading))) })

function render(groups: ReturnType<typeof capitalLeadGroupsOf>, story?: string, language: 'zh-CN' | 'en-US' = 'zh-CN'): string {
  return renderToStaticMarkup(createElement(ShellLanguageProvider, {
    language,
    children: createElement(ProductFundsLedgerUiProvider, { children: createElement(CapitalLeadConditionsBlock, {
      groups,
      ...(story === undefined ? {} : { story })
    }) })}))
}

const HY = available([{ date: '2026-12-09', value: 3.65 }, { date: '2026-12-10', value: 3.76 }])
const IG = available([{ date: '2026-12-09', value: 0.95 }, { date: '2026-12-10', value: 0.97 }])
const RRP = available([{ date: '2026-12-10', value: 0.401 }, { date: '2026-12-11', value: 0.376 }])
const JPY = available([{ date: '2026-12-03', value: 156.9 }, { date: '2026-12-04', value: 157.84 }])
/** TGA 走 DTS：库里是原始美元，屏上折成十亿美元（用户 2026-12-13 定 B 案）。 */
const TGA = available([{ date: '2026-12-10', value: 812_000_000_000 }, { date: '2026-12-11', value: 799_700_000_000 }])

describe('外部资金条件：渲染判据', () => {
  it('两组都画：信用利差（HY/IG）与美元供给（逆回购），值带单位与观测日', () => {
    const html = render(capitalLeadGroupsOf({ 'credit-spread-hy': HY, 'credit-spread-ig': IG, 'reverse-repo': RRP }))
    expect(html).toContain('外部资金条件')
    expect(html).toContain('钱贵不贵')
    expect(html).toContain('钱松不松')
    expect(html).toContain('信用利差 HY')
    expect(html).toContain('3.76%')
    expect(html).toContain('$376M')
    expect(html).toContain('截至 12-10')
    // 两图：信用利差一条折线（HY/IG 共用一张图），逆回购一张。
    expect((html.match(/lead-chart-svg/g) ?? []).length).toBe(2)
  })

  it('三种「没有」各有各的词：未接入 / 没读到 / 没有读数，都不写成 0', () => {
    const html = render(capitalLeadGroupsOf({
      'credit-spread-hy': HY,
      'credit-spread-ig': { state: 'unavailable', series: 'credit-spread-ig', reasonCode: 'read-failed' },
      'reverse-repo': { state: 'unavailable', series: 'reverse-repo', reasonCode: 'no-readings' }
    }))
    expect(html).toContain('没读到')
    expect(html).toContain('没有读数')
    expect(html).toContain('未接入')
    expect(html).not.toMatch(/>\s*0%\s*</)
  })

  it('没有分析输出时，那一行整行不出现（不占位、不写「暂无」）', () => {
    const withoutStory = render(capitalLeadGroupsOf({ 'credit-spread-hy': HY }))
    expect(withoutStory).not.toContain('lead-story')
    const withStory = render(capitalLeadGroupsOf({ 'credit-spread-hy': HY }), '信用利差仍在低位，美元融资暂时不紧。')
    expect(withStory).toContain('信用利差仍在低位')
  })

  it('只有一天数据：不画折线，「较上次」整列撤掉', () => {
    const html = render(capitalLeadGroupsOf({
      'credit-spread-hy': available([{ date: '2026-12-10', value: 3.76 }]),
      'reverse-repo': available([{ date: '2026-12-11', value: 0.376 }])
    }))
    expect(html).not.toContain('lead-chart-svg')
    expect(html).not.toContain('较上次')
    expect(html).toContain('3.76%')
  })

  it('块头不写「约滞后 1 个交易日」：各条截止日不同，一个数盖不住最旧那条', () => {
    const groups = capitalLeadGroupsOf({ 'credit-spread-hy': HY })
    const zh = render(groups)
    expect(zh).toContain('各条以行内截止日为准')
    expect(zh).not.toContain('约滞后 1 个交易日')
    const en = render(groups, undefined, 'en-US')
    expect(en).toContain('each row carries its own as-of date')
    expect(en).not.toContain('about one trading day behind')
  })

  /**
   * 财政部账户（TGA）2026-12-13 走 DTS 日频接入。它以前靠组件硬写「未接入」，
   * 这三条就是让「硬写」回来的那次改动变红：有数必须上屏、读不到要说没读到、一条时撤掉差值列。
   */
  it('财政部账户有数：一行数字（$B + 自己的截止日），不是「未接入」', () => {
    const html = render(capitalLeadGroupsOf({
      'credit-spread-hy': HY, 'credit-spread-ig': IG, 'reverse-repo': RRP, 'usd-jpy': JPY, tga: TGA
    }))
    expect(html).toContain('财政部账户')
    // 原始美元 799_700_000_000 → $799.7B（不写成 $799700M）。
    expect(html).toContain('$799.7B')
    expect(html).toContain('较上次减少 $12.3B')
    expect(html).toContain('截至 12-11')
    expect(html).not.toContain('未接入')
  })

  it('财政部账户读不到：「没读到」，不是「未接入」，也不写成 0', () => {
    const html = render(capitalLeadGroupsOf({
      'credit-spread-hy': HY, 'credit-spread-ig': IG, 'reverse-repo': RRP, 'usd-jpy': JPY,
      tga: { state: 'unavailable', series: 'tga', reasonCode: 'read-failed' }
    }))
    expect(html).toContain('没读到')
    expect(html).not.toContain('未接入')
    expect(html).not.toContain('$0B')
  })

  it('财政部账户只有一条读数：值照画，「较上次」整列不出现', () => {
    const html = render(capitalLeadGroupsOf({ tga: available([{ date: '2026-12-11', value: 812_000_000_000 }]) }))
    expect(html).toContain('$812B')
    expect(html).not.toContain('较上次')
  })

  /**
   * 行内迷你走势（用户 2026-12-13 选方案 A；界面设计原型 a-*）。
   * 四件事：五行都有格且末点=行内截至、单点不画线、缺行不占位、去掉走势必红。
   */
  it('五行都有行内走势格，末点日期 = 该行截至日（5/5）', () => {
    const html = render(capitalLeadGroupsOf({
      'credit-spread-hy': HY, 'credit-spread-ig': IG, 'reverse-repo': RRP, 'usd-jpy': JPY, tga: TGA
    }))
    const rows: readonly (readonly [string, string])[] = [
      ['credit-spread-hy', '2026-12-10'],
      ['credit-spread-ig', '2026-12-10'],
      ['reverse-repo', '2026-12-11'],
      ['usd-jpy', '2026-12-04'],
      ['tga', '2026-12-11']
    ]
    for (const [id, date] of rows) {
      expect(html).toContain(`data-trend-cell="${id}" data-last-date="${date}"`)
    }
    // 把迷你走势去掉，这里会从 5 变 0：这是「每行都能看出走势」的唯一判据。
    expect((html.match(/lead-row-trend-svg/g) ?? []).length).toBe(5)
  })

  it('只有一条读数的行不画线、不画点（走势格留空，不画空框）', () => {
    const html = render(capitalLeadGroupsOf({
      'credit-spread-hy': HY, 'credit-spread-ig': IG, 'reverse-repo': RRP, 'usd-jpy': JPY,
      tga: available([{ date: '2026-12-11', value: 812_000_000_000 }])
    }))
    // 其它四行照样有走势，只有 TGA 这一格是空的。
    expect((html.match(/lead-row-trend-svg/g) ?? []).length).toBe(4)
    expect(html).toContain('data-trend-cell="tga" data-last-date="2026-12-11" data-empty="true"')
    expect(html).not.toMatch(/data-trend-cell="tga"[^>]*>\s*<svg/)
  })

  it('缺行时走势格不出现（TGA 未接入时不占位）', () => {
    const html = render(capitalLeadGroupsOf({
      'credit-spread-hy': HY, 'credit-spread-ig': IG, 'reverse-repo': RRP, 'usd-jpy': JPY,
      tga: { state: 'unavailable', series: 'tga', reasonCode: 'unknown-series' }
    }))
    expect(html).toContain('未接入')
    expect(html).not.toContain('data-trend-cell="tga"')
    expect((html.match(/lead-row-trend-svg/g) ?? []).length).toBe(4)
  })
})
