// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import { cockpitTestUi } from './cockpitTestUi'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'

/**
 * 强平判定那一行在**抽屉页头**（用户 2026-12-10：「你放在抽屉标题边上，都比这里好」）。
 *
 * 判据三条：
 * 1. 页头区域里含这句摘要；
 * 2. 「实时爆仓列表」段里不含（段内只有列表本身）；
 * 3. 页头仍两行、高度 ≤72px（这条是结构与样式一起钉：不许为了塞进去多开一行）。
 *
 * `CockpitDrawer` 的 extras 来自 `useCockpitExtras` 这个 hook；这里把 hook 喂一份固定样本，
 * 页面那头的读法不受影响（hook 自己的用例在 pages 目录里）。
 */
const ORDERS = [
  { createdAt: new Date(Date.now() - 30 * 60_000).toISOString(), side: 'short', price: 49_000, qtyBase: 0.2, volUsd: 600_000, cexname: 'Binance' },
  { createdAt: new Date(Date.now() - 90 * 60_000).toISOString(), side: 'long', price: 48_000, qtyBase: 0.5, volUsd: 4_200_000, cexname: 'Binance' }
]

vi.mock('../../../../../../capabilities/derivatives/ui/read/useCockpitExtras', () => ({
  useCockpitExtras: () => ({
    extras: {
      asOf: new Date().toISOString(),
      liquidationBars: { state: 'available', asOf: new Date().toISOString(), stale: false, value: [{ bucketAt: new Date().toISOString(), longUsd: 1e6, shortUsd: 2e6 }] },
      liquidationOrders: { state: 'available', asOf: new Date().toISOString(), stale: false, value: ORDERS },
      whale: {
        scope: 'hyperliquid-only',
        bands: { state: 'empty', asOf: new Date().toISOString() },
        top: { state: 'empty', asOf: new Date().toISOString() }
      }
    },
    reload: () => undefined
  })
}))

const { CockpitDrawer } = await import('@capabilities/derivatives/ui')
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
    root.render(createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(CockpitDrawer, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        text: DRAWER, asset: 'btc', onAssetChange: () => undefined,
        window: '7d', onWindowChange: () => undefined, positioningText: POSITIONING,
        onClose: () => undefined
      })
    }))
  })
  return host
}

describe('强平判定行：在页头，不在段里', () => {
  it('页头第二行右端含这句摘要（数与最大单笔都由样本算）', async () => {
    const host = await mount()
    const header = host.querySelector('[data-cockpit-drawer-header]')
    expect(header).not.toBeNull()
    const line = header!.querySelector('[data-cockpit-verdict]')
    expect(line, '页头没有这句摘要').not.toBeNull()
    expect(line!.textContent).toBe(DRAWER.verdictHit.replace('{count}', '2').replace('{max}', '$4.2M'))
    // 与「读数 … · 9 段」同一行（meta 行）里。
    expect(line!.closest('[data-cockpit-meta]'), '摘要不在 meta 那一行').not.toBeNull()
  })

  it('「实时爆仓列表」段里不再有这一行（段内只有列表本身）', async () => {
    const host = await mount()
    const orders = host.querySelector("[data-cockpit-section='orders']")
    expect(orders).not.toBeNull()
    expect(orders!.textContent ?? '').not.toContain('近 24 小时')
    expect(orders!.querySelector('[data-cockpit-verdict]')).toBeNull()
    // 别处也没有第二份（同一事实全页只出现一次）。
    expect(host.querySelectorAll('[data-cockpit-verdict]')).toHaveLength(1)
  })

  it('页头仍是两行、高度 ≤72px', async () => {
    const host = await mount()
    const header = host.querySelector('[data-cockpit-drawer-header]')!
    expect(header.querySelectorAll('h2, p')).toHaveLength(2)
    const css = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/cockpitDrawer.css'), 'utf8')
    const block = css.slice(css.indexOf('.mi-cockpit-drawer__header {'), css.indexOf('}', css.indexOf('.mi-cockpit-drawer__header {')))
    expect(block, '页头高度上限没了').toContain('max-height: 72px;')
    // 摘要自己不许撑高：单行、不换行。
    const verdict = header.querySelector<HTMLElement>('[data-cockpit-verdict]')!
    expect(verdict.tagName).toBe('SPAN')
  })
})
