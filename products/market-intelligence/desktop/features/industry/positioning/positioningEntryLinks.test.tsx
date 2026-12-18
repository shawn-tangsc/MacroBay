// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import { formatDashboardNotional, type DashboardPositioningViewState } from '@capabilities/derivatives/ui'
import type { DashboardFundingRateHistoryState } from '@capabilities/derivatives/ui'
import { PositioningPanel } from '@capabilities/derivatives/ui'
import { formatRate } from '@capabilities/derivatives/ui'
import { positioningEntryLinks } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from '../cockpit/cockpitTestUi'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'

/**
 * 持仓卡四颗外链入口（用户 2026-11-27）：BTC / ETH 各两条——持仓名义额与资金费率。
 *
 * 判据只认 DOM 与文案表，不读实现里的中间量：地址全部来自那张闭集表（组件里不许拼串），
 * 读屏名必须把可见的那个数念出来，没有数就不许出现一枚指向空处的箭头。
 */
const text = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning
const CSS_PATH = 'capabilities/derivatives/ui/positioning/PositioningPanel.css'
const COMPONENT_PATH = 'capabilities/derivatives/ui/positioning/positioningEntryLink.tsx'
const css = readFileSync(resolve(process.cwd(), CSS_PATH), 'utf8')

const at = (minutesAgo: number) => new Date(Date.UTC(2026, 9, 29, 0, 0) - minutesAgo * 60_000).toISOString()

// Four 8-hour points: the state read compares the newest with the one three points back.
const funding: DashboardFundingRateHistoryState = {
  state: 'available',
  btc: [24, 16, 8, 0].map(hours => ({ observedAt: at(hours * 60), ratePercent: hours === 0 ? 0.0062 : 0.0121, paymentDirection: 'long-pays-short' as const })),
  eth: [24, 16, 8, 0].map(hours => ({ observedAt: at(hours * 60), ratePercent: hours === 0 ? -0.0031 : 0.0002, paymentDirection: 'short-pays-long' as const }))
}

const positioning: DashboardPositioningViewState = {
  state: 'available',
  window: '7d',
  btc: [at(180), at(120), at(60), at(0)].map((observedAt, index) => ({ observedAt, notionalUsd: 8.9e9 - index * 1e7 })),
  eth: [at(180), at(120), at(60), at(0)].map((observedAt, index) => ({ observedAt, notionalUsd: 2.4e9 + index * 1e7 })),
  hints: [],
  hiddenHits: 0,
  changeBtc: { h1Pct: -0.4, h24Pct: -6.5 },
  changeEth: { h1Pct: 0.2, h24Pct: 2.7 },
  signal: { state: 'hidden' },
  onReload: () => undefined
}

const render = (props: Partial<Parameters<typeof PositioningPanel>[0]> = {}) =>
  renderToStaticMarkup(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(PositioningPanel, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
    funding, positioning, window: '7d', onWindowChange: () => undefined, text, ...props
  }) }))

const anchorsOf = (markup: string): HTMLAnchorElement[] =>
  [...new DOMParser().parseFromString(markup, 'text/html').querySelectorAll<HTMLAnchorElement>('.mi-positioning-panel__entry')]

const entryOf = (anchors: readonly HTMLAnchorElement[], asset: string, fact: string): HTMLAnchorElement | undefined =>
  anchors.find(anchor => anchor.dataset.asset === asset && anchor.dataset.fact === fact)

afterEach(() => {
  document.body.innerHTML = ''
})

describe('持仓卡的四颗外链入口', () => {
  it('takes every href from the closed table: two assets, two facts, https on one host', () => {
    // 表本身：四条、两条资产各两条事实，全部 https、同一个站点。用 `new URL().host` 比，不用 startsWith。
    const table = Object.entries(positioningEntryLinks).flatMap(([asset, row]) =>
      Object.entries(row).map(([fact, href]) => ({ asset, fact, href })))
    expect(table).toHaveLength(4)
    expect(table.map(entry => `${entry.asset}:${entry.fact}`).sort()).toEqual(['btc:funding', 'btc:notional', 'eth:funding', 'eth:notional'])
    for (const entry of table) {
      const url = new URL(entry.href)
      expect(url.protocol, entry.href).toBe('https:')
      expect(url.host, entry.href).toBe('www.binance.com')
    }

    const anchors = anchorsOf(render())
    expect(anchors).toHaveLength(4)
    // 每张卡恰好四颗：不重复，也不多出第二颗指向同一条事实的入口。
    expect(new Set(anchors.map(anchor => `${anchor.dataset.asset}:${anchor.dataset.fact}`)).size).toBe(4)
    for (const anchor of anchors) {
      const asset = anchor.dataset.asset as 'btc' | 'eth'
      const fact = anchor.dataset.fact as 'funding' | 'notional'
      // 渲染用的地址就是表里那一条：组件不拼串。
      expect(anchor.getAttribute('href')).toBe(positioningEntryLinks[asset][fact])
      expect(new URL(anchor.getAttribute('href')!).host).toBe('www.binance.com')
      // 外链走主窗那套：`_blank` 交给宿主 openExternal，`noreferrer` 与设置页同一口径。
      expect(anchor.getAttribute('target')).toBe('_blank')
      expect(anchor.getAttribute('rel')).toBe('noreferrer')
    }
  })

  it('links the number, not the name, and the accessible name repeats the visible value', () => {
    const anchors = anchorsOf(render())
    const cases = [
      { asset: 'btc', fact: 'funding', value: formatRate(0.0062) },
      { asset: 'btc', fact: 'notional', value: formatDashboardNotional(8.9e9 - 3e7) },
      { asset: 'eth', fact: 'funding', value: formatRate(-0.0031) },
      { asset: 'eth', fact: 'notional', value: formatDashboardNotional(2.4e9 + 3e7) }
    ] as const
    for (const { asset, fact, value } of cases) {
      const anchor = entryOf(anchors, asset, fact)
      expect(anchor, `${asset}/${fact}`).toBeTruthy()
      const visible = anchor!.querySelector(fact === 'funding' ? '.mi-positioning-panel__rate' : '.mi-positioning-panel__value')!.textContent
      expect(visible, `${asset}/${fact}`).toBe(value)
      // 名字（BTC / ETH）不在锚点里：链接只包数值与箭头。
      expect(anchor!.textContent).not.toContain(text.assets[asset])
      // 可见的那个数必须原样出现在读屏名里（label-in-name），再加上资产、事实与去处。
      const expected = text.entryAria
        .replace('{asset}', text.assets[asset])
        .replace('{fact}', fact === 'funding' ? text.fundingFact : text.notional)
        .replace('{value}', visible!)
        .replace('{venue}', text.venue.binance)
      expect(anchor!.getAttribute('aria-label'), `${asset}/${fact}`).toBe(expected)
      expect(anchor!.getAttribute('aria-label')).toContain(visible!)
      expect(anchor!.getAttribute('aria-label')).toContain(text.venue.binance)
    }
  })

  it('marks the arrow decorative: one 12px arrow per entry, hidden from the reader, no second name', () => {
    const anchors = anchorsOf(render())
    expect(anchors).toHaveLength(4)
    for (const anchor of anchors) {
      const arrows = [...anchor.querySelectorAll('svg')]
      expect(arrows).toHaveLength(1)
      expect(arrows[0]!.getAttribute('aria-hidden')).toBe('true')
      // 箭头不许自己带名字：名字只能有一个，就是整个锚点那条。
      expect(arrows[0]!.hasAttribute('aria-label')).toBe(false)
      expect(arrows[0]!.querySelector('title')).toBeNull()
      expect(arrows[0]!.getAttribute('width')).toBe('12')
      expect(arrows[0]!.getAttribute('height')).toBe('12')
      expect(arrows[0]!.getAttribute('stroke-width')).toBe('1.5')
    }
  })

  it('renders no entry when the reading is missing, so no arrow points at nothing', () => {
    // 整张卡都没有数：两格都读不到，一颗入口都不许有（不许摆一枚指向空处的箭头）。
    const noFunding: DashboardFundingRateHistoryState = { state: 'unavailable' }
    const emptyPositioning: DashboardPositioningViewState = { state: 'empty', onReload: () => undefined }
    expect(anchorsOf(render({ funding: noFunding, positioning: emptyPositioning }))).toHaveLength(0)

    // 一格缺数时只撤那一颗：ETH 的费率历史没读到，它的持仓名义额与 BTC 两条照旧。
    const partial: DashboardFundingRateHistoryState = {
      state: 'partial',
      btc: funding.state === 'available' ? funding.btc : [],
      missing: { eth: 'series-missing' }
    }
    const anchors = anchorsOf(render({ funding: partial }))
    expect(anchors).toHaveLength(3)
    expect(entryOf(anchors, 'eth', 'funding')).toBeUndefined()
    expect(entryOf(anchors, 'eth', 'notional')).toBeTruthy()
    expect(entryOf(anchors, 'btc', 'funding')).toBeTruthy()
  })

  it('asks for a new window and never navigates the app in place', () => {
    // happy-dom 里没有 `window.open`：现场装一个可观察的替身，再断言它没被调用、应用没被导航走。
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(PositioningPanel, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        funding, positioning, window: '7d', onWindowChange: () => undefined, text
      }) }))
    })
    const open = vi.fn(() => null)
    Object.defineProperty(window, 'open', { configurable: true, writable: true, value: open })
    const before = document.URL
    try {
      const anchor = host.querySelector<HTMLAnchorElement>('.mi-positioning-panel__entry')!
      expect(anchor).toBeTruthy()
      act(() => { anchor.click() })
      expect(open).not.toHaveBeenCalled()
      expect(document.URL).toBe(before)
    } finally {
      act(() => root.unmount())
      Reflect.deleteProperty(window, 'open')
    }
  })
})

describe('入口样式：下划线必须显式关掉，变色只发生在箭头上', () => {
  const rule = (prefix: string): string | undefined => css.split('\n').find(entry => entry.startsWith(prefix))

  it('kills the UA underline in the base rule and never brings it back in a state', () => {
    const base = rule('.mi-positioning-panel__entry {')
    const hover = rule('.mi-positioning-panel__entry:hover {')
    const focus = rule('.mi-positioning-panel__entry:focus-visible {')
    expect(base, '.mi-positioning-panel__entry 必须有一条自己的规则').toBeTruthy()
    expect(hover, ':hover 必须有一条自己的规则').toBeTruthy()
    expect(focus, ':focus-visible 必须有一条自己的规则').toBeTruthy()
    // 浏览器 UA 给 `a` 自带下划线，全仓没有元素级 `a` 重置：基规则不写 none，下划线就回来（国债卡漏过）。
    expect(base, 'UA 默认下划线必须显式关掉').toContain('text-decoration: none;')
    for (const [state, line] of [[':hover', hover!], [':focus-visible', focus!]] as const) {
      expect(line, state).not.toContain('text-decoration')
    }
    // 基规则把箭头放在数值右侧 4px，且与数值同一条基线。
    expect(base).toContain('gap: 4px;')
    expect(base).toContain('align-items: baseline;')
  })

  it('moves only the arrow on hover and never repaints the reading', () => {
    const base = rule('.mi-positioning-panel__entry {')!
    const hover = rule('.mi-positioning-panel__entry:hover {')!
    // 箭头取 muted（不被 `currentColor` 带成涨跌色）；悬停只把它提到正文色。
    expect(base).toContain('color: var(--mi-dashboard-muted);')
    expect(hover).toContain('color: var(--mi-dashboard-text);')
    // 入口里一条方向色都不许有：费率那格的颜色是「谁付费」这条数据，不是链接的装饰。
    for (const line of [base, hover, rule('.mi-positioning-panel__entry:focus-visible {')!]) {
      expect(line).not.toMatch(/--mi-dashboard-(positive|negative)/u)
    }
    // 数值自己的颜色仍由 `.mi-positioning-panel__rate[data-direction]` 决定：锚点不改它。
    expect(css).toContain(".mi-positioning-panel__rate[data-direction='long-pays-short']")
    expect(css).toContain(".mi-positioning-panel__rate[data-direction='short-pays-long']")
    // 焦点环是键盘用户唯一的信号：2px 强调色、外扩 2。
    expect(rule('.mi-positioning-panel__entry:focus-visible {')).toContain('outline: 2px solid var(--accent);')
  })

  it('never assembles a URL in the component: every href comes from the table', () => {
    const source = readFileSync(resolve(process.cwd(), COMPONENT_PATH), 'utf8')
    expect(source).not.toContain('binance.com')
    expect(source).toContain('positioningEntryLinks[')
  })
})
