// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { CapitalFlowChart } from './CapitalFlowChart'
import { CapitalFlowDailyTable } from './CapitalFlowDailyTable'
import type { FlowChartRow } from './capitalFlowRows'

/**
 * 资金流卡的两行口径说明：**范围句 + 截至句**，图上与表里各一处、共用一个类。
 *
 * 为什么值得单独钉：
 * - 这两句是「必须看见」那档，不是浮层里的补充；图上放在 `chart-ticks` 之后，表里放在
 *   `daily-head` 与 `daily-scroll` 之间——位置错了读者就把它读成表头或脚注；
 * - 截至句必须报**末点**（`rows.at(-1)`），报渲染时刻会在缺数/跨日时对不上；
 * - 一行数据都没有时两行都不画（没有末点就没有日期可报）；
 * - 图上与表里**只许有一个类、一处样式**——这张卡因为「两处各写一条」漂移过一次。
 */
const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8')
const css = read('products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css')
const chartSource = read('products/market-intelligence/desktop/features/industry/capital-conditions/CapitalFlowChart.tsx')
const tableSource = read('products/market-intelligence/desktop/features/industry/capital-conditions/CapitalFlowDailyTable.tsx')
const panelSource = read('products/market-intelligence/desktop/features/industry/capital-conditions/CapitalConditionsPanel.tsx')

const NOTE_CLASS = 'mi-capital-conditions__flow-note'
const SCOPE = '全部美元稳定币'
const AS_OF_TEMPLATE = '按完整 UTC 日结算 · 最后一根柱 {date}'

const accessible = {
  flowDirections: { inflow: '净流入', outflow: '净流出', zero: '持平' },
  a11yNoFlow: '没有净流入', a11yLabel: '{direction} {amount}', a11yCell: '{amount}，{scope}',
  a11yAmountYi: '{value} 亿美元', a11yAmountWan: '{value} 万'
}

const rows: FlowChartRow[] = [
  { tradingDate: '2026-11-23', funds: 248_600_000 },
  { tradingDate: '2026-11-24', funds: 511_400_000 }
]

const chartText = {
  etfFlow: '市场资金流', chartWindow: '最近 7 天 · 单位：百万美元',
  fundsColumn: '稳定币净流入', fundsScope: SCOPE, btc: 'BTC ETF', eth: 'ETH ETF',
  flowScope: SCOPE, flowAsOfTemplate: AS_OF_TEMPLATE,
  ...accessible
}

const tableText = {
  dailyFundsShort: '稳定币', fundsScope: SCOPE, btc: 'BTC ETF', eth: 'ETH ETF', etfScope: '美国现货 ETF',
  dailyCaption: '每日资金流', dailyUnits: '单位：百万美元 · UTC', dateColumn: '日期',
  flowScope: SCOPE, flowAsOfTemplate: AS_OF_TEMPLATE,
  ...accessible
}

describe('资金流图与日表的口径说明', () => {
  it('renders two lines on the chart: the scope sentence, then the as-of of the last bar', () => {
    const markup = renderToStaticMarkup(createElement(CapitalFlowChart, { rows, text: chartText }))
    expect(markup).toContain(`class="${NOTE_CLASS}"`)
    expect(markup).toContain(SCOPE)
    // 末点是 11-24：截至句报的是那一根柱的日期，不是渲染时刻。
    expect(markup).toContain('按完整 UTC 日结算 · 最后一根柱 11-24')
    const note = new RegExp(`<p class="${NOTE_CLASS}">(.*?)</p>`).exec(markup)?.[1] ?? ''
    expect((note.match(/<span>/g) ?? [])).toHaveLength(2)
  })

  it('puts the chart note after the tick line, inside the chart itself', () => {
    const markup = renderToStaticMarkup(createElement(CapitalFlowChart, { rows, text: chartText }))
    const ticks = markup.indexOf('mi-capital-conditions__chart-ticks')
    const note = markup.indexOf(NOTE_CLASS)
    expect(ticks).toBeGreaterThan(-1)
    expect(note).toBeGreaterThan(ticks)
    // 图例两处各渲染一次，说明必须跟着图走：图例组件里不许出现这句。
    expect(read('products/market-intelligence/desktop/features/industry/capital-conditions/CapitalFlowLegend.tsx'))
      .not.toContain(NOTE_CLASS)
  })

  it('draws no note on either surface when there is no row at all', () => {
    const emptyChart = renderToStaticMarkup(createElement(CapitalFlowChart, { rows: [], text: chartText }))
    expect(emptyChart).not.toContain(NOTE_CLASS)
    expect(emptyChart).not.toContain(SCOPE)
    const emptyTable = renderToStaticMarkup(createElement(CapitalFlowDailyTable, { rows: [], text: tableText }))
    expect(emptyTable).not.toContain(NOTE_CLASS)
    // 表头仍在：没有说明句不等于把整块读不到的排版拿出来。
    expect(emptyTable).toContain('mi-capital-conditions__daily-head')
  })

  it('uses the same block in the daily table, between the head and the scrolling rows', () => {
    const markup = renderToStaticMarkup(createElement(CapitalFlowDailyTable, { rows, text: tableText }))
    expect(markup).toContain(`class="${NOTE_CLASS}"`)
    expect(markup).toContain('最后一根柱 11-24')
    const head = markup.indexOf('mi-capital-conditions__daily-head')
    const note = markup.indexOf(NOTE_CLASS)
    const scroll = markup.indexOf('mi-capital-conditions__daily-scroll')
    expect(head).toBeGreaterThan(-1)
    expect(note).toBeGreaterThan(head)
    expect(scroll).toBeGreaterThan(note)
  })

  it('is one class and one rule: chart and table both import the same component', () => {
    expect(chartSource).toContain('CapitalFlowProvenance')
    expect(tableSource).toContain('CapitalFlowProvenance')
    // 样式只有一处定义，且不是用 --muted（那档是辅助信息，读者会跳过去）。
    const rules = css.match(/\.mi-capital-conditions__flow-note \{/g) ?? []
    expect(rules).toHaveLength(1)
    const rule = /\.mi-capital-conditions__flow-note \{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(rule).toContain('var(--text-secondary)')
    expect(rule).toContain('var(--mi-reading-note-size)')
    expect(rule).toContain('var(--mi-reading-note-line-height)')
    expect(rule).not.toContain('--muted')
    expect(rule).toContain('font-weight: 400')
    expect(rule).toContain('margin: 4px 0 0')
    // 两行：两个 span 各占一行，否则两句会挤在同一行。
    expect(css).toContain('.mi-capital-conditions__flow-note > span { display: block; }')
  })

  it('keeps the daily table readable around it: 12px inset and the meta size for the unit line', () => {
    const daily = /\.mi-capital-conditions__daily \{[^}]*\}/.exec(css)?.[0] ?? ''
    expect(daily).toContain('padding-inline: 12px')
    const units = /\.mi-capital-conditions__daily-units \{[^}]*\}/.exec(css)?.[0] ?? ''
    expect(units).toContain('font-size: var(--font-meta)')
    expect(units).not.toContain('font-size: 10px')
  })

  it('no longer renders the two retired sentences anywhere in the card', () => {
    // 旧话：ⓘ 里的「主句」与「不可相互核对」。范围句改为图下/表内可见，这两条不再渲染。
    expect(panelSource).not.toContain('notComparable')
    expect(panelSource).not.toContain("key('chartScopeNoteMain')")
    // 新两句从产品文案表来（`fundsScope` / `fundsAsOfUtc`），组件侧字段名是 flow*。
    expect(panelSource).toContain('text.fundsScope')
    expect(panelSource).toContain('text.fundsAsOfUtc')
  })
})