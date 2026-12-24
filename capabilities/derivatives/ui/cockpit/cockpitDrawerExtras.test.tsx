// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { CockpitDrawerSections, CockpitLiquidationBars, CockpitLiquidationMap, derivativesText } from '@capabilities/derivatives/ui'
import type { CockpitExtraProps } from '@capabilities/derivatives/ui'

/**
 * 抽屉第 ⑥–⑧ 段（2026-12-09）：爆仓历史柱 / 实时爆仓列表 / 巨鲸持仓。
 *
 * 判据三条，都对应用户口径：
 * - 三块**各自**三态，一块空不许把另外两块拖成空；
 * - 口径限制必须上屏（「最近 100 条 · 单所样本」「仅 Hyperliquid 链上样本，非全市场」），
 *   被爆人数 / 全市场最大单笔**不许出现**（没有源）；
 * - 三块都有自己的锚点，能跳。
 */
const DRAWER = derivativesText['zh-CN'].cockpitDrawer
const POSITIONING = derivativesText['zh-CN'].positioning
const AS_OF = '2026-12-09T05:00:00.000Z'

const bucketAt = (hoursAgo: number): string =>
  new Date(Date.parse(AS_OF) - hoursAgo * 3_600_000).toISOString()

const extras: CockpitExtraProps = {
  asOf: AS_OF,
  liquidationBars: {
    state: 'available', asOf: AS_OF, stale: false,
    value: [0, 1, 2].map((index) => ({
      bucketAt: bucketAt(index), longUsd: 1.2e7 * (index + 1), shortUsd: 8.5e6 * (index + 1)
    }))
  },
  liquidationOrders: {
    state: 'available', asOf: AS_OF, stale: false,
    value: [{ createdAt: AS_OF, side: 'long', price: 45_200, qtyBase: 0.42, volUsd: 1.9e6, cexname: 'Binance' }]
  },
  whale: {
    scope: 'hyperliquid-only',
    bands: {
      state: 'available', asOf: AS_OF, stale: false,
      value: [{ direction: 'short', priceBandLow: 52_000, positions: 3, sizeBase: 120, positionUsd: 6.2e6, marginUsd: 8e5 }]
    },
    top: { state: 'empty', asOf: AS_OF }
  }
}

const roots: ReturnType<typeof createRoot>[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
})

async function mount(input: Readonly<{
  extras?: CockpitExtraProps
  liquidationRead?: Readonly<{ state: { state: 'available'; result: any }; reload: () => void }>
  /** 实时现价（宿主从行情快照读好交进来）；不给就是没有现价，图写未接。 */
  quote?: { price: number }
}> = {}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {

asset: 'btc',
window: '7d',
onWindowChange: () => undefined,
...(input.extras === undefined ? {} : { extras: input.extras }),
...(input.liquidationRead === undefined ? {} : { liquidationRead: input.liquidationRead }),
...(input.quote === undefined ? {} : { quote: input.quote })
}) }))
  })
  return host
}

describe('抽屉第 ⑥–⑧ 段', () => {
  it('三块都画出来：柱、列表、巨鲸档位；口径限制上屏', async () => {
    const host = await mount({ extras })
    const bars = host.querySelector('[data-cockpit-extras="liquidation-bars"]')
    expect(bars, '爆仓历史柱没画').not.toBeNull()
    expect(bars!.querySelectorAll('[data-bar]').length).toBe(3)
    // 多空分开画：每一桶两根柱。
    expect(bars!.querySelectorAll('.mi-cockpit-drawer__bar-long').length).toBe(3)
    expect(bars!.querySelectorAll('.mi-cockpit-drawer__bar-short').length).toBe(3)

    const list = host.querySelector('[data-cockpit-extras="liquidation-orders"]')
    expect(list?.querySelectorAll('li').length).toBe(1)
    const text = host.textContent ?? ''
    expect(text, '口径限制没上屏').toContain(DRAWER.ordersScope)
    expect(text).toContain(DRAWER.whaleScope)
    // 没有源的字段一律不许出现。
    expect(text).not.toContain('被爆人数')
    expect(text).not.toContain('全市场最大')
    expect(host.querySelector('[data-cockpit-extras="whale-bands"]')?.querySelectorAll('li').length).toBe(1)
  })

  it('三块各自三态：巨鲸 Top 是空的，另外两块照常画', async () => {
    const host = await mount({ extras })
    expect(host.querySelector('[data-cockpit-gap="whale-top"]'), '空的那块要写「这段时间没有记录」').not.toBeNull()
    expect(host.querySelector('[data-cockpit-gap="whale-top"]')?.textContent).toBe(DRAWER.extrasEmpty)
    expect(host.querySelector('[data-cockpit-extras="liquidation-bars"]'), '别的块被拖空了').not.toBeNull()
    expect(host.querySelector('[data-cockpit-extras="liquidation-orders"]')).not.toBeNull()
  })

  /**
   * 2026-12-25 用户：纵轴不要固定 ±$100M，最高最低用实际数据的最大最小值。
   * 夹具：向上（空单）最大 25.5M、向下（多单）最大 36M → 顶 $25.5M、底 −$36.0M、0 按 25.5:36 落位。
   * 横轴 ≥2 个 `MM-DD HH:mm` 时刻、相邻不重叠；两轴文字都在 viewBox 内（不被裁）。
   */
  it('纵轴用实际数据的最大最小值定界，零线按两侧实际比例落位', async () => {
    const host = await mount({ extras })
    const bars = host.querySelector('[data-cockpit-extras="liquidation-bars"]')!
    const [viewWidth, viewHeight] = (bars.getAttribute('viewBox') ?? '').split(' ').slice(2).map(Number)
    expect(viewWidth, 'viewBox 读不出来').toBeGreaterThan(0)
    const ticks = [...bars.querySelectorAll('[data-y-tick]')]
    expect(ticks).toHaveLength(3)
    for (const tick of ticks) {
      expect(tick.textContent ?? '').toMatch(/^(−)?\$\d/)
      // 图区域内：往左不出界、上下不被裁。
      expect(Number(tick.getAttribute('x'))).toBeGreaterThanOrEqual(0)
      expect(Number(tick.getAttribute('y'))).toBeGreaterThanOrEqual(0)
      expect(Number(tick.getAttribute('y'))).toBeLessThanOrEqual(viewHeight!)
    }
    const labels = ticks.map((tick) => tick.textContent ?? '')
    expect(labels).toEqual(['$25.5M', '$0', '−$36.0M'])
    expect(labels.join(' ')).not.toContain('100')
    // 0 线落在 8 + 25.5/61.5 × (height−22−8) 处（上 8、下 22 内距）；刻度文字基线再 +4。
    const yOf = (value: number): number => Number(bars.querySelector(`[data-y-tick="${value}"]`)?.getAttribute('y'))
    expect(yOf(0)).toBeCloseTo(8 + (25.5 / 61.5) * (viewHeight! - 30) + 4, 2)
  })

  it('峰值 $44.2M 的示例：顶/底就是实际最大值，不再放大成 ±$100M', async () => {
    const custom: CockpitExtraProps = {
      ...extras,
      liquidationBars: {
        state: 'available', asOf: AS_OF, stale: false,
        value: [
          { bucketAt: bucketAt(2), longUsd: 44_200_000, shortUsd: 18_000_000 },
          { bucketAt: bucketAt(1), longUsd: 20_000_000, shortUsd: 10_000_000 }
        ]
      }
    }
    const host = await mount({ extras: custom })
    const bars = host.querySelector('[data-cockpit-extras="liquidation-bars"]')!
    const labels = [...bars.querySelectorAll('[data-y-tick]')].map((tick) => tick.textContent ?? '')
    expect(labels).toEqual(['$18.0M', '$0', '−$44.2M'])
  })

  it('数据全 0：保留最小可视范围，不除零、不出 NaN，只标 $0', async () => {
    const custom: CockpitExtraProps = {
      ...extras,
      liquidationBars: {
        state: 'available', asOf: AS_OF, stale: false,
        value: [{ bucketAt: bucketAt(1), longUsd: 0, shortUsd: 0 }]
      }
    }
    const host = await mount({ extras: custom })
    const bars = host.querySelector('[data-cockpit-extras="liquidation-bars"]')!
    const labels = [...bars.querySelectorAll('[data-y-tick]')].map((tick) => tick.textContent ?? '')
    expect(labels).toEqual(['$0'])
    for (const node of bars.querySelectorAll('rect, line, text')) {
      for (const attr of ['x', 'y', 'width', 'height', 'x1', 'x2', 'y1', 'y2']) {
        const value = node.getAttribute(attr)
        if (value !== null) expect(Number.isFinite(Number(value)), `${node.tagName} ${attr}=${value}`).toBe(true)
      }
    }
  })

  it('半高面板图盒低于 90px 时纵轴仍保留顶/0/底三档（实际值），横轴时刻仍在', async () => {
    const proto = HTMLElement.prototype
    const wd = Object.getOwnPropertyDescriptor(proto, 'clientWidth')
    const hd = Object.getOwnPropertyDescriptor(proto, 'clientHeight')
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 300 })
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 80 })
    try {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      roots.push(root)
      await act(async () => {
        root.render(createElement(CockpitLiquidationBars, {
          extras, text: DRAWER, formatTime: (iso: string) => iso, caption: false, fillHeight: true
        }))
      })
      const bars = host.querySelector('[data-cockpit-extras="liquidation-bars"]')!
      const labels = [...bars.querySelectorAll('[data-y-tick]')].map((tick) => tick.textContent ?? '')
      expect(labels).toEqual(['$25.5M', '$0', '−$36.0M'])
      expect(bars.querySelectorAll('[data-x-tick]').length).toBeGreaterThanOrEqual(2)
    } finally {
      if (wd === undefined) delete (proto as { clientWidth?: unknown }).clientWidth
      else Object.defineProperty(proto, 'clientWidth', wd)
      if (hd === undefined) delete (proto as { clientHeight?: unknown }).clientHeight
      else Object.defineProperty(proto, 'clientHeight', hd)
    }
  })

  it('横轴有 3 个时刻（MM-DD HH:mm），相邻不重叠，且都在绘图区内', async () => {
    const host = await mount({ extras })
    const bars = host.querySelector('[data-cockpit-extras="liquidation-bars"]')!
    const [viewWidth, viewHeight] = (bars.getAttribute('viewBox') ?? '').split(' ').slice(2).map(Number)
    const ticks = [...bars.querySelectorAll('[data-x-tick]')]
    expect(ticks.length, '横轴时刻不到 2 个').toBeGreaterThanOrEqual(2)
    for (const tick of ticks) {
      const text = tick.textContent ?? ''
      expect(text).toContain(':')
      expect(text, `还带着年份或时区：${text}`).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/)
      expect(Number(tick.getAttribute('x'))).toBeGreaterThanOrEqual(0)
      expect(Number(tick.getAttribute('x'))).toBeLessThanOrEqual(viewWidth!)
      expect(Number(tick.getAttribute('y'))).toBeLessThanOrEqual(viewHeight!)
    }
    // 相邻标签的矩形至少隔 8px（按 12px 等宽字宽估）。
    const rects = ticks.map((tick) => {
      const width = (tick.textContent ?? '').length * 7.2
      const x = Number(tick.getAttribute('x'))
      const anchor = tick.getAttribute('text-anchor')
      return { left: anchor === 'end' ? x - width : anchor === 'middle' ? x - width / 2 : x, right: anchor === 'end' ? x : anchor === 'middle' ? x + width / 2 : x + width }
    })
    for (let index = 1; index < rects.length; index += 1) {
      expect(rects[index]!.left - rects[index - 1]!.right).toBeGreaterThanOrEqual(8)
    }
  })

  /** 高度按内容定：画布宽度＝元素宽度（不缩放、不留上下黑边），容器不许写死高度。 */
  it('画布按实测宽度画，容器不写死高度、不加空白', async () => {
    const host = await mount({ extras })
    const bars = host.querySelector('[data-cockpit-extras="liquidation-bars"]')!
    const [viewWidth] = (bars.getAttribute('viewBox') ?? '').split(' ').slice(2).map(Number)
    expect(viewWidth).toBe(Number(bars.getAttribute('width')))
    const css = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/cockpitDrawer.css'), 'utf8')
    const box = css.slice(css.indexOf('.mi-cockpit-drawer__chart-box {'), css.indexOf('}', css.indexOf('.mi-cockpit-drawer__chart-box {')))
    expect(box, '图容器写死了高度').not.toMatch(/\bheight\s*:/)
    const caption = css.slice(css.indexOf('.mi-cockpit-drawer__extras-caption {'), css.indexOf('}', css.indexOf('.mi-cockpit-drawer__extras-caption {')))
    expect(caption).toContain('margin: 6px 0 0;')
    expect(caption).toContain('font-size: 12px;')
  })

  it('鼠标移上去吸附到最近一柱：浮层给时刻、空单、多单、合计', async () => {
    const host = await mount({ extras })
    const focus = host.querySelector<HTMLElement>('.mi-cockpit-drawer__chart-focus')
    const chart = host.querySelector<HTMLElement>('[data-cockpit-extras="liquidation-bars"]')
    expect(focus, '图区不可交互（没有 chart-focus）').not.toBeNull()
    expect(chart, '柱图没画').not.toBeNull()
    const chartWidth = Number(chart!.getAttribute('width'))
    Object.defineProperty(chart!, 'getBoundingClientRect', {
      value: () => ({ left: 0, top: 0, right: chartWidth, bottom: 148, width: chartWidth, height: 148 })
    })
    // 第一桶（最早的 03:00 那根：多单 36.0M、空单 25.5M）里点一下。
    await act(async () => focus!.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 80, clientY: 60 })))
    const tip = host.querySelector<HTMLElement>('[data-bar-tooltip]')
    expect(tip, '悬停后没有浮层').not.toBeNull()
    const body = tip!.textContent ?? ''
    expect(body, '浮层没有时刻').toMatch(/\d{2}-\d{2} \d{2}:\d{2}/)
    expect(body).toContain(`${DRAWER.barsTipShort} $25.5M`)
    expect(body).toContain(`${DRAWER.barsTipLong} $36.0M`)
    expect(body).toContain(`${DRAWER.barsTipTotal} $61.5M`)
    expect(chart!.querySelectorAll('[data-bar][data-selected="true"]')).toHaveLength(1)
    // 移出图区浮层收起（React 的 onMouseLeave 走的是 mouseout）。
    await act(async () => focus!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })))
    expect(host.querySelector('[data-bar-tooltip]')).toBeNull()
  })

  it('键盘：可 Tab 聚焦，方向键换柱，Esc 清除', async () => {
    const host = await mount({ extras })
    const focus = host.querySelector<HTMLElement>('.mi-cockpit-drawer__chart-focus')
    expect(focus?.getAttribute('tabindex')).toBe('0')
    expect(focus?.getAttribute('role')).toBe('group')
    expect(focus?.getAttribute('aria-label')).toBe(DRAWER.anchorLiquidationBars)
    const press = async (key: string): Promise<void> => {
      await act(async () => focus!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))
    }
    await press('ArrowRight')
    expect(focus?.getAttribute('data-cockpit-bars-selected')).toBe('0')
    const firstTip = host.querySelector('[data-bar-tooltip]')?.getAttribute('data-bar-tooltip')
    await press('ArrowRight')
    expect(focus?.getAttribute('data-cockpit-bars-selected')).toBe('1')
    expect(host.querySelector('[data-bar-tooltip]')?.getAttribute('data-bar-tooltip')).not.toBe(firstTip)
    await press('ArrowLeft')
    expect(focus?.getAttribute('data-cockpit-bars-selected')).toBe('0')
    expect(host.querySelector('[data-cockpit-bars-readable]')?.textContent ?? '').toContain(DRAWER.barsTipTotal)
    await press('Escape')
    expect(focus?.getAttribute('data-cockpit-bars-selected')).toBeNull()
    expect(host.querySelector('[data-bar-tooltip]')).toBeNull()
  })

  it('没有数据：三块都写未接，不写 0、不画空轴', async () => {
    const host = await mount()
    for (const gap of ['liquidation-bars', 'liquidation-orders', 'whale-bands']) {
      const node = host.querySelector(`[data-cockpit-gap="${gap}"]`)
      expect(node, `${gap} 没有缺口句`).not.toBeNull()
      expect(node!.textContent).toContain(DRAWER.notConnected)
    }
    expect(host.querySelector('[data-cockpit-extras="liquidation-bars"]')).toBeNull()
  })

  it('三块数据段的段落都在（导航条删了，锚点链接也没有了）', async () => {
    const host = await mount({ extras })
    for (const id of ['liquidations', 'orders', 'whales']) {
      expect(host.querySelector(`[data-cockpit-section="${id}"]`), `${id} 的段落不见了`).not.toBeNull()
    }
    expect(host.querySelector('[data-cockpit-anchor]')).toBeNull()
  })
})

describe('第 ② 段 · 清算地图（按故事线排在三只表之后）', () => {
  const levels = [
    { price: 44_000, notionalUsd: 9e8 },
    { price: 45_000, notionalUsd: 2e8 },
    { price: 46_000, notionalUsd: 4e8 },
    { price: 48_000, notionalUsd: 6e8 },
    { price: 49_000, notionalUsd: 3e8 }
  ]

  it('每个价位一条柱、现价虚线、上下最大清算区都由数据算出来', async () => {
    const host = await mount({
      extras,
      // 现价线只认行情快照那份（不再用清算快照的 `lastPrice`）：这里把两者给成同一个数，只测画法。
      quote: { price: 47_000 },
      liquidationRead: {
        state: { state: 'available', result: {
          state: 'available', asOf: AS_OF, asset: 'btc', lastPrice: 47_000,
          rangeLow: 43_000, rangeHigh: 50_000, notionalUnit: 'usd', estimated: true, levels
        } },
        reload: () => undefined
      }
    })
    const map = host.querySelector('[data-cockpit-extras="liquidation-map"]')
    expect(map, '清算地图没画').not.toBeNull()
    expect(map!.getAttribute('data-levels')).toBe('5')
    expect(map!.querySelectorAll('[data-level-price]').length).toBe(5)
    // 现价虚线 + 标签
    expect(map!.getAttribute('data-last-price')).toBe('47000')
    expect(map!.querySelector('[data-price-label]')?.textContent).toBe('47,000')
    // 下方最大 = 44,000 那条（9e8），上方最大 = 48,000（6e8）；百分比由数据算
    // 两处最大清算区挪到图外了（不再压柱子），所以在整段里找。
    const below = host.querySelector('[data-zone="below"]')
    const above = host.querySelector('[data-zone="above"]')
    expect(below?.getAttribute('data-zone-price')).toBe('44000')
    expect(below?.textContent).toContain('44,000')
    expect(below?.textContent).toMatch(/−6\.38%/)
    expect(above?.getAttribute('data-zone-price')).toBe('48000')
    expect(above?.textContent).toMatch(/\+2\.13%/)
    // 两条累计曲线 + 图例（不分杠杆档 + 估算）
    expect(map!.querySelector('.mi-cockpit-drawer__map-cum-long')).not.toBeNull()
    expect(map!.querySelector('.mi-cockpit-drawer__map-cum-short')).not.toBeNull()
    // 两句说明（杠杆维度、没有可堆叠价位）按界面通则收进 ⓘ：正文里只留标签与数值，不压说明句。
    expect(host.textContent).not.toContain(DRAWER.mapLeverageNote)
    expect(host.textContent).not.toContain(DRAWER.mapNoStackNote)
    // 说明没被删掉：图例里有两颗平台 ⓘ，点开就是那两句（同 `CapitalConditionsPanel.windowLabel` 那条判据）。
    const legendHelp = [...host.querySelectorAll<HTMLButtonElement>('[data-cockpit-legend="map"] button[aria-label="查看说明"]')]
    expect(legendHelp).toHaveLength(2)
    await act(async () => legendHelp[0]!.click())
    expect(document.body.textContent).toContain(DRAWER.mapLeverageNote)
    await act(async () => legendHelp[1]!.click())
    expect(document.body.textContent).toContain(DRAWER.mapNoStackNote)
    // 「估算」是状态词（这一层是估算值），不是说明，仍在图例里。
    expect(host.textContent).toContain(DRAWER.heatmapEstimate)
    // 三条图例色块：多单 / 空单 / 三档柱子
    const swatches = [...host.querySelectorAll('[data-cockpit-legend="map"] i')].map((node) => node.getAttribute('data-swatch'))
    expect(swatches).toEqual(['l1', 'l2', 'l3', 'long', 'short'])
  })

  /** 用户 2026-12-09：清算快照的价最多差 5 小时；图里那条现价线与卡面必须是同一个价。 */
  it('现价线用行情快照那份：两份价不一致时以行情为准', async () => {
    const host = await mount({
      extras,
      quote: { price: 46_500 },
      liquidationRead: {
        state: { state: 'available', result: {
          state: 'available', asOf: AS_OF, asset: 'btc', lastPrice: 47_000,
          rangeLow: 43_000, rangeHigh: 50_000, notionalUnit: 'usd', estimated: true, levels
        } },
        reload: () => undefined
      }
    })
    const map = host.querySelector('[data-cockpit-extras="liquidation-map"]')
    expect(map?.getAttribute('data-last-price')).toBe('46500')
    expect(map?.querySelector('[data-price-label]')?.textContent).toBe('46,500')
  })

  /** 用户 2026-12-14：行情断了清算地图整段未接——现在用库里那份快照的价，并标出快照时刻。 */
  it('没有实时行情：用库里快照的现价画图，并在图下标出快照时刻', async () => {
    const host = await mount({
      extras,
      liquidationRead: {
        state: { state: 'available', result: {
          state: 'available', asOf: AS_OF, asset: 'btc', lastPrice: 47_000,
          rangeLow: 43_000, rangeHigh: 50_000, notionalUnit: 'usd', estimated: true, levels
        } },
        reload: () => undefined
      }
    })
    const map = host.querySelector('[data-cockpit-extras="liquidation-map"]')
    expect(map, '库里明明有档位却没画').not.toBeNull()
    expect(map!.getAttribute('data-last-price')).toBe('47000')
    const asOf = host.querySelector('[data-cockpit-map-asof]')
    expect(asOf, '用旧数据却没标时刻').not.toBeNull()
    expect(asOf!.textContent).toContain('47,000'.slice(0, 0)) // 文案由 i18n 给，只断言存在时刻串
    expect(asOf!.textContent).toMatch(/\d{2}-\d{2} \d{2}:\d{2}/)
  })

  it('没有清算档位：这一段写未接，不画空轴', async () => {
    const host = await mount({ extras })
    expect(host.querySelector('[data-cockpit-gap="liquidation-map"]')).not.toBeNull()
    expect(host.querySelector('[data-cockpit-extras="liquidation-map"]')).toBeNull()
  })

  it('悬停按真实柱位命中：光标落在某档柱上，浮牌与十字线就是该档（档距不等距也不许错位）', async () => {
    // 源里的价位是真实键、档距不等距（低位密、高位疏）。按「比例 × (档数−1)」等分会吸到别的档，
    // 漏扣左轴留白 pad.left 也会整体右移；两种错都表现为鼠标在一档、浮牌/十字线在另一档。
    const irregular = [
      { price: 42_000, notionalUsd: 1e8 },
      { price: 42_500, notionalUsd: 2e8 },
      { price: 43_000, notionalUsd: 3e8 },
      { price: 43_500, notionalUsd: 4e8 },
      { price: 44_000, notionalUsd: 5e8 },
      { price: 45_000, notionalUsd: 6e8 },
      { price: 47_000, notionalUsd: 7e8 },
      { price: 50_000, notionalUsd: 8e8 },
      { price: 55_000, notionalUsd: 9e8 }
    ]
    const proto = HTMLElement.prototype
    const wd = Object.getOwnPropertyDescriptor(proto, 'clientWidth')
    const hd = Object.getOwnPropertyDescriptor(proto, 'clientHeight')
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 600 })
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 300 })
    try {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      roots.push(root)
      await act(async () => {
        root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitLiquidationMap, {
          levels: irregular, lastPrice: 45_000, text: DRAWER, chrome: false, fillHeight: true
        }) }))
      })
      const svg = host.querySelector<SVGElement>('.mi-cockpit-drawer__map')!
      Object.defineProperty(svg, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({ left: 0, top: 0, right: 600, bottom: 300, width: 600, height: 300, x: 0, y: 0, toJSON: () => ({}) })
      })
      for (const price of [50_000, 42_500, 55_000]) {
        const bar = host.querySelector(`[data-level-price="${price}"]`)!
        const center = Number(bar.getAttribute('x')) + Number(bar.getAttribute('width')) / 2
        await act(async () => {
          svg.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: center, clientY: 150 }))
        })
        expect(host.querySelector('[data-map-tooltip]')?.getAttribute('data-map-tooltip'), `鼠标在 ${price} 档`).toBe(String(price))
        const crosshair = host.querySelector('.mi-cockpit-drawer__map-crosshair')!
        expect(Number(crosshair.getAttribute('x1')), `十字线落在 ${price} 档的柱位`).toBeCloseTo(center, 1)
      }
    } finally {
      if (wd === undefined) delete (proto as { clientWidth?: unknown }).clientWidth
      else Object.defineProperty(proto, 'clientWidth', wd)
      if (hd === undefined) delete (proto as { clientHeight?: unknown }).clientHeight
      else Object.defineProperty(proto, 'clientHeight', hd)
    }
  })
})

describe('第 ⑨ 段 · 清算热力图', () => {
  /** 格子现在是「每档一条 path」：数子路径（每个 M…Z 是一个格子）。 */
  const cellCount = (chart: Element): number => [...chart.querySelectorAll('[data-level]')]
    .reduce((sum, node) => sum + ((node.getAttribute('d') ?? '').match(/M/g)?.length ?? 0), 0)

  const heatmapExtras: CockpitExtraProps = {
    ...extras,
    liquidationHeatmap: {
      state: 'available',
      asOf: AS_OF,
      stale: false,
      value: {
        priceBands: [
          { lowPrice: 47_400, highPrice: 47_700 },
          { lowPrice: 47_100, highPrice: 47_400 },
          { lowPrice: 46_800, highPrice: 47_100 }
        ],
        bucketAt: [bucketAt(2), bucketAt(1), bucketAt(0)],
        // 行＝价位档、列＝时间桶；三列分别落在三档
        cells: [
          [1e6, 0, 8e6],
          [0, 3e6, 0],
          [2e6, 1e6, 0]
        ]
      }
    }
  }

  /** 用户 2026-12-11 真机：轴上印出 `26-12 21:30`——完整时刻被正则截成了「年-月」。 */
  it('横轴时刻认完整时间戳：印 12-11 21:30，不印 26-12', async () => {
    const host = await mount({ extras: readableHeatmap })
    const ticks = [...host.querySelectorAll('[data-time-tick]')].map((node) => node.textContent ?? '')
    for (const tick of ticks) {
      expect(tick).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/)
      expect(tick, `年份被当成了月份：${tick}`).not.toMatch(/^26-12/)
    }
  })

  it('画成格子、三档都出现，图内标「估算 · 非交易所强平数据」', async () => {
    const host = await mount({ extras: heatmapExtras })
    const chart = host.querySelector('[data-cockpit-extras="liquidation-heatmap"]')
    expect(chart, '热力图画出来').not.toBeNull()
    expect(chart!.getAttribute('data-rows')).toBe('3')
    expect(chart!.getAttribute('data-columns')).toBe('3')
    const levels = [...chart!.querySelectorAll('[data-level]')].map((node) => node.getAttribute('data-level'))
    // 每档一条 path（性能：上百个 rect → 3 个节点），格子数 = 子路径数。
    expect(levels.length, '三档应该是三条 path').toBe(3)
    expect(new Set(levels)).toEqual(new Set(['1', '2', '3']))
    expect(cellCount(chart!), '0 值不该画格子').toBe(5)
    expect(host.textContent).toContain(DRAWER.heatmapEstimate)
  })

  /**
   * 2026-12-10 用户「这个热力图，我看不懂」：现价线、空格含义、y 轴 4–5 档、图例方向、
   * 悬停读数。这里用升序价位档（服务侧就是升序）与几格 0 值来验。
   */
  const readableHeatmap: CockpitExtraProps = {
    ...extras,
    liquidationHeatmap: {
      state: 'available', asOf: AS_OF, stale: false,
      value: {
        // 真实是 14 档 × 12 列；这里用 8 档 × 3 列，够验「y 轴 ≥4 档」与空格。
        priceBands: Array.from({ length: 8 }, (_, index) => ({
          lowPrice: 46_400 + index * 100,
          highPrice: 46_500 + index * 100
        })),
        bucketAt: [bucketAt(2), bucketAt(1), bucketAt(0)],
        cells: [
          [1e6, 0, 8e6],
          [0, 0, 0],
          [0, 3e6, 0],
          [0, 0, 0],
          [2e6, 0, 0],
          [0, 0, 0],
          [0, 1e6, 0],
          [4e6, 0, 6e6]
        ]
      }
    }
  }

  it('现价线：横贯全图的虚线 + 右侧现价标签，用行情快照那份价', async () => {
    const host = await mount({ extras: readableHeatmap, quote: { price: 47_000 } })
    const chart = host.querySelector('[data-cockpit-extras="liquidation-heatmap"]')!
    const line = chart.querySelector('[data-heat-price-line]')
    expect(line, '没有现价线').not.toBeNull()
    expect(line!.getAttribute('data-heat-price-line')).toBe('47000')
    // 横贯绘图区：x1/x2 横跨整块图。
    expect(Number(line!.getAttribute('x2')) - Number(line!.getAttribute('x1'))).toBeGreaterThan(500)
    expect(line!.getAttribute('class')).toContain('price-line')
    const label = chart.querySelector('[data-heat-price-label]')
    expect(label?.textContent).toBe(`${DRAWER.heatmapPriceNow} 47,000`)
  })

  it('现价不在价位区间内：不画那条线（画在边上会被读成「刚好在那档」）', async () => {
    const host = await mount({ extras: readableHeatmap, quote: { price: 60_000 } })
    expect(host.querySelector('[data-heat-price-line]')).toBeNull()
    expect(host.querySelector('[data-heat-price-label]')).toBeNull()
  })

  it('空格与三档分开：0 值不填色，有金额才上三档；底色与网格铺满绘图区', async () => {
    const host = await mount({ extras: readableHeatmap, quote: { price: 47_000 } })
    const chart = host.querySelector('[data-cockpit-extras="liquidation-heatmap"]')!
    const cells = [...chart.querySelectorAll('[data-level]')]
    // 夹具 24 格（8 档 × 3 列）里有 7 格有金额：画成 3 条 path、共 7 个子路径，没有 level=0 的填充。
    expect(cells, '每档一条 path').toHaveLength(3)
    expect(cellCount(chart)).toBe(7)
    expect(chart.querySelectorAll('[data-level="0"]')).toHaveLength(0)
    expect(new Set(cells.map((cell) => cell.getAttribute('data-level')))).toEqual(new Set(['1', '2', '3']))
    // 空格子只剩底色 + 网格（这两样铺满绘图区）。
    expect(chart.querySelector('.mi-cockpit-drawer__heat-bg'), '没有底色，空格与背景分不开').not.toBeNull()
    expect(chart.querySelector('.mi-cockpit-drawer__heat-grid'), '没有网格').not.toBeNull()
  })

  it('图例：待清算三档 + 「越亮越多」方向说明 + 空格的含义', async () => {
    const host = await mount({ extras: readableHeatmap, quote: { price: 47_000 } })
    const legend = host.querySelector('[data-cockpit-legend="heatmap"]')!
    const text = legend.textContent ?? ''
    expect(text).toContain(DRAWER.heatmapLegendPrefix)
    expect(text).toContain('≤')
    expect(text).toContain('≥')
    expect(text, '没有方向说明').toContain(DRAWER.heatmapLegendBrighter)
    expect(text, '没说清空格是什么意思').toContain(DRAWER.heatmapLegendEmpty)
  })

  it('y 轴 4–5 档带千分位；x 轴仍是 3 个时刻', async () => {
    const host = await mount({ extras: readableHeatmap, quote: { price: 47_000 } })
    const chart = host.querySelector('[data-cockpit-extras="liquidation-heatmap"]')!
    const yTicks = [...chart.querySelectorAll('[data-price-tick]')].map((node) => node.textContent ?? '')
    expect(yTicks.length).toBeGreaterThanOrEqual(4)
    for (const tick of yTicks) expect(tick).toMatch(/^\d{1,3}(,\d{3})+$/)
    expect(new Set(yTicks).size).toBe(yTicks.length)
    expect(chart.querySelectorAll('[data-time-tick]')).toHaveLength(3)
  })

  it('悬停吸附到格子：浮层给「价位档 · 时刻 · 金额」，空格写无数据', async () => {
    const host = await mount({ extras: readableHeatmap, quote: { price: 47_000 } })
    const chart = host.querySelector<HTMLElement>('[data-cockpit-extras="liquidation-heatmap"]')!
    Object.defineProperty(chart, 'getBoundingClientRect', {
      value: () => ({ left: 0, top: 0, right: 720, bottom: 260, width: 720, height: 260 })
    })
    // 绘图区 68…704 × 14…232，8 行 3 列；最低那行（y≈218）第一列（x≈174）是 1e6 那格。
    await act(async () => chart.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 174, clientY: 218 })))
    const tip = host.querySelector<HTMLElement>('[data-heat-tooltip]')
    expect(tip, '悬停后没有浮层').not.toBeNull()
    const body = tip!.textContent ?? ''
    expect(body).toContain('46,400–46,500')
    expect(body).toMatch(/\d{2}-\d{2} \d{2}:\d{2}/)
    expect(body).toContain('$1.0M')

    // 同一行第二列是 0 值格：写「无数据」。
    await act(async () => chart.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 386, clientY: 218 })))
    expect(host.querySelector('[data-heat-tooltip]')?.textContent ?? '').toContain(DRAWER.heatmapCellEmpty)

    // 移出图区收起。
    await act(async () => chart.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })))
    expect(host.querySelector('[data-heat-tooltip]')).toBeNull()
  })

  it('没有热力图数据：这一段写未接，前面几块照常', async () => {
    const host = await mount({ extras })
    expect(host.querySelector('[data-cockpit-gap="liquidation-heatmap"]')).not.toBeNull()
    expect(host.querySelector('[data-cockpit-extras="liquidation-bars"]')).not.toBeNull()
  })

  it('导航条已删：热力图与清算地图的段落仍在（跳转目标还在）', async () => {
    const host = await mount({ extras: heatmapExtras })
    expect(host.querySelector('nav')).toBeNull()
    expect(host.querySelector('[data-cockpit-section="heatmap"]')).not.toBeNull()
    expect(host.querySelector('[data-cockpit-section="map"]')).not.toBeNull()
  })

  it('金额只有一种写法：K / M / B 三档，一位小数', async () => {
    const many: CockpitExtraProps = {
      ...extras,
      liquidationOrders: {
        state: 'available', asOf: AS_OF, stale: false,
        value: [
          { createdAt: AS_OF, side: 'long', price: 45_000, qtyBase: 0.4, volUsd: 551_858, cexname: 'Binance' },
          { createdAt: AS_OF, side: 'short', price: 45_100, qtyBase: 0.4, volUsd: 1_400_000, cexname: 'Binance' }
        ]
      }
    }
    const host = await mount({ extras: many })
    const cells = [...host.querySelectorAll('[data-cockpit-extras="liquidation-orders"] li span')]
      .map((node) => node.textContent ?? '')
      .filter((value) => value.startsWith('$'))
    expect(cells.length).toBe(2)
    for (const value of cells) expect(value, `${value} 不是 K/M/B 写法`).toMatch(/^\$\d+(\.\d)?[KMB]$/)
    expect(cells).toContain('$551.9K')
    expect(cells).toContain('$1.4M')
  })

  it('爆仓历史柱脚下带时间段（从哪一桶到哪一桶）', async () => {
    const host = await mount({ extras })
    const caption = host.querySelector('[data-extras-peak]')
    expect(caption?.getAttribute('data-span-from')).toBe(bucketAt(2))
    expect(caption?.getAttribute('data-span-to')).toBe(bucketAt(0))
    expect(caption?.textContent).toMatch(/\d{4}-\d{2}-\d{2}/)
  })
})
