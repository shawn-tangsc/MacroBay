// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'

import { CapitalFlowDailyTable } from './CapitalFlowDailyTable'
import { CapitalFlowLegend } from './CapitalFlowLegend'
import type { FlowChartRow } from './capitalFlowRows'

/**
 * 盘中那一根在两处副本里都要说得清：
 *
 * - 图上它就**跟其他柱子一样实心**（用户 2026-11-28：「这个空心的好蠢啊，就用和其他的一样的柱子吧」），
 *   区分只靠横轴那一格写「11-28 盘中」与悬停的「未定稿」——所以图例**不再有第四条**；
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

it('keeps the legend to the three series: the intraday bar looks like the others', () => {
  // 空心柱没了，图例里那条「盘中 · 未定稿」也就没有解释对象了——留着会让读者以为还有第四种柱子。
  const markup = renderToStaticMarkup(createElement(CapitalFlowLegend, { text: legendText }))
  expect(markup).not.toContain('data-flow-legend="live"')
  expect(markup).not.toContain('盘中')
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
