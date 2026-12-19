// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { CapitalFlowChart } from './CapitalFlowChart'
import type { FlowChartRow } from './capitalFlowRows'

const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8')

const chartCss = read('capabilities/funds-ledger/ui/capitalFlowChart.css')
const conditionsCss = read('capabilities/funds-ledger/ui/capitalConditions.css')
const pageCss = read('products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css')
const chartSource = read('capabilities/funds-ledger/ui/CapitalFlowChart.tsx')

const rows: FlowChartRow[] = [{ tradingDate: '2026-10-26', funds: -883_700_000, btc: 110_300_000, eth: -88_600_000 }]

const text = {
  etfFlow: '市场资金流', chartWindow: '最近 7 个交易日 · 单位：百万美元',
  fundsColumn: '稳定币净流入', btc: 'BTC ETF', eth: 'ETH ETF',
  flowDirections: { inflow: '净流入', outflow: '净流出', zero: '持平' },
  a11yAmountYi: '{value} 亿美元', a11yAmountWan: '{value} 万', a11yNoFlow: '没有净流入',
  a11yLabel: '{direction} {amount}',
  liveMark: '盘中 · 未定稿', liveShort: '盘中'
}

describe('the chart carries its own box', () => {
  it('defines its geometry in its own stylesheet, not on the page', () => {
    // The dialog portals to <body>; an ancestor-scoped variable does not survive that trip, and
    // the bars collapsed to their 2px floor. The geometry now belongs to the chart.
    expect(chartCss).toContain('--mi-dashboard-etf-flow-chart-height: 108px')
    expect(chartCss).toContain('--mi-dashboard-etf-flow-axis-width: 42px')
    expect(pageCss).not.toContain('--mi-dashboard-etf-flow-chart-height:')
    expect(pageCss).not.toContain('--mi-dashboard-etf-flow-axis-width:')
    expect(chartSource).toContain("import './capitalFlowChart.css'")
  })

  it('colours direction values inside the dialog, whose root is not the card root', () => {
    // The dialog deliberately avoids `.mi-capital-conditions` (that class brings the card's grid),
    // so a rule scoped only to the card left the dialog's numbers in the default colour.
    expect(conditionsCss).toContain(":is(.mi-capital-conditions, .mi-capital-conditions__dialog) [data-flow-direction='inflow']")
    expect(conditionsCss).toContain(":is(.mi-capital-conditions, .mi-capital-conditions__dialog) [data-flow-direction='outflow']")
  })

  it('renders its plot and tick line outside any dashboard scope', () => {
    const markup = renderToStaticMarkup(createElement(CapitalFlowChart, { rows, text }))
    expect(markup).toContain('class="mi-capital-conditions__chart"')
    expect(markup).toContain('class="mi-capital-conditions__chart-ticks"')
  })
})

describe('today’s intraday bar', () => {
  it('draws it hollow, marks the tick and says “not final” in the tooltip', async () => {
    // 用户 2026-11-28：图上要看得出今天。形态按界面设计签字：空心柱、最后一个刻度写「盘中」、
    // 提示里带「盘中 · 未定稿」——不靠读者从颜色或位置去猜。
    const rowsWithLive: FlowChartRow[] = [
      { tradingDate: '2026-11-26', funds: -300_000_000, btc: -120_000_000, eth: -60_000_000 },
      { tradingDate: '2026-11-27', funds: -280_000_000, btc: -390_000_000, eth: -70_000_000 },
      { tradingDate: '2026-11-28', funds: 900_000_000, live: true }
    ]
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    await act(async () => root.render(createElement(CapitalFlowChart, { rows: rowsWithLive, text })))

    const liveDay = container.querySelector<HTMLElement>('[data-trading-date="2026-11-28"]')!
    expect(liveDay.querySelector('[data-series="funds"]')?.getAttribute('data-flow-live')).toBe('true')
    // 已结算那几天不许被标成盘中。
    expect(container.querySelector('[data-trading-date="2026-11-27"] [data-flow-live]')).toBeNull()
    // 刻度自己认领今天。
    expect(container.parentElement?.textContent).toContain('盘中')

    await act(async () => liveDay.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
    expect(container.querySelector('[data-flow-tooltip]')?.textContent).toContain('盘中 · 未定稿')
    await act(async () => root.unmount())
    container.remove()
  })
})

describe('a day without any reading', () => {
  it('still holds its axis slot, and draws no bar for it', () => {
    // 用户 2026-11-16：今天一个数据都没有，最新的 x 轴也应该是今天——空格子占位，但不画假柱子。
    const withEmptyDay: FlowChartRow[] = [
      { tradingDate: '2026-11-13', funds: -883_700_000, btc: 110_300_000, eth: -88_600_000 },
      { tradingDate: '2026-11-14', funds: -200_000_000 },
      { tradingDate: '2026-11-16' }
    ]
    const markup = renderToStaticMarkup(createElement(CapitalFlowChart, { rows: withEmptyDay, text }))
    expect(markup).toContain('data-trading-date="2026-11-16"')
    const empty = /<div class="mi-capital-conditions__chart-day" data-trading-date="2026-11-16"[\s\S]*?<\/div><\/div>/.exec(markup)?.[0] ?? ''
    expect(empty).not.toContain('data-series')
    // 只有稳定币那一天：画一根 funds 柱，不补 btc/eth。
    const fundsOnly = /data-trading-date="2026-11-14"[\s\S]*?<\/div><\/div>/.exec(markup)?.[0] ?? ''
    expect(fundsOnly).toContain('data-series="funds"')
    expect(fundsOnly).not.toContain('data-series="btc"')
  })

  it('keeps the gap day on the axis: it has a date and a tooltip, but no bar', async () => {
    // 夹具：前天有数、昨天缺数（用户 2026-11-16 的「昨天缺数、前天有数」）。
    const rowsWithGap: FlowChartRow[] = [
      { tradingDate: '2026-11-14', funds: -883_700_000, btc: 110_300_000, eth: -88_600_000 },
      { tradingDate: '2026-11-15' },
      { tradingDate: '2026-11-16', funds: -120_000_000 }
    ]
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    await act(async () => root.render(createElement(CapitalFlowChart, { rows: rowsWithGap, text })))
    const day = container.querySelector<HTMLElement>('[data-trading-date="2026-11-15"]')!
    // 缺口那天：占着格子、没有柱子（不是 0，也不是被删掉）。
    expect(day).not.toBeNull()
    expect(day.querySelectorAll('[data-series]')).toHaveLength(0)
    // 悬停它能读到它的日期与三条「—」——标签在，读数没有。
    await act(async () => day.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
    const tooltip = container.querySelector('[data-flow-tooltip]')!
    expect(tooltip.textContent).toContain('2026-11-15')
    expect((tooltip.textContent?.match(/—/g) ?? []).length).toBe(3)
    await act(async () => root.unmount())
    container.remove()
  })
})
