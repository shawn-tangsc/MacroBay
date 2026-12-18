// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import { CockpitDrawerSections } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from './cockpitTestUi'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'

/**
 * 锚点导航整行已按用户 2026-12-09 的要求删除（用户：「这一整块我都不要了」）。
 *
 * 删的是导航条，不是段落：跳转目标（section id）与故事线顺序都还在。
 * 这一条守住「别再悄悄加回来」，也守住顺序不被调乱。
 */
const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const POSITIONING = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning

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
    root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
      text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined, positioningText: POSITIONING
    }) }))
  })
  return host
}

describe('锚点导航已删除，段落顺序与跳转目标保留', () => {
  it('整页没有 nav 元素，也没有任何锚点链接', async () => {
    const host = await mount()
    expect(host.querySelector('nav'), '导航条又被加回来了').toBeNull()
    expect(host.querySelector('[data-cockpit-anchor]')).toBeNull()
  })

  it('故事线顺序不变，九段 id 都在（跳转目标仍可用）', async () => {
    const host = await mount()
    const ids = [...host.querySelectorAll<HTMLElement>('[data-cockpit-section]')]
      .map((node) => node.getAttribute('data-cockpit-section'))
    // 「强平判定」不再独立成段（用户 2026-12-10：并进页头），段落数 10 → 9。
    expect(ids).toEqual([
      'dials', 'map', 'heatmap', 'liquidations',
      'orders', 'series', 'ratios', 'footprint', 'whales'
    ])
    for (const id of ids) expect(host.querySelector(`#cockpit-${id}`), `${id} 的跳转目标不见了`).not.toBeNull()
  })
})
