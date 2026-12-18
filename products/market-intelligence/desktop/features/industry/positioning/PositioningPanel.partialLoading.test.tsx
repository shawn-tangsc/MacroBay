// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import type { DashboardFundingRateHistoryState } from '@capabilities/derivatives/ui'
import type { DashboardPositioningViewState } from '@capabilities/derivatives/ui'
import { PositioningPanel } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from '../cockpit/cockpitTestUi'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'

/**
 * 两块各自按自己的状态渲染（Chief 2026-12-14）：
 *
 * 以前是「OI 或费率任一在 loading → 整块换成转圈」，本地已经到的那半张图也一起被遮住。
 * 读者等的其实只是缺的那块；已到的数据先画出来，缺的那块单独显示「在等」或「暂时读不到」。
 *
 * 判据全部从渲染结果读（DOM），不看实现里的中间量：
 * - 已到的那条腿真的画在图上（OI 是 `path[data-series]`，费率是 `rect[data-series]`）；
 * - 缺的那块有自己的一行状态（`data-positioning-source-cell` = loading / unreadable）；
 * - 只有「两块都没到」才允许整块 loading。
 */
const text = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning

const at = (hoursAgo: number): string => new Date(Date.UTC(2026, 11, 14, 0, 0) - hoursAgo * 3_600_000).toISOString()
const OI = [24, 16, 8, 0].map(hours => ({ observedAt: at(hours), notionalUsd: 5.2e9 + (24 - hours) * 1e7 }))

const positioningAvailable: DashboardPositioningViewState = {
  state: 'available', window: '7d',
  btc: OI, eth: OI.map(point => ({ ...point, notionalUsd: point.notionalUsd / 2.4 })),
  hints: [], hiddenHits: 0, signal: { state: 'hidden' }, onReload: () => undefined
}
const fundingAvailable: DashboardFundingRateHistoryState = {
  state: 'available',
  btc: [0, 8, 16, 24].map(hours => ({ observedAt: at(hours), ratePercent: 0.0082, paymentDirection: 'long-pays-short' as const })),
  eth: [0, 8, 16, 24].map(hours => ({ observedAt: at(hours), ratePercent: -0.0042, paymentDirection: 'short-pays-long' as const }))
}

function render(overrides: Readonly<{
  positioning?: DashboardPositioningViewState
  funding?: DashboardFundingRateHistoryState
}> = {}): Document {
  const markup = renderToStaticMarkup(createElement(ShellLanguageProvider, {
    language: 'zh-CN',
    children: createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(PositioningPanel, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        funding: fundingAvailable, positioning: positioningAvailable, window: '7d', onWindowChange: () => undefined, text,
        ...overrides
      })
    })
  }))
  return new DOMParser().parseFromString(markup, 'text/html')
}

const oiLine = (doc: Document): Element | null => doc.querySelector('path.mi-positioning-panel__line[data-series="btc"]')
const rateBar = (doc: Document): Element | null => doc.querySelector('rect.mi-positioning-panel__bar[data-series="btc"]')
const blockWait = (doc: Document): Element | null => doc.querySelector('.loading-state--block')
const cellNote = (doc: Document, state: string): Element | null =>
  doc.querySelector(`[data-positioning-source-cell="${state}"]`)

describe('持仓卡两块各自渲染：到了的先画，缺的单独说', () => {
  it('费率还在读、持仓已到：持仓线先画，费率单独一行「在等」，不整块转圈', () => {
    const doc = render({ funding: { state: 'loading' } })
    expect(oiLine(doc), '持仓线没画出来').not.toBeNull()
    expect(rateBar(doc), '费率还没到却画了柱子').toBeNull()
    expect(doc.querySelector('[data-chart-skeleton="true"]'), '整块退回骨架').toBeNull()
    expect(blockWait(doc), '整块还在转圈').toBeNull()
    const note = cellNote(doc, 'loading')
    expect(note, '费率没有自己的「在等」那一行').not.toBeNull()
    expect(note!.textContent).toContain(text.rateLabel)
    expect(note!.textContent).toContain(text.sourceLoading)
  })

  it('持仓还在读、费率已到：数据一到的那一半先画；持仓单独一行「在等」', () => {
    const doc = render({ positioning: { state: 'loading' } })
    expect(rateBar(doc), '费率柱没画出来').not.toBeNull()
    expect(oiLine(doc), '持仓还没到却画了线').toBeNull()
    expect(doc.querySelector('[data-chart-skeleton="true"]')).toBeNull()
    expect(blockWait(doc)).toBeNull()
    const note = cellNote(doc, 'loading')
    expect(note).not.toBeNull()
    expect(note!.textContent).toContain(text.notional)
    expect(note!.textContent).toContain(text.sourceLoading)
  })

  it('持仓读失败、费率已到：费率照画，只有持仓那格显示「暂时读不到」', () => {
    const doc = render({ positioning: { state: 'unavailable', cause: 'query-failed', onReload: () => undefined } })
    expect(rateBar(doc)).not.toBeNull()
    expect(oiLine(doc)).toBeNull()
    const note = cellNote(doc, 'unreadable')
    expect(note, '失败那格没有自己的状态行').not.toBeNull()
    expect(note!.textContent).toContain(text.sourceUnreadable)
    expect(note!.textContent).toContain(text.notional)
  })

  it('两块都还没回来：仍然整块「在等」，不先画一张空图', () => {
    const doc = render({ positioning: { state: 'loading' }, funding: { state: 'loading' } })
    expect(blockWait(doc), '两块都没到时该整块转圈').not.toBeNull()
    expect(doc.querySelector('[data-chart-skeleton="true"]')).toBeNull()
    expect(oiLine(doc)).toBeNull()
    expect(rateBar(doc)).toBeNull()
  })
})
