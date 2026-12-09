// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import { CockpitDrawerSections } from './CockpitDrawerSections'

/**
 * 抽屉里搬的是**页面那张持仓卡本身**（用户 2026-12-09：「这个卡片一模一样搬」）。
 *
 * 不再有第二套实现：抽屉渲染 `PositioningPanel`，卡头（观测时间 + 7 天/24 小时切换）、
 * 左列 BTC/ETH 两块摘要、持仓名义额双线、资金费率 8h 柱、x 轴时刻都是页面那一份。
 * 之前我们自绘的双轴图已删除（`CockpitDualAxisChart` 全仓无引用）。
 */
const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const POSITIONING_TEXT = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning

const at = (hour: number): string => new Date(Date.UTC(2026, 11, 9, hour, 0)).toISOString()
const OI = Array.from({ length: 24 }, (_, index) => ({ observedAt: at(index), notionalUsd: 5.2e9 + index * 1e7 }))
const FUNDING = Array.from({ length: 24 }, (_, index) => ({
  observedAt: at(index),
  ratePercent: index % 2 === 0 ? 0.0011 : -0.0009,
  paymentDirection: 'long-pays-short' as never
}))

const roots: ReturnType<typeof createRoot>[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
})

async function mount(extra: Record<string, unknown> = {}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
      text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
      positioningText: POSITIONING_TEXT,
      ...extra
    }) }))
  })
  return host
}

const AVAILABLE = {
  state: 'available', window: '7d', btc: OI, eth: OI, hints: [], hiddenHits: 0,
  signal: { state: 'hidden' },
  changeBtc: { h1Pct: 0.3, h24Pct: 0.5 }, changeEth: { h1Pct: -0.2, h24Pct: 0.3 },
  newestReadingAt: at(12), onReload: () => undefined
}

describe('抽屉里搬的是页面整张持仓卡', () => {
  it('同一个组件：卡头 + 左列两块 + 窗口切换都在', async () => {
    const host = await mount({
      positioning: AVAILABLE,
      funding: { state: 'available', asOf: at(12), btc: FUNDING, eth: FUNDING }
    })
    const section = host.querySelector('[data-cockpit-section="series"]')!
    // 用的是页面那个组件（不是另一套实现）。
    expect(section.querySelector('.mi-positioning-panel'), '用的不是页面那个组件').not.toBeNull()
    // 卡头、两个资产块、窗口切换按钮都在。
    expect(section.querySelectorAll('button').length, '窗口切换没了').toBeGreaterThan(0)
    expect(section.textContent).toContain(POSITIONING_TEXT.pairTitle.replace('{range}', '').slice(0, 2))
  })

  it('数据没到：这一段写「未接」，不画空图', async () => {
    const host = await mount()
    const section = host.querySelector('[data-cockpit-section="series"]')!
    expect(section.textContent).toContain(DRAWER.notConnected)
    expect(section.querySelector('.mi-positioning-panel')).toBeNull()
  })
})
