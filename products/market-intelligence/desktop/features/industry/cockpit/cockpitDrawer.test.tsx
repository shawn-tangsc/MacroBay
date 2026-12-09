// @vitest-environment happy-dom
import { act, createElement, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import { CockpitCardSlot } from './CockpitCardSlot'
import { CockpitDrawer, cockpitDrawerWidthPx } from './CockpitDrawer'
import { CockpitDrawerSections } from './CockpitDrawerSections'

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

describe('抽屉页头（2026-12-09 参考样式）', () => {
  it('大圆头像 + 小标 + 大标题 + 两行副信息 + 底部状态（段数按锚点表算）', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawer, {
        text: DRAWER, asset: 'btc', onAssetChange: () => undefined,
        window: '7d', onWindowChange: () => undefined, positioningText: POSITIONING,
        positioning: {
          state: 'available', window: '7d', btc: [], eth: [], hints: [], hiddenHits: 0,
          signal: { state: 'hidden' }, newestReadingAt: '2026-12-09T05:45:00.000Z', onReload: () => undefined
        } as never,
        onClose: () => undefined
      }) }))
    })
    // 头像是卡面同一张图，不是小图标
    const avatar = host.querySelector<HTMLImageElement>('[data-cockpit-avatar]')
    expect(avatar, '页头没有头像').not.toBeNull()
    expect(avatar!.getAttribute('src') ?? '').toContain('data:image/jpeg')
    // 小标不是英文大字：中文短标
    expect(host.querySelector('[data-cockpit-kicker]')?.textContent).toBe(DRAWER.headerKicker)
    // 大标题与卡头同一句
    expect(host.querySelector('.mi-cockpit-drawer__title')?.textContent).toBe(DRAWER.title)
    expect(DRAWER.title).toContain('戌狗')
    // 两行副信息
    const lines = [...host.querySelectorAll('.mi-cockpit-drawer__meta-line')].map((node) => node.textContent ?? '')
    expect(lines[0]).toContain('BTC')
    expect(lines[1]).toContain('2026-12-09')
    // 底部状态：段数按锚点表算（现在是 10），时刻跟着数据
    const status = host.querySelector('[data-cockpit-status]')?.textContent ?? ''
    expect(status).toContain('10 段')
    expect(status).toContain('2026-12-09')
    await act(async () => { root.unmount() })
  })
})

describe('段头的描述性文字全在 ⓘ 里（2026-12-09 新规矩）', () => {
  it('十段都有 ⓘ，且 ⓘ 在标题**左边**；正文里没有任何一段的「怎么看」句子', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
        text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined, positioningText: POSITIONING
      }) }))
    })
    const sections = [...host.querySelectorAll<HTMLElement>('[data-cockpit-section]')]
    expect(sections.length).toBe(10)
    for (const section of sections) {
      const head = section.querySelector('.mi-cockpit-drawer__section-head')!
      const info = head.querySelector<HTMLElement>('button[aria-label]')
      const title = head.querySelector<HTMLElement>('h3')
      expect(info, `${section.id} 没有那颗 ⓘ`).not.toBeNull()
      expect(info!.getAttribute('aria-label')).toBe(DRAWER.sectionInfoAria)
      // ⓘ 必须排在标题**前面**（DOM 顺序，不是靠 CSS 挪位置）。
      expect(
        info!.compareDocumentPosition(title!) & Node.DOCUMENT_POSITION_FOLLOWING,
        `${section.id} 的 ⓘ 不在标题左边`
      ).toBeTruthy()
    }
    // 正文里不该再出现任何一段的「怎么看」句子。
    const body = host.textContent ?? ''
    for (const sentence of [
      DRAWER.sectionDials, DRAWER.sectionSeriesHow, DRAWER.sectionRatiosHow,
      DRAWER.sectionFootprintHow, DRAWER.sectionLiquidationHow,
      DRAWER.sectionLiquidationBarsHow, DRAWER.sectionOrdersHow,
      DRAWER.sectionWhaleHow, DRAWER.sectionHeatmapHow, DRAWER.sectionMapHow
    ]) {
      expect(body).not.toContain(sentence)
    }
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
