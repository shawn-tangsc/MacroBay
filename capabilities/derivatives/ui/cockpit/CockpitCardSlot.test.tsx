// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { CockpitCardSlot, derivativesText } from '@capabilities/derivatives/ui'
import type {
  DashboardFundingRateHistoryState,
  DashboardPositioningViewState,
  PositioningCells
} from '@capabilities/derivatives/ui'

/**
 * 看板戌狗卡（2026-12-22）：卡头骨架不变，只把卡头以下换成 `PositioningPanel variant="embedded"` 正文。
 * 口径来自界面设计：
 * - 卡头保留徽记、卡名、状态灯、ⓘ、打开抽屉入口；BTC/ETH 分段换成 7天/24小时 tab；
 * - 卡头只有一份，正文 embedded 不带自己的标题/灯/tab；旧三表盘、费率小图、多空比、价位尺、OBS 行不残留；
 * - 状态词/空态走 `PositioningPanel` 自己的规则，不出现旧六槽位词；
 * - 灯只看卡上真正展示的持仓、费率两路源（+ cells）。
 */
const CARD = derivativesText['zh-CN'].cockpit
const DRAWER = derivativesText['zh-CN'].cockpitDrawer
const POS = derivativesText['zh-CN'].positioning

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const at = (hour: number): string => new Date(Date.UTC(2026, 11, 22, hour, 0)).toISOString()
const notional = [
  { observedAt: at(1), notionalUsd: 5.2e9 },
  { observedAt: at(2), notionalUsd: 5.24e9 }
]
const positioningAvailable: DashboardPositioningViewState = {
  state: 'available', window: '7d', btc: notional, eth: notional,
  changeBtc: { h1Pct: 0.3, h24Pct: 0.5 }, changeEth: { h1Pct: -0.2, h24Pct: 0.3 },
  hints: [], hiddenHits: 0, signal: { state: 'hidden' }, pointAt: at(2), newestReadingAt: at(2),
  onReload: () => undefined
}
const fundingAvailable: DashboardFundingRateHistoryState = {
  state: 'available',
  btc: [{ observedAt: at(1), ratePercent: 0.0082, paymentDirection: 'long-pays-short' }],
  eth: [{ observedAt: at(1), ratePercent: -0.0042, paymentDirection: 'short-pays-long' }]
}
const cellsAvailable: PositioningCells = { oi: 'available', funding: 'available', reasons: {} }

const roots: Root[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

async function mount(props: Readonly<{
  positioning?: DashboardPositioningViewState
  funding?: DashboardFundingRateHistoryState
  window?: '7d' | '24h'
  onWindowChange?: (window: '7d' | '24h') => void
  cells?: PositioningCells
  onOpenSources?: () => void
  onOpen?: () => void
}> = {}): Promise<HTMLElement> {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(CockpitCardSlot, {
        positioning: props.positioning ?? positioningAvailable,
        funding: props.funding ?? fundingAvailable,
        window: props.window ?? '7d',
        onWindowChange: props.onWindowChange ?? (() => undefined),
        ...(props.cells === undefined ? {} : { cells: props.cells }),
        ...(props.onOpenSources === undefined ? {} : { onOpenSources: props.onOpenSources }),
        ...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })
      })
    }))
  })
  return host
}

describe('卡头骨架不变，只换内容区（embedded PositioningPanel）', () => {
  it('卡头只有一份：徽记/卡名/状态灯/ⓘ/打开入口都在；标题仍是骨架卡名，不是 pairTitle', async () => {
    const onOpen = vi.fn()
    const host = await mount({ onOpen })
    expect(host.querySelectorAll('.mi-cockpit-card')).toHaveLength(1)
    expect(host.querySelectorAll('[data-card-head]')).toHaveLength(1)
    expect(host.querySelectorAll('[data-card-head-light] [data-card-status-light]')).toHaveLength(1)
    expect(host.querySelector('h2')?.textContent).toContain(CARD.cardName)
    expect(host.querySelector('h2')?.textContent).not.toContain(POS.pairTitle)
    expect(host.querySelector('button[aria-label="' + CARD.cardInfoAria + '"]')).not.toBeNull()
    const entry = host.querySelector<HTMLButtonElement>('.mi-cockpit-card__open button')
    expect(entry?.getAttribute('aria-label')).toBe(CARD.openAria)
    await act(async () => { entry?.click() })
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('ⓘ 口径换成持仓名义额与资金费率那段（cockpitDrawer.sectionSeriesHow）', async () => {
    const host = await mount()
    const info = host.querySelector<HTMLButtonElement>('button[aria-label="' + CARD.cardInfoAria + '"]')!
    await act(async () => { info.click() })
    expect(document.body.textContent).toContain(DRAWER.sectionSeriesHow)
    expect(document.body.textContent).not.toContain('三只表与价位尺')
  })

  it('卡头右槽只有 7天/24小时一个切换，点击切换与抽屉共用回调；BTC/ETH 分段消失', async () => {
    const onWindowChange = vi.fn()
    const host = await mount({ onWindowChange })
    const tabs = host.querySelectorAll('.mi-positioning-panel__tabs')
    expect(tabs).toHaveLength(1)
    expect(tabs[0]!.closest('[data-card-head]')).not.toBeNull()
    expect(host.querySelector(`[aria-label="${CARD.assetGroup}"]`)).toBeNull()
    const buttons = [...tabs[0]!.querySelectorAll('button')]
    expect(buttons.map(button => button.textContent)).toEqual([POS.window7d, POS.window24h])
    await act(async () => { buttons[1]!.click() })
    expect(onWindowChange).toHaveBeenCalledWith('24h')
  })

  it('正文是 embedded：没有第二份卡头/标题/灯/tab，有 BTC/ETH 两行读数与持仓/费率图；不画多空比/足迹行', async () => {
    const host = await mount()
    expect(host.querySelector('.mi-positioning-panel')).not.toBeNull()
    expect(host.querySelector('.mi-positioning-panel__head')).toBeNull()
    expect(host.querySelector('.mi-positioning-panel__tabs')?.closest('[data-card-head]')).not.toBeNull()
    expect(host.querySelectorAll('.mi-positioning-panel__asset')).toHaveLength(2)
    expect(host.querySelector('.mi-positioning-panel__asset[data-asset="btc"]')).not.toBeNull()
    expect(host.querySelector('.mi-positioning-panel__asset[data-asset="eth"]')).not.toBeNull()
    expect(host.querySelector('.mi-positioning-panel__chart-wrap')).not.toBeNull()
    expect(host.querySelector('.mi-positioning-panel__ratio-row')).toBeNull()
    expect(host.querySelector('.mi-positioning-panel__footprint-row')).toBeNull()
  })

  it('旧内容从卡上撤掉：没有 OBS 行、美术层三表盘/费率小图/多空比/价位尺/DOM 文本槽位', async () => {
    const host = await mount()
    for (const selector of [
      '.mi-cockpit-card__artwork', '.mi-cockpit-card__obs', '#obsLine', '#lv1', '#lv2', '#rv1', '#rv2',
      '#mv1', '#mv2', '#fundVal', '#rleg', '#lsChart', '#bandB', '#tabB', '#tabE'
    ]) {
      expect(host.querySelector(selector), `${selector} 还留在卡上`).toBeNull()
    }
  })

  it('卡内 padding 清零、不再用 979/350 占位撑高，图表高度跟随左列读数卡（CSS + 结构）', async () => {
    const host = await mount()
    const css = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/cockpitCard.css'), 'utf8')
    const panelCss = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/positioning/PositioningPanel.css'), 'utf8')
    const content = host.querySelector('.mi-cockpit-card__content')
    expect(content?.querySelector('.mi-positioning-panel')).not.toBeNull()
    // 旧占位（979:350 sizer）与拉满高度的规则都撤掉：内容区由 PositioningPanel 正文自身决定高度。
    expect(css).not.toContain('aspect-ratio: 979 / 350')
    expect(css).not.toContain('.mi-cockpit-card__content::before')
    expect(css).not.toContain('.mi-cockpit-card__content > *')
    expect(css).not.toContain('.mi-cockpit-card__content .mi-positioning-panel__body')
    expect(css).not.toContain('.mi-cockpit-card__content .mi-positioning-panel__chart-wrap')
    const panelContentRule = /\.mi-cockpit-card__content \.mi-positioning-panel \{[^}]*\}/u.exec(css)?.[0] ?? ''
    expect(panelContentRule).toContain('padding: 0;')
    expect(panelContentRule).not.toContain('height: 100%')
    expect(panelContentRule).not.toContain('flex:')
    // 卡内只把图表体 min-height 降为 0（不拉高、不改全局 180px 下限）：异常态也不会让右列高过左列。
    const chartBodyRule = /\.mi-cockpit-card__content \.mi-positioning-panel__chart-body \{[^}]*\}/u.exec(css)?.[0] ?? ''
    expect(chartBodyRule).toContain('min-height: 0;')
    expect(chartBodyRule).not.toContain('flex:')
    expect(chartBodyRule).not.toContain('height: 100%')
    expect(panelCss).toMatch(/\.mi-positioning-panel__chart-body \{[^}]*min-height: 180px;/u)
    // 两列等高的唯一来源：Panel 自己 body 的 stretch（左列由 BTC/ETH 两张读数卡固定高度撑起）。
    expect(panelCss).toMatch(/\.mi-positioning-panel__body \{[^}]*align-items: stretch;/u)
    // 窄视口沿用 Panel 自己的容器查询，卡内不写死宽高/裁切。
    expect(panelCss).toContain('@container (max-width: 700px)')
    expect(css).toMatch(/\.mi-cockpit-card \{[^}]*overflow: visible;/u)
  })
})

describe('内容状态沿用 PositioningPanel 自己的规则', () => {
  it('加载中：用它的 LoadingState / text.loading，不出现旧六槽位状态词', async () => {
    const host = await mount({
      positioning: { state: 'loading' },
      funding: { state: 'loading' },
      cells: cellsAvailable
    })
    const loading = host.querySelector('[data-loading-state]')
    expect(loading).not.toBeNull()
    expect(loading?.textContent).toContain(POS.loading)
    expect(host.textContent).not.toContain(CARD.notConnected)
    expect(host.textContent).not.toContain('没读到')
    expect(host.textContent).not.toContain('读取失败')
  })

  it('读失败：SourceStateLine 写它的状态句并给重试入口，不出现未接', async () => {
    const host = await mount({
      positioning: { state: 'unavailable', cause: 'query-failed', onReload: () => undefined },
      funding: { state: 'unavailable' },
      cells: { oi: 'unreadable', funding: 'unreadable', reasons: {} }
    })
    expect(host.querySelector('[data-positioning-source-cell="unreadable"]')).not.toBeNull()
    expect(host.textContent).toContain(POS.sourceUnreadable)
    expect(host.textContent).not.toContain(CARD.notConnected)
  })

  it('确实为空：写它自己的空态句', async () => {
    const host = await mount({
      positioning: { state: 'empty', onReload: () => undefined },
      funding: { state: 'empty' },
      cells: cellsAvailable
    })
    expect(host.textContent).toContain(POS.empty)
    expect(host.textContent).not.toContain(CARD.notConnected)
  })

  it('单格没配置：SourceStateLine 写它的「还没有配置来源」', async () => {
    const host = await mount({
      positioning: positioningAvailable,
      funding: fundingAvailable,
      cells: { oi: 'missing', funding: 'available', reasons: {} }
    })
    expect(host.textContent).toContain(POS.sourceMissing)
  })

  it('两格都关闭：整块遮罩 + 启用按钮；没有接入口时不渲染假按钮', async () => {
    const onOpenSources = vi.fn()
    const host = await mount({
      positioning: { state: 'loading' },
      funding: { state: 'loading' },
      cells: { oi: 'disabled', funding: 'disabled', reasons: {} },
      onOpenSources
    })
    expect(host.querySelector('.mi-source-veil')).not.toBeNull()
    expect(host.querySelector('[data-card-state="disabled"]')).not.toBeNull()
    const enable = [...host.querySelectorAll('button')].find(button => button.textContent === POS.enableData)
    expect(enable).toBeDefined()
    await act(async () => { enable?.click() })
    expect(onOpenSources).toHaveBeenCalledTimes(1)

    const without = await mount({
      positioning: { state: 'loading' },
      funding: { state: 'loading' },
      cells: { oi: 'disabled', funding: 'disabled', reasons: {} }
    })
    expect([...without.querySelectorAll('button')].some(button => button.textContent === POS.enableData)).toBe(false)
  })
})

describe('卡头状态灯只看这张卡实际展示的持仓、费率两路源', () => {
  const toneOf = (host: HTMLElement): string | null =>
    host.querySelector('[data-card-head-light] [data-card-status-light]')?.getAttribute('data-tone') ?? null

  it('持仓、费率都通 → 绿；一路失败一路通 → 黄；两路都失败 → 红', async () => {
    const ok = await mount({ positioning: positioningAvailable, funding: fundingAvailable, cells: cellsAvailable })
    expect(toneOf(ok)).toBe('ok')
    const one = await mount({
      positioning: { state: 'unavailable', cause: 'query-failed', onReload: () => undefined },
      funding: fundingAvailable,
      cells: { oi: 'unreadable', funding: 'available', reasons: {} }
    })
    expect(toneOf(one)).toBe('warn')
    const bad = await mount({
      positioning: { state: 'unavailable', cause: 'query-failed', onReload: () => undefined },
      funding: { state: 'unavailable' },
      cells: { oi: 'unreadable', funding: 'unreadable', reasons: {} }
    })
    expect(toneOf(bad)).toBe('bad')
  })

  it('两格都关闭 / 都还没回来 → 灰；旧读数 → 黄；读屏名非空', async () => {
    const muted = await mount({
      positioning: { state: 'loading' },
      funding: { state: 'loading' },
      cells: { oi: 'disabled', funding: 'disabled', reasons: {} }
    })
    expect(toneOf(muted)).toBe('muted')
    const loading = await mount({
      positioning: { state: 'loading' },
      funding: { state: 'loading' },
      cells: cellsAvailable
    })
    expect(toneOf(loading)).toBe('muted')
    const stale = await mount({
      positioning: { ...positioningAvailable, staleSince: at(0) },
      funding: fundingAvailable,
      cells: cellsAvailable
    })
    expect(toneOf(stale)).toBe('warn')
    const light = stale.querySelector('[data-card-head-light] [data-card-status-light]')
    expect(light?.getAttribute('aria-label')).toBeTruthy()
  })
})
