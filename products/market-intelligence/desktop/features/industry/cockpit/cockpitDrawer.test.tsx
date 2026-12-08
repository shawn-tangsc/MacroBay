// @vitest-environment happy-dom
import { act, createElement, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import { CockpitCardSlot } from './CockpitCardSlot'
import { CockpitDrawer, cockpitDrawerWidthPx } from './CockpitDrawer'

/**
 * 抽屉第 1 阶段：壳与开合（2026-12-08）。
 *
 * 四条判据，每条都是技术文档 §4.2 的原话：
 * - 从**卡头那一行**打开（入口唯一，可聚焦、有可访问名）；
 * - 关闭后**焦点回到那一行**；
 * - Esc 与**点遮罩**都能关；
 * - 宽度是**这一个实例**的 800，壳的默认 520 不受影响。
 */
const CARD = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpit
const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const POSITIONING = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning

function Harness(): React.JSX.Element {
  const [asset, setAsset] = useState<'btc' | 'eth'>('btc')
  const [open, setOpen] = useState(false)
  const entry = useRef<HTMLButtonElement | null>(null)
  return createElement('div', null,
    createElement(CockpitCardSlot, {
      text: CARD, asset, now: () => new Date('2026-12-08T08:00:00.000Z'),
      onAssetChange: setAsset, onOpen: () => { setOpen(true) }, entryRef: entry
    }),
    open
      ? createElement(CockpitDrawer, {
          text: DRAWER, asset, onAssetChange: setAsset,
          window: '7d', onWindowChange: () => undefined,
          positioningText: POSITIONING, ratioAsset: asset, onRatioAssetChange: setAsset,
          onClose: () => { setOpen(false) }, returnFocusTo: entry.current
        })
      : null
  )
}

async function mount(): Promise<{ host: HTMLElement; root: ReturnType<typeof createRoot> }> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => { root.render(createElement(Harness)) })
  return { host, root }
}

describe('驾驶舱抽屉：壳与开合', () => {
  it('从卡头那一行打开；宽度 800；关闭后焦点回到那一行', async () => {
    const { host, root } = await mount()
    const entry = host.querySelector<HTMLButtonElement>('.mi-cockpit-card__entry')
    expect(entry, '卡头入口不存在').not.toBeNull()
    expect(entry?.getAttribute('aria-label')).toBe(CARD.openAria)
    expect(host.querySelector('.mi-analysis-drawer'), '还没点就出现了抽屉').toBeNull()

    await act(async () => { entry?.click() })
    const drawer = host.querySelector('.mi-analysis-drawer')
    expect(drawer, '点了入口抽屉没出来').not.toBeNull()
    expect(drawer?.getAttribute('aria-label')).toBe(DRAWER.title)
    // 宽度是这个实例的事：期望 800，且壳的默认值没有被改写。
    expect((drawer as HTMLElement).style.getPropertyValue('--mi-drawer-width')).toBe(`${cockpitDrawerWidthPx}px`)
    expect(drawer?.textContent).toContain(DRAWER.assetLabel.replace('{asset}', 'BTC'))

    // 点关闭键 → 抽屉消失，焦点回到入口。关闭键是页头控件区里的最后一颗（前面有资产切换）。
    const controls = drawer?.querySelectorAll<HTMLButtonElement>('.mi-analysis-drawer__controls button') ?? []
    const close = controls[controls.length - 1]
    await act(async () => { close?.click() })
    expect(host.querySelector('.mi-analysis-drawer'), '点了关闭抽屉还在').toBeNull()
    expect(document.activeElement, '焦点没回到卡头入口').toBe(entry)

    await act(async () => { root.unmount() })
  })

  it('Esc 关闭，点遮罩也关闭', async () => {
    const { host, root } = await mount()
    const entry = host.querySelector<HTMLButtonElement>('.mi-cockpit-card__entry')
    await act(async () => { entry?.click() })
    expect(host.querySelector('.mi-analysis-drawer')).not.toBeNull()

    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(host.querySelector('.mi-analysis-drawer'), 'Esc 没关掉').toBeNull()

    await act(async () => { entry?.click() })
    const scrim = host.querySelector<HTMLElement>('[data-mi-side-drawer-scrim]')
    expect(scrim, '遮罩不存在').not.toBeNull()
    await act(async () => { scrim?.click() })
    expect(host.querySelector('.mi-analysis-drawer'), '点遮罩没关掉').toBeNull()

    await act(async () => { root.unmount() })
  })

  it('切到 ETH：抽屉与卡面读同一份资产状态', async () => {
    const { host, root } = await mount()
    const ethTab = host.querySelector<SVGGElement>('#tabE')
    await act(async () => { ethTab?.dispatchEvent(new Event('click')) })
    const entry = host.querySelector<HTMLButtonElement>('.mi-cockpit-card__entry')
    await act(async () => { entry?.click() })
    const drawer = host.querySelector('.mi-analysis-drawer')
    expect(drawer?.textContent).toContain(DRAWER.assetLabel.replace('{asset}', 'ETH'))
    await act(async () => { root.unmount() })
  })
})
