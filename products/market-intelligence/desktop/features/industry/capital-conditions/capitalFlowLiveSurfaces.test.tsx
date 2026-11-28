// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'

import { CapitalFlowDailyTable } from './CapitalFlowDailyTable'
import { CapitalFlowLegend } from './CapitalFlowLegend'
import type { FlowChartRow } from './capitalFlowRows'

/**
 * 盘中那一根在两处副本里都要说得清（界面设计 2026-11-28 签字）：
 *
 * - 图例里它**不是第四条序列**：分隔线隔开、同款空心方块，文字说状态（「盘中 · 未定稿」）；
 * - 逐日表是无障碍那份：图上有的今天那行也要有，日期写「11-28 盘中」，纯文字不套药丸。
 */
const legendText = { fundsColumn: '稳定币净流入', btc: 'BTC ETF', eth: 'ETH ETF' }
const tableText = {
  dailyFundsShort: '稳定币', btc: 'BTC', eth: 'ETH',
  dailyCaption: '逐日资金流', dailyUnits: '单位：美元', dateColumn: '日期',
  flowDirections: { inflow: '净流入', outflow: '净流出', zero: '持平' },
  a11yAmountYi: '{value} 亿美元', a11yAmountWan: '{value} 万', a11yNoFlow: '没有净流入',
  a11yLabel: '{direction} {amount}',
  liveMark: '盘中 · 未定稿', liveShort: '盘中'
}
const rows: readonly FlowChartRow[] = [
  { tradingDate: '2026-11-27', funds: -389_000_000 },
  { tradingDate: '2026-11-28', funds: 900_000_000, live: true }
]

it('shows the intraday legend entry only when the window really has a live bar', () => {
  const withLive = renderToStaticMarkup(createElement(CapitalFlowLegend, { text: { ...legendText, liveSeries: '盘中 · 未定稿' } }))
  expect(withLive).toContain('data-flow-legend="live"')
  expect(withLive).toContain('data-flow-live="true"')
  expect(withLive).toContain('盘中 · 未定稿')

  const withoutLive = renderToStaticMarkup(createElement(CapitalFlowLegend, { text: legendText }))
  expect(withoutLive).not.toContain('data-flow-legend="live"')
})

it('marks the intraday row in the daily table as plain text, not a status pill', () => {
  const markup = renderToStaticMarkup(createElement(CapitalFlowDailyTable, { rows, text: tableText }))
  // 今天那行：日期后面跟「盘中」，读屏名说出「盘中 · 未定稿」。
  expect(markup).toContain('data-trading-date="2026-11-28" data-flow-live="true"')
  expect(markup).toContain('11-28')
  expect(markup).toContain('aria-label="盘中 · 未定稿"')
  // 已结算那行没有任何盘中标记。
  const settled = /data-trading-date="2026-11-27"[\s\S]*?<\/th>/.exec(markup)?.[0] ?? ''
  expect(settled).not.toContain('盘中')
  // 不是药丸：这里不许出现 StatusPill 的类名。
  expect(markup).not.toContain('mi-status-pill')
})
