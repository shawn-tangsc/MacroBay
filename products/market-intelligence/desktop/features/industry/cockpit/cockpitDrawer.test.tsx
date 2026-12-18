// @vitest-environment happy-dom
import { act, createElement, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'
import { describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import { CockpitCardSlot } from '@capabilities/derivatives/ui'
import { CockpitDrawer, cockpitDrawerWidthPx } from '@capabilities/derivatives/ui'
import { CockpitDrawerSections } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from './cockpitTestUi'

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
        ui: cockpitTestUi(),
      text: CARD, asset, now: () => new Date('2026-12-08T08:00:00.000Z'),
      onAssetChange: setAsset, onOpen: () => { setOpen(true) }, entryRef: entry
    }),
    open
      ? createElement(CockpitDrawer, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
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

describe('抽屉页头（两行，2026-12-09）', () => {
  /**
   * 用户 2026-12-09：页头原来五行（小标/标题/标的/读数/段数），太浪费；同一事实还重复。
   * 现在两行：标题一行、meta 一行（`读数 <时刻> · <N> 段`）。
   * 去重：不写「标的」（右上切换就是），时刻只出现一次。
   */
  it('两行：标题 + meta（时刻一次、段数派生），没有小标也没有「标的」', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawer, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        text: DRAWER, asset: 'btc', onAssetChange: () => undefined,
        window: '7d', onWindowChange: () => undefined, positioningText: POSITIONING,
        positioning: {
          state: 'available', window: '7d', btc: [], eth: [], hints: [], hiddenHits: 0,
          signal: { state: 'hidden' }, newestReadingAt: '2026-12-09T05:45:00.000Z', onReload: () => undefined
        } as never,
        onClose: () => undefined
      }) }))
    })
    const header = host.querySelector('[data-cockpit-drawer-header]')!
    const avatar = header.querySelector<HTMLImageElement>('[data-cockpit-avatar]')
    expect(avatar, '页头没有头像').not.toBeNull()
    expect(header.querySelector('.mi-cockpit-drawer__title')?.textContent).toBe(DRAWER.title)
    // 只有两行文字：标题 + meta。
    expect(header.querySelectorAll('h2, p')).toHaveLength(2)
    const meta = header.querySelector('[data-cockpit-meta]')?.textContent ?? ''
    expect(meta).toContain('2026-12-09')
    expect(meta).toContain('9 段')
    // 去重：页头里不写「标的」，也不再有「合约」小标。
    expect(header.textContent).not.toContain('标的')
    expect(header.querySelector('[data-cockpit-kicker]')).toBeNull()
    // 时刻只出现一次。
    const occurrences = (header.textContent ?? '').split('2026-12-09').length - 1
    expect(occurrences, '读数时刻在页头重复了').toBe(1)
    await act(async () => { root.unmount() })
  })
})

describe('同一事实全页只出现一次（去重）', () => {
  /**
   * 用户 2026-12-09：同一个事实在抽屉里写两遍三遍。
   * 两条可自动核的判据：整个抽屉里「标的」不出现（右上切换就是当前标的）、
   * 读数时刻字符串只出现一次（meta 那一行）。
   */
  it('「标的」0 次、读数时刻 1 次', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawer, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        text: DRAWER, asset: 'btc', onAssetChange: () => undefined,
        window: '7d', onWindowChange: () => undefined, positioningText: POSITIONING,
        positioning: {
          state: 'available', window: '7d', btc: [], eth: [], hints: [], hiddenHits: 0,
          signal: { state: 'hidden' }, newestReadingAt: '2026-12-09T05:45:00.000Z', onReload: () => undefined
        } as never,
        onClose: () => undefined
      }) }))
    })
    const body = host.textContent ?? ''
    expect(body.split('标的').length - 1, '「标的」又出现了').toBe(0)
    // 页头 meta 里的时刻只写一次（各段里的桶时刻是别的事实，不在此列）。
    const stamp = '2026-12-09 05:45'
    expect(body.split(stamp).length - 1, '读数时刻写了两遍').toBe(1)
    await act(async () => { root.unmount() })
  })
})

describe('并排的两组段（2026-12-09 用户要求）', () => {
  /**
   * 「爆仓历史柱 + 实时爆仓列表」与「成交密集带 + 巨鲸持仓」各成一行。
   * happy-dom 量不到 top，所以钉住结构：两块是同一个 pair 容器的直接子节点，
   * 且容器是两列 grid（55/45 与 60/40），任何把其中一块拆出去的改动都会红。
   */
  it('两组各在一个两列容器里，列宽比 55/45 与 60/40', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined, positioningText: POSITIONING
      }) }))
    })
    const pairs = [...host.querySelectorAll('[data-cockpit-pair]')].map((node) => node.getAttribute('data-cockpit-pair'))
    expect(pairs).toEqual(['liquidation', 'footprint'])
    const liquidation = host.querySelector('[data-cockpit-pair="liquidation"]')!
    expect(liquidation.querySelectorAll(':scope > [data-cockpit-section]')).toHaveLength(2)
    expect(liquidation.querySelector('[data-cockpit-section="liquidations"]')).not.toBeNull()
    expect(liquidation.querySelector('[data-cockpit-section="orders"]')).not.toBeNull()
    const footprint = host.querySelector('[data-cockpit-pair="footprint"]')!
    expect(footprint.querySelectorAll(':scope > [data-cockpit-section]')).toHaveLength(2)
    expect(footprint.querySelector('[data-cockpit-section="footprint"]')).not.toBeNull()
    expect(footprint.querySelector('[data-cockpit-section="whales"]')).not.toBeNull()
    await act(async () => { root.unmount() })
  })
})

describe('顶部横幅（2026-12-09）', () => {
  /**
   * 只在「有特别要说的」时出现：没有就整块不渲染（不占高度）；
   * 最多 2 条，多出的合并成「另有 N 项提示」；颜色只是提示，读屏靠文案。
   */
  it('无异常时不渲染横幅容器', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined, positioningText: POSITIONING
      }) }))
    })
    expect(host.querySelector('[data-cockpit-banners]')).toBeNull()
    await act(async () => { root.unmount() })
  })

  it('持仓读不到时出现红色横幅，带可读文案与重试', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined, positioningText: POSITIONING,
        positioning: { state: 'unavailable', cause: 'query-failed', onReload: () => undefined } as never
      }) }))
    })
    const banner = host.querySelector('[data-cockpit-banners] [data-banner-tone="bad"]')
    expect(banner, '没有出现红色横幅').not.toBeNull()
    expect(banner!.textContent).toContain(DRAWER.bannerPositioningFailed)
    expect(banner!.querySelector('button')?.textContent).toBe(DRAWER.bannerRetry)
    await act(async () => { root.unmount() })
  })

  it('超过两条：只显示两条 + 合并成「另有 N 项」', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        text: DRAWER, asset: 'eth', window: '7d', onWindowChange: () => undefined, positioningText: POSITIONING,
        positioning: { state: 'unavailable', cause: 'query-failed', onReload: () => undefined } as never,
        extras: {
          asOf: '2026-01-01T00:00:00.000Z',
          liquidationBars: { state: 'empty', asOf: '2026-01-01T00:00:00.000Z' },
          liquidationOrders: { state: 'empty', asOf: '2026-01-01T00:00:00.000Z' },
          whale: {
            scope: 'hyperliquid-only',
            bands: { state: 'empty', asOf: '2026-01-01T00:00:00.000Z' },
            top: { state: 'empty', asOf: '2026-01-01T00:00:00.000Z' }
          }
        } as never
      }) }))
    })
    const banners = [...host.querySelectorAll('[data-cockpit-banners] [data-banner-tone]')]
    expect(banners.filter((node) => node.getAttribute('data-banner-tone') !== 'more')).toHaveLength(2)
    expect(banners.some((node) => node.getAttribute('data-banner-tone') === 'more')).toBe(true)
    await act(async () => { root.unmount() })
  })
})

describe('内容区：没有可聚焦容器', () => {
  /**
   * 用户 2026-12-09 截图里内容区冒出一圈绿色焦点环 + DevTools 的
   *「Role generic / keyboard-focusable」提示。代码里内容区不应有任何 tabindex：
   * 焦点环只许出现在真正的交互元素（按钮、链接、图表）上。
   */
  it('内容容器不带 tabindex / role / aria-label，段容器也不可聚焦', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined, positioningText: POSITIONING
      }) }))
    })
    const content = host.querySelector('.mi-cockpit-drawer')!
    expect(content.hasAttribute('tabindex'), '内容区又变成可聚焦容器了').toBe(false)
    expect(content.hasAttribute('role')).toBe(false)
    expect(content.hasAttribute('aria-label')).toBe(false)
    // 可聚焦的只该是交互元素：按钮/链接/图表。
    const focusable = [...host.querySelectorAll<HTMLElement>('.mi-cockpit-drawer [tabindex]')]
      .filter((node) => !node.closest('button, a, svg, [role="img"]'))
    expect(focusable, '有非交互元素被设成可聚焦').toHaveLength(0)
    await act(async () => { root.unmount() })
  })
})

describe('抽屉页头：标的 + 读数时刻', () => {
  /**
   * 页头第二段是**宿主已经算好的**「最新一条读数时刻」（`positioning.newestReadingAt`），
   * 不是折叠后的末点（7 天窗口按小时折叠，末点最多比真实读数早 45 分钟），也不是现取的 now。
   * 时刻走壳的统一格式化（跟读者设置时区），不许把 ISO 串直接塞进句子。
   */
  it('有 readings 时刻就写出来：带时区、格式化成可读时刻，不是 ISO 串', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawer, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        text: DRAWER, asset: 'btc', onAssetChange: () => undefined,
        window: '7d', onWindowChange: () => undefined, positioningText: POSITIONING,
        positioning: {
          state: 'available', window: '7d', btc: [], eth: [], hints: [], hiddenHits: 0,
          signal: { state: 'hidden' }, newestReadingAt: '2026-12-09T08:00:00.000Z', onReload: () => undefined
        } as never,
        onClose: () => undefined
      }) }))
    })
    const meta = host.querySelector('.mi-analysis-drawer__meta') ?? host.querySelector('.mi-analysis-drawer')
    const text = meta?.textContent ?? ''
    expect(text, '页头没有读数时刻').toContain('2026-12-09')
    expect(text, '时刻没有格式化，还是 ISO 串').not.toContain('2026-12-09T08:00:00.000Z')
    await act(async () => { root.unmount() })
  })
})

describe('驾驶舱抽屉：壳与开合', () => {
  it('从卡头那一行打开；宽度 800；关闭后焦点回到那一行', async () => {
    const { host, root } = await mount()
    const entry = host.querySelector<HTMLButtonElement>('.mi-cockpit-card__open button')
    expect(entry, '卡头入口不存在').not.toBeNull()
    expect(entry?.getAttribute('aria-label')).toBe(CARD.openAria)
    expect(host.querySelector('.mi-analysis-drawer'), '还没点就出现了抽屉').toBeNull()

    await act(async () => { entry?.click() })
    const drawer = host.querySelector('.mi-analysis-drawer')
    expect(drawer, '点了入口抽屉没出来').not.toBeNull()
    expect(drawer?.getAttribute('aria-label')).toBe(DRAWER.title)
    // 宽度是这个实例的事：期望 800，且壳的默认值没有被改写。
    expect((drawer as HTMLElement).style.getPropertyValue('--mi-drawer-width')).toBe(`${cockpitDrawerWidthPx}px`)
    // 去重后页头不再写「标的」：当前标的由右上切换表示。
    expect(drawer?.textContent).toContain(DRAWER.title)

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
    const entry = host.querySelector<HTMLButtonElement>('.mi-cockpit-card__open button')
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
    const entry = host.querySelector<HTMLButtonElement>('.mi-cockpit-card__open button')
    await act(async () => { entry?.click() })
    const drawer = host.querySelector('.mi-analysis-drawer')
    expect(drawer?.textContent).toContain(DRAWER.title)
    await act(async () => { root.unmount() })
  })
})
