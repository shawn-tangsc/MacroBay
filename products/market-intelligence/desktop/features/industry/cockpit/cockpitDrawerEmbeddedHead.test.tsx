// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import type { DashboardPositioningViewState } from '@capabilities/derivatives/ui'
import type { DashboardFundingRateHistoryState } from '@capabilities/derivatives/ui'
import { CockpitDrawerSections } from './CockpitDrawerSections'
import { cockpitTestUi } from './cockpitTestUi'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'

/**
 * 「持仓名义额与资金费率」段的两行标题（用户 2026-12-10：「这两个标题怎么回事儿？去掉下面那个」）。
 *
 * 段头一行是我们自己的标题；嵌入的持仓卡又带了一行「永续持仓与资金费率 · Binance USDT 永续」
 * 加观测时间——同一件事说两遍。改法：
 * - 嵌入卡那行卡头不再显示（作用域规则收在抽屉里，`PositioningPanel` 属于 positioning 线，不改它的源码）；
 * - `7 天 / 24 小时` 切换搬到段头右侧，仍是同一个 `WindowTabs` 组件、同一份 `window` 状态。
 *
 * 判据：段头右侧有窗口切换（两个选项）、嵌入卡那行卡头被藏掉、页面模式那份卡头不受影响。
 */
const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const POSITIONING = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning
const AS_OF = '2026-12-09T05:00:00.000Z'

const series = Array.from({ length: 7 }, (_, index) => ({
  observedAt: new Date(Date.parse(AS_OF) - index * 3_600_000).toISOString(),
  notionalUsd: 5.2e9 + index * 1e8
}))

const positioning: DashboardPositioningViewState = {
  state: 'available', window: '7d', btc: series, eth: series, pointAt: AS_OF,
  hints: [], hiddenHits: 0, signal: { state: 'hidden' }, onReload: () => undefined
}

const funding: DashboardFundingRateHistoryState = {
  state: 'available',
  btc: [{ observedAt: AS_OF, ratePercent: 0.0043, paymentDirection: 'long-pays-short' as never }],
  eth: [{ observedAt: AS_OF, ratePercent: 0.0041, paymentDirection: 'long-pays-short' as never }]
}

const roots: ReturnType<typeof createRoot>[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
})

async function mount(): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(CockpitDrawerSections, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
        positioningText: POSITIONING, positioning, funding
      })
    }))
  })
  return host
}

describe('「持仓名义额与资金费率」段：只留段头一行标题', () => {
  it('7 天 / 24 小时切换在段头右侧（两个选项都在）', async () => {
    const host = await mount()
    const head = host.querySelector("[data-cockpit-section='series'] .mi-cockpit-drawer__section-head")
    expect(head).not.toBeNull()
    const action = head!.querySelector('.mi-cockpit-drawer__section-action')
    expect(action, '段头右侧没有动作槽').not.toBeNull()
    const options = [...action!.querySelectorAll('[role="radio"], [role="option"], label, button')]
      .map((node) => node.textContent ?? '')
    expect(options.join('|')).toContain(POSITIONING.window7d)
    expect(options.join('|')).toContain(POSITIONING.window24h)
  })

  it('嵌入卡那行卡头**根本不渲染**（DOM 里没有绿点 / 卡名 / 观测时间 / 卡内切换）', async () => {
    const host = await mount()
    const section = host.querySelector("[data-cockpit-section='series']")!
    // 2026-12-10：positioning 线把嵌入模式改成整行不渲染（提交 c005c9bff），
    // 抽屉这边不再用作用域 CSS 藏它——藏起来 DOM 里仍然有那段文本，首页去重扫不到。
    expect(section.querySelector('[data-card-head]'), '嵌入卡又渲染卡头了').toBeNull()
    expect(section.textContent ?? '').not.toContain(POSITIONING.pairTitle)
    // 卡内那个窗口切换也不许再出现一份（它已搬到段头）。
    expect(section.querySelectorAll('.mi-positioning-panel__tabs')).toHaveLength(1)
    const css = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/features/industry/cockpit/cockpitDrawer.css'), 'utf8')
    expect(css, '那条藏卡头的 CSS 规则应当已删掉（现在是根本不渲染）').not.toContain(".mi-cockpit-drawer__section[id='cockpit-series']")
  })

  it('页面模式那行卡头不受影响（同一个组件、默认 variant=page 仍画卡名与切换）', async () => {
    const { PositioningPanel } = await import('@capabilities/derivatives/ui')
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(PositioningPanel, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
          positioning, funding, window: '7d', onWindowChange: () => undefined, text: POSITIONING
        })
      }))
    })
    const head = host.querySelector('[data-card-head]')
    expect(head, '页面模式的卡头不见了').not.toBeNull()
    expect(head!.textContent ?? '').toContain(POSITIONING.pairTitle)
    expect(head!.querySelector('.mi-positioning-panel__tabs'), '页面模式的 7 天/24 小时切换不见了').not.toBeNull()
  })
})
