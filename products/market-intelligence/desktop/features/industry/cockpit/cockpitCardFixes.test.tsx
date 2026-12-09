// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import type { DashboardPositioningViewState } from '../../../pages/intelligence/dashboardOpenInterestModel'
import type { DashboardFundingRateHistoryState } from '../../../pages/intelligence/dashboardFundingRateHistoryModel'
import type { DashboardLiquidationState } from '../../../pages/intelligence/useDashboardLiquidationOverlay'
import { CockpitCardSlot } from './CockpitCardSlot'
import type { LongShortRatioResult } from '../../../../contracts/longShortRatio'
import { ratioDomainOf, ratioPlot, type RatioBox } from '../positioning/positioningRatioModel'

/**
 * 2026-12-09 卡面三条坏点的守卫：**走真实挂载路径**（宿主 → `CockpitCardSlot` → 美术层），
 * 夹具只喂数据、不塞 labels——守卫自己塞标签就是假绿（第三次「文字全丢」的教训）。
 *
 * 三条判据：
 * 1. 「未接」每块只出现一次，位置在指针正下方（中表在读数窗内一行），副行藏起来；
 * 2. 卡头 OBS 行三段独立拼接：时刻 · 币种+现价 · 24h；
 * 3. 多空比图的 y 轴与页面那张图**同一个域**，参考线落在同一条 1.0/3.09/5.51 上。
 */
const CARD = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpit

const at = (hoursAgo: number): string => new Date(Date.UTC(2026, 11, 9, 8, 0) - hoursAgo * 3_600_000).toISOString()

const notional = Array.from({ length: 97 }, (_, index) => ({
  observedAt: new Date(Date.parse('2026-12-08T00:00:00.000Z') + index * 3_600_000).toISOString(),
  notionalUsd: index === 0 ? 5.28e9 : 5.34e9
}))

const positioning: DashboardPositioningViewState = {
  state: 'available',
  window: '7d',
  btc: notional,
  eth: notional,
  pointAt: '2026-12-09T08:00:00.000Z',
  hints: [],
  hiddenHits: 0,
  signal: { state: 'hidden' },
  onReload: () => undefined
}

const funding: DashboardFundingRateHistoryState = {
  state: 'available',
  btc: [{ observedAt: '2026-12-09T00:00:00.000Z', ratePercent: 0.000082, paymentDirection: 'long-pays-short' as never }],
  eth: [{ observedAt: '2026-12-09T00:00:00.000Z', ratePercent: 0.000042, paymentDirection: 'long-pays-short' as never }]
}

const liquidation: { state: DashboardLiquidationState; reload: () => void } = {
  state: {
    state: 'available',
    result: {
      state: 'available', asOf: '2026-12-09T08:00:00.000Z', asset: 'btc',
      lastPrice: 45_900, rangeLow: 41_000, rangeHigh: 53_000, notionalUnit: 'usd', estimated: true,
      levels: [{ price: 45_500, notionalUsd: 8e8 }, { price: 47_900, notionalUsd: 6e8 }]
    }
  } as DashboardLiquidationState,
  reload: () => undefined
}

/** 7 天、每小时一点的三条比：范围 1.6–5.4，真实数据那个量级。 */
function ratioResult(): Extract<LongShortRatioResult, { state: 'available' }> {
  const points = (base: number, swing: number) => Array.from({ length: 168 }, (_, index) => ({
    observedAt: at(168 - index),
    ratio: base + swing * (0.5 + 0.5 * Math.sin(index / 9))
  }))
  return {
    state: 'available', asOf: '2026-12-09T08:00:00.000Z', asset: 'btc',
    barMs: 3_600_000, windowMs: 604_800_000,
    points: {
      topPositions: points(1.6, 0.5),
      topAccounts: points(1.9, 3.5),
      allAccounts: points(1.7, 2.8)
    }
  }
}

const roots: ReturnType<typeof createRoot>[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
})

async function mount(props: Readonly<{
  positioning?: DashboardPositioningViewState
  funding?: DashboardFundingRateHistoryState
  liquidation?: { state: DashboardLiquidationState; reload: () => void }
  ratio?: Extract<LongShortRatioResult, { state: 'available' }>
  onOpen?: () => void
}> = {}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  function Host(): React.JSX.Element {
    const [asset, setAsset] = useState<'btc' | 'eth'>('btc')
    return createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(CockpitCardSlot, {
        text: CARD, asset, onAssetChange: setAsset, now: () => new Date('2026-12-09T08:00:00.000Z'),
        ...(props.positioning === undefined ? {} : { positioning: props.positioning }),
        ...(props.funding === undefined ? {} : { funding: props.funding }),
        ...(props.liquidation === undefined ? {} : { liquidation: props.liquidation }),
        ...(props.ratio === undefined ? {} : { ratio: { state: { state: 'available', result: props.ratio }, reload: () => undefined } }),
        ...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })
      })
    })
  }
  await act(async () => { root.render(createElement(Host)) })
  return host
}

const shown = (host: HTMLElement, id: string): string => (host.querySelector(`#${id}`)?.textContent ?? '').trim()
const hidden = (host: HTMLElement, id: string): boolean =>
  (host.querySelector<SVGTextElement>(`#${id}`)?.style.display ?? '') === 'none'

/**
 * 这一个节点在屏幕上还看得见吗：自己或**任何一层祖先**被写成 `display:none` / `display="none"`，
 * 读者看到的就是没有。只查节点自己的 style 会漏掉「把整组藏了」那一种——色带就常被这么藏。
 */
function visible(node: Element | null | undefined): boolean {
  let current: Element | null = node ?? null
  while (current !== null) {
    const style = (current as unknown as { style?: { display?: string } }).style
    if (style?.display === 'none' || current.getAttribute('display') === 'none') return false
    current = current.parentElement
  }
  return true
}

describe('未接：每块只出现一次，副行藏起来（不再压盘心、不再重复）', () => {
  it('三块读数各一个「未接」，lv2 / rv2 / mv2 都不显示', async () => {
    const host = await mount({
      positioning: { ...positioning, btc: [], eth: [] },
      funding: { state: 'unavailable', failureCode: 'x' } as never,
      ratio: undefined
    })
    expect(shown(host, 'lv1')).toBe(CARD.notConnected)
    expect(hidden(host, 'lv2'), '左表重复了第二个「未接」').toBe(true)
    expect(shown(host, 'rv1')).toBe(CARD.notConnected)
    expect(hidden(host, 'rv2'), '右表重复了第二个「未接」').toBe(true)
    expect(shown(host, 'mv1')).toBe(CARD.notConnected)
    expect(hidden(host, 'mv2'), '中表读数窗重复了两行').toBe(true)
    // 指针读到「未接」时是藏起来的，不是停在 0 度。
    expect(host.querySelector<SVGGElement>('#c_needleG')?.style.display).toBe('none')
  })

  /**
   * 色带是表盘的一部分，未接**只藏针与第二行读数**（2026-12-09 真机报「中表只剩环和刻度」）。
   * 这条守卫盯住「谁把色带一起藏了」：把那段宽弧或两条青弧写成 `display:none`，这里立刻红。
   */
  /**
   * 持仓读数必须是「存量 + 24h 变化」两段（用户 2026-12-09：只有一个数判不出增减）。
   * 缺变化时该位写「未接」，不许退化成只有存量、也不许写 0。
   */
  it('持仓读数是 $x.xxB + 24h ±x.xx%；缺变化时写未接，不写 0', async () => {
    const withChange = await mount({ positioning })
    expect(shown(withChange, 'rv1')).toMatch(/^\$[\d.]+B$/)
    expect(shown(withChange, 'rv2')).toMatch(/^24h [+−][\d.]+%$/)
    // 只有存量、没有变化：副行写「未接」，不是空、不是 0。
    // 序列短于一天（不足 96 格回看）且源侧没给变化 → 读不出 24h 变化，只能写「未接」。
    const noChange = await mount({
      positioning: { ...positioning, changeBtc: undefined, btc: positioning.btc.slice(-10) } as never
    })
    expect(shown(noChange, 'rv2')).toBe(CARD.notConnected)
    expect(shown(noChange, 'rv2')).not.toMatch(/0\.00%/)
  })

  it('未接不藏色带：中表那条宽红弧、两条青弧、刻度都还在', async () => {
    const host = await mount({
      positioning: { ...positioning, btc: [], eth: [] },
      funding: { state: 'unavailable', failureCode: 'x' } as never
    })
    const band = [...host.querySelectorAll<SVGPathElement>('#c_ticks path')]
      .find((path) => path.getAttribute('stroke-width') === '26')
    expect(band, '中表那条宽色带不见了').toBeDefined()
    expect(band!.getAttribute('stroke')).toBe('#ff4d5e')
    expect(visible(band), '未接时把色带（或它所在的那一组）藏了').toBe(true)
    for (const id of ['c_cyanarc', 'c_cyanarc2', 'c_outerRing', 'c_ringG']) {
      const node = host.querySelector<SVGElement>(`#${id}`)
      expect(node, `中表的 ${id} 不见了`).not.toBeNull()
      expect(visible(node), `未接时把 ${id}（或它的祖先）藏了`).toBe(true)
    }
  })

  it('有数据时副行回来（藏是缺数据时的形态，不是永久删掉）', async () => {
    const host = await mount({ positioning, funding, liquidation })
    expect(hidden(host, 'mv2')).toBe(false)
    expect(hidden(host, 'lv2')).toBe(false)
    expect(hidden(host, 'rv2')).toBe(false)
    expect(shown(host, 'mv2')).toMatch(/^\+/)
    // 右表副行＝**持仓的 24h 变化**（ΔOI，带正负号）：只有存量数读不出「在加还是在减」。
    expect(shown(host, 'rv2')).toMatch(/^24h [+−][\d.]+%$/)
  })
})

describe('中表能出数：密档清算地图', () => {
  /**
   * 真机 2026-12-09：库里 183 档、档距 ~58，中表却写「未接」、价位尺只剩现价旗。
   * 根因在「并带」那一步（见 contracts/cockpitRisk.test.ts）。这里守住卡面这一侧：
   * 同一份密档数据进来，中表两读数与三面旗都要有。
   */
  it('183 档密档：中表两读数写出来，价位尺三面旗', async () => {
    const dense = Array.from({ length: 183 }, (_, index) => ({
      price: 41_454 + index * 58,
      notionalUsd: 1e6 * (1 + (index % 7))
    }))
    const host = await mount({
      positioning,
      liquidation: {
        state: {
          state: 'available',
          result: {
            state: 'available', asOf: '2026-12-09T08:00:00.000Z', asset: 'btc',
            lastPrice: 47_480, rangeLow: 41_396, rangeHigh: 52_829,
            notionalUnit: 'usd', estimated: true, levels: dense
          }
        } as DashboardLiquidationState,
        reload: () => undefined
      }
    })
    expect(shown(host, 'mv1'), '中表上方读数还是未接').toMatch(/^−\d/)
    expect(shown(host, 'mv2')).toMatch(/^\+\d/)
    expect(hidden(host, 'mv2')).toBe(false)
    // 价位尺：现价 + 清算带近侧边 + 头顶那道墙，三面旗都在。
    const flags = [...host.querySelectorAll('#bandB circle')].length
    expect(flags, '价位尺只剩现价旗').toBeGreaterThanOrEqual(3)
  })
})

describe('一段数据坏了不拖死整卡', () => {
  /**
   * 真机 2026-12-09：整卡停回冻结样例值，多空比与价位尺一起没了——一次写值被掀翻就是这个形状。
   * 判据：让「画三条线」那一步拿到坏数据，文字与价位尺**照常写**，坏掉的只有那一步，
   * 而且步骤名留在 `data-cockpit-apply-failed` 上（排障用，不上屏）。
   */
  it('多空比那一步抛错：读数与价位尺照常写，只记下坏掉的那一步', async () => {
    const { renderCockpitCard } = await import('./cockpitCardApply')
    const { cockpitRenderFromView, cockpitCardView } = await import('./cockpitCardData')
    const artwork = (await import('./assets/perp-cockpit-v13-artwork.svg?raw')).default
    const root = document.createElement('div')
    root.innerHTML = artwork
    document.body.append(root)

    const view = cockpitCardView({
      asset: 'btc',
      notionalSeries: notional,
      fundingSeries: [{ observedAt: '2026-12-09T00:00:00.000Z', ratePercent: 0.000011, paymentDirection: 'long-pays-short' as never }],
      liquidation: { state: 'available', asOf: '2026-12-09T08:00:00.000Z', asset: 'btc', lastPrice: 45_900,
        rangeLow: 41_000, rangeHigh: 53_000, notionalUnit: 'usd', estimated: true, levels: [{ price: 45_500, notionalUsd: 8e8 }, { price: 47_900, notionalUsd: 6e8 }] } as never
    } as never)
    const broken = { ...cockpitRenderFromView(view, CARD, (instant: string) => instant),
      series: { topPositions: [], topAccounts: null, allAccounts: [], v0: 1, v1: 5, grid: [] } } as never

    const failed = renderCockpitCard(root, broken)
    expect(failed).toContain('ratios')
    // 文字没被那一步带走：费率与读数都写进去了（不是美术层的样例值）。
    expect(root.querySelector('#fundVal')?.textContent).toBe('+0.0011%')
    expect(root.querySelector('#rv1')?.textContent ?? '', '右表读数没写进去').toMatch(/^\$/)
    // 价位尺也照常画（现价那面旗在）。
    expect(root.querySelector('#bandB')?.children.length ?? 0).toBeGreaterThan(0)
  })
})

describe('卡头 OBS 行：时刻 · 币种+现价 · 24h 三段独立拼接', () => {
  it('三段齐：OBS 时刻 · BTCUSDT 现价 · 24h 涨跌', async () => {
    const host = await mount({ positioning, funding, liquidation })
    const obs = shown(host, 'obsLine')
    expect(obs).toContain('OBS ')
    expect(obs).toContain('BTCUSDT 45,900')
    expect(obs).toContain('24h +1.1%')
    expect(obs.split(' · ')).toHaveLength(3)
  })

  it('缺现价（清算层没读）就只省现价那段，不整行退化', async () => {
    const host = await mount({ positioning, funding })
    const obs = shown(host, 'obsLine')
    expect(obs).toContain('OBS ')
    expect(obs).toContain('24h +1.1%')
    expect(obs).not.toContain('BTCUSDT')
    expect(obs.split(' · ')).toHaveLength(2)
  })

  it('一段都没有才写一次「未接」', async () => {
    const empty: DashboardPositioningViewState = {
      state: 'available', window: '7d', btc: [], eth: [], hints: [], hiddenHits: 0,
      signal: { state: 'hidden' }, onReload: () => undefined
    }
    const host = await mount({ positioning: empty })
    expect(shown(host, 'obsLine')).toBe(CARD.notConnected)
  })
})

describe('多空比图：y 轴与页面那张图同一个域（参考线落在同一条 1.0/3.09/5.51）', () => {
  it('参考线值 === 页面 ratioPlot 的 y 标签；曲线铺满绘图区而不是掉在底部', async () => {
    const result = ratioResult()
    const host = await mount({ positioning, funding, liquidation, ratio: result })
    const values = [
      ...result.points.topPositions.map((point) => point.ratio),
      ...result.points.topAccounts.map((point) => point.ratio),
      ...result.points.allAccounts.map((point) => point.ratio)
    ]
    const domain = ratioDomainOf(values)
    // 页面那张图：box 高度 200、上下 padding 14/18 → 绘图区正好 168，与卡面同一把尺。
    const box: RatioBox = { width: 216, height: 200, padding: { top: 14, right: 12, bottom: 18, left: 40 } }
    const pageLabels = ratioPlot(result, box).yLabels.map((label) => label.kind === 'balance' ? 1 : Number(label.label))

    const lines = [...host.querySelectorAll('#lsChart line')]
    expect(lines.length, '参考线数量与页面不一致').toBe(pageLabels.length)
    const expectedY = pageLabels.map((value) =>
      290 - ((value - domain.minimum) / (domain.maximum - domain.minimum)) * (290 - 122))
    const actualY = lines.map((line) => Number(line.getAttribute('y1')))
    for (const y of expectedY) expect(actualY.some((actual) => Math.abs(actual - y) < 0.2)).toBe(true)

    // 曲线顶部要进绘图区上半部（旧实现固定 1–5.6，真实数据全挤在底部 122–290 的下三分之一）。
    const ys = [...host.querySelectorAll('#lsChart path')]
      .flatMap((path) => (path.getAttribute('d') ?? '').split(/[ML]/).filter(Boolean).map((pair) => Number(pair.trim().split(' ')[1])))
    expect(Math.min(...ys), '曲线仍挤在底部').toBeLessThan(200)
  })
})

describe('抽屉入口：看得见能点（悬浮/聚焦），点它打开', () => {
  /**
   * 用户 2026-12-09：不要整块大按钮，改成标题边上的一颗小 icon。
   * 这条同时守两条：新入口是 icon 按钮（有可访问名、sm 档），旧的大按钮类彻底消失。
   */
  it('入口是标题旁的一颗 icon 按钮；整块大按钮已删', async () => {
    const host = await mount({ onOpen: () => undefined })
    const entry = host.querySelector<HTMLButtonElement>('.mi-cockpit-card__open button')
    expect(entry, '卡头没有那颗 icon 按钮').not.toBeNull()
    expect(entry!.getAttribute('aria-label')).toBe(CARD.openAria)
    expect(entry!.getAttribute('type')).toBe('button')
    // 反向断言：整块大按钮不许回来。
    expect(host.querySelector('.mi-cockpit-card__entry'), '整块大按钮又回来了').toBeNull()
    const css = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/features/industry/cockpit/cockpitCard.css'), 'utf8')
    expect(css).not.toContain('.mi-cockpit-card__entry')
  })

  /**
   * 卡头是 DOM（用户 2026-12-09）：徽记 22 + 卡名 13/1.4/650 + 右角动作 `margin-left:auto`；
   * 美术层里那三样藏掉；旧整块按钮的样式一条不许留。
   */
  it('卡头契约：DOM 卡头、卡名 13/650、右角动作推右、美术层三处隐藏', () => {
    const css = readFileSync(resolve(__dirname, 'cockpitCard.css'), 'utf8')
    const name = css.slice(css.indexOf('.mi-cockpit-card__name {'), css.indexOf('}', css.indexOf('.mi-cockpit-card__name {')))
    expect(name).toContain('font-size: var(--font-card-title);')
    expect(name).toContain('font-weight: 650;')
    expect(name).toContain('line-height: var(--line-card-title);')
    // 右槽（药丸 + ↗）整组推到卡右缘。
    const right = css.slice(css.indexOf('.mi-cockpit-card__right {'), css.indexOf('}', css.indexOf('.mi-cockpit-card__right {')))
    expect(right, '右槽没有推到右缘').toContain('margin-left: auto;')
    // 美术层里那三样必须被藏（只藏这三处）。
    expect(css).toContain(".mi-cockpit-card__artwork [id='lblTitle']")
    expect(css).toContain(".mi-cockpit-card__artwork [id='obsLine']")
    expect(css).toContain(".mi-cockpit-card__artwork circle[cx='30'][cy='28']")
    // 旧整块按钮的样式与 content 一条不留。
    expect(css).not.toContain('.mi-cockpit-card__entry')
    expect(css).not.toContain("content: '›'")
  })
})
