// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import type { DashboardPositioningViewState } from '@capabilities/derivatives/ui'
import type { LiquidationMapReferenceResult } from '@capabilities/derivatives/ui'
import { CockpitDrawerSections } from '@capabilities/derivatives/ui'
import { cockpitCardInputs, cockpitCardView } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from './cockpitTestUi'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'

/**
 * 抽屉第 ① 段：三只表放大（2026-12-09）。
 *
 * 判据是「**与卡面同源**」，不是「画出来了」：抽屉里显示的三个数，必须等于用同一份输入走
 * `cockpitCardInputs` + `cockpitCardView` 算出来的那三个数。把抽屉里那段改成自己算（换一个窗口、
 * 少一个数据源），这条立刻红——这正是「两处各算一套」会长出来的形状。
 */
const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const POSITIONING_TEXT = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning

const at = (minutesAgo: number) => new Date(Date.UTC(2026, 11, 9, 2, 0) - minutesAgo * 60_000).toISOString()

/** 97 个点：末点比 24 小时前 +3.00%，与卡面用例同一套判据。 */
const series = Array.from({ length: 97 }, (_, index) => ({
  observedAt: at((96 - index) * 15),
  notionalUsd: index === 0 ? 3e9 : 3.09e9
}))

const positioning: DashboardPositioningViewState = {
  state: 'available',
  window: '24h',
  btc: series,
  eth: series,
  hints: [],
  hiddenHits: 0,
  signal: { state: 'hidden' },
  onReload: () => undefined
}

const liquidation: Extract<LiquidationMapReferenceResult, { state: 'available' }> = {
  state: 'available',
  asOf: '2026-12-09T02:00:00.000Z',
  asset: 'btc',
  lastPrice: 44_500,
  rangeLow: 43_000,
  rangeHigh: 46_000,
  notionalUnit: 'usd',
  estimated: true,
  levels: [{ price: 44_100, notionalUsd: 9e7 }, { price: 45_200, notionalUsd: 4e7 }]
}

const roots: ReturnType<typeof createRoot>[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
})

async function mount(props: Readonly<{
  positioning?: DashboardPositioningViewState
  liquidation?: Readonly<{
    state: { state: 'available'; result: Extract<LiquidationMapReferenceResult, { state: 'available' }> }
    reload: () => void
    enabled: boolean
    setEnabled: (on: boolean) => void
  }>
}> = {}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
      text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
      positioningText: POSITIONING_TEXT,
      ...(props.positioning === undefined ? {} : { positioning: props.positioning }),
      ...(props.liquidation === undefined ? {} : { liquidation: props.liquidation }),
      // 读数列那一份与开关那一份在真机里是两件事：这里把同一份同时喂给两处，
      // 测的是「三只表读的是卡面那份 view」，不是开关语义。
      ...(props.liquidation === undefined ? {} : { liquidationRead: props.liquidation }),
      // 现价：真机由宿主传行情快照那份；夹具里取清算夹具的 lastPrice，数字与原来一致。
      ...(props.liquidation === undefined ? {} : { quote: { price: props.liquidation.state.result.lastPrice } })
    }) }))
  })
  return host
}

const dialValues = (host: HTMLElement): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const node of host.querySelectorAll<HTMLElement>('[data-cockpit-slot="dials"] [data-dial-value]')) {
    out[node.getAttribute('data-dial-value')!] = node.textContent ?? ''
  }
  return out
}

/** 自己或任何一层祖先被写成 `display:none` 就是看不见——只查节点自己会漏掉「把整组藏了」。 */
function visibleInTree(node: Element | null | undefined): boolean {
  let current: Element | null = node ?? null
  while (current !== null) {
    const style = (current as unknown as { style?: { display?: string } }).style
    if (style?.display === 'none' || current.getAttribute('display') === 'none') return false
    current = current.parentElement
  }
  return true
}

describe('抽屉第 ① 段 · 三只表放大', () => {
  it('三只表都在，读数与卡面同一份 view（同一份输入算出来的那三个数）', async () => {
    const host = await mount({
      positioning,
      liquidation: { state: { state: 'available', result: liquidation }, reload: () => undefined, enabled: false, setEnabled: () => undefined }
    })
    const shown = dialValues(host)
    expect(Object.keys(shown).sort()).toEqual([DRAWER.dialFlow, DRAWER.dialRemaining, DRAWER.dialRisk].sort())

    // 同源判据：抽屉显示的值 === 用同一份输入走卡面那条派生链算出来的值。
    const view = cockpitCardView(cockpitCardInputs({
      asset: 'btc', positioning,
      liquidation: { state: { state: 'available', result: liquidation } },
      quote: { price: liquidation.lastPrice }
    }))
    expect(shown[DRAWER.dialFlow]).toBe(`+${view.left.change24hPct!.toFixed(2)}%`)
    expect(shown[DRAWER.dialRemaining]).toBe(`$${(view.right.notionalUsd! / 1e9).toFixed(2)}B`)
    expect(shown[DRAWER.dialRisk]).not.toBe(DRAWER.notConnected)
  })

  /**
   * 量程自适应（用户 2026-12-10：「多头绝对安全、空头绝对危险？」）。
   * 旧版量程写死 ±2%，−2.49% 超出后被钳在端点；现在量程按当天两侧距离向上取整，针落在弧内。
   */
  it('量程按数据自适应，写在表下；针不因超出旧量程被钳在端点', async () => {
    const host = await mount({
      positioning,
      liquidation: {
        state: { state: 'available', result: {
          state: 'available', asOf: '2026-12-09T08:00:00.000Z', asset: 'btc', lastPrice: 45_000,
          rangeLow: 41_000, rangeHigh: 52_000, notionalUnit: 'usd', estimated: true,
          // 下方带上沿 44,050（−2.11%）、上方墙 45,900（+2.00%）→ 量程取 3%。
          levels: [{ price: 43_900, notionalUsd: 9e8 }, { price: 46_050, notionalUsd: 4e8 }]
        } },
        reload: () => undefined, enabled: false, setEnabled: () => undefined
      }
    })
    const dial = host.querySelector('[data-cockpit-slot="dials"] [data-cockpit-dial="risk"]')!
    const range = dial.querySelector('[data-dial-range]')
    expect(range, '表下没有写量程').not.toBeNull()
    expect(Number(range!.getAttribute('data-dial-range'))).toBeGreaterThanOrEqual(2.5)
    expect(range!.textContent).toBe(DRAWER.dialRange.replace('{value}', range!.getAttribute('data-dial-range')!))
    // 两针都不在端点（端点＝±135°）。
    for (const id of ['c_rot1', 'c_rot2']) {
      const angle = Number(dial.querySelector(`#${id}`)?.getAttribute('transform')?.match(/rotate\((-?[\d.]+)\)/)?.[1])
      expect(Math.abs(angle), `${id} 被钳在端点`).toBeLessThan(135)
    }
  })

  it('ETH 没有清算位：中间那只表写「未接」，表体完整、只藏针', async () => {
    const host = await mount({ positioning })
    const shown = dialValues(host)
    expect(shown[DRAWER.dialRisk]).toBe(DRAWER.notConnected)
    const dials = host.querySelectorAll('[data-cockpit-slot="dials"] .mi-cockpit-drawer__dial')
    expect(dials).toHaveLength(3)
    // 未接＝**一张完整的表 + 读数是「未接」**：表体（环、刻度、色带、轴盖）在，只有针藏起来。
    // 空框会被读成「这张表还没做」；停在 0 的针会被读成一个读数。
    for (const dial of dials) {
      const body = dial.querySelector('[data-dial-body]')
      expect(body, '表体被整块藏起来了').not.toBeNull()
      expect(body!.querySelector('svg'), '表体没有画出来').not.toBeNull()
      expect(body!.querySelectorAll('image').length, '表体的位图一块都没有').toBeGreaterThan(0)
    }
    expect(dials[1]!.querySelector('#c_needleG')?.getAttribute('style'), '中表没数据时还在探针').toContain('none')
    expect(dials[1]!.querySelector('#c_needleG2')?.getAttribute('style'), '中表没数据时还在探针').toContain('none')
  })

  /**
   * 真机 2026-12-09：卡面中表有 −2.24% / +2.38%，抽屉里同一只表却一直「未接」。
   * 根因是抽屉拿的是「清算层开关」那一份（默认关），而读数该用卡面那份常开的 `cardLiquidation`。
   */
  it('抽屉的中表用读数那份清算：开关关着也要出数', async () => {
    // 中表要上下两侧都有档位才出数（2026-12-10：半截数不显示），所以在价上方补一档。
    const dense = [
      ...Array.from({ length: 60 }, (_, index) => ({ price: 41_454 + index * 58, notionalUsd: 1e6 * (1 + (index % 7)) })),
      { price: 45_400, notionalUsd: 5e7 }
    ]
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
        positioningText: POSITIONING_TEXT, positioning,
        // 读数列那一份：available；页面开关那一份：默认关（idle）。
        liquidationRead: {
          state: {
            state: 'available',
            result: {
              state: 'available', asOf: '2026-12-09T08:00:00.000Z', asset: 'btc',
              lastPrice: 45_000, rangeLow: 41_000, rangeHigh: 52_000,
              notionalUnit: 'usd', estimated: true, levels: dense
            }
          },
          reload: () => undefined
        },
        liquidation: { state: { state: 'idle' }, reload: () => undefined, enabled: false, setEnabled: () => undefined },
        quote: { price: 45_000 }
      }) }))
    })
    const shown = dialValues(host)
    expect(shown[DRAWER.dialRisk], '抽屉中表还是未接').not.toBe(DRAWER.notConnected)
    expect(shown[DRAWER.dialRisk]).toMatch(/[−+]\d/)
  })

  /**
   * 中表读数收成一行（用户 2026-12-09）：`−0.71% / +1.39%`，与左右两只表的单行读数同一结构，
   * 三个标签与三个读数因此同基线（同一套 grid，两行 vs 两行）。
   */
  it('三只表的标签与读数各占一行：结构一致、中表读数不拆两行', async () => {
    // 中表要上下两侧都有档位才给读数（2026-12-10：半截数不显示），用那份两档的夹具。
    const host = await mount({
      positioning,
      liquidation: { state: { state: 'available', result: liquidation }, reload: () => undefined, enabled: false, setEnabled: () => undefined }
    })
    const dials = host.querySelectorAll('[data-cockpit-slot="dials"] .mi-cockpit-drawer__dial')
    expect(dials).toHaveLength(3)
    for (const dial of dials) {
      // 每只表都是「表体 + 一行标签 + 一行读数」；中表多一行量程（2026-12-10 自适应量程）。
      const caption = dial.querySelector('.mi-cockpit-drawer__dial-caption')!
      expect(caption.children.length).toBeGreaterThanOrEqual(2)
      const value = caption.querySelector('.mi-cockpit-drawer__dial-value')!
      expect(value.children, '读数被拆成了多个节点').toHaveLength(0)
    }
    // 中表读数在**一个** value 节点里（两行会被拆成两个节点/两个 span），与左右两表同一结构。
    const riskValue = dials[1]!.querySelector('.mi-cockpit-drawer__dial-value')!
    expect(riskValue.children).toHaveLength(0)
    expect(riskValue.textContent ?? '').toMatch(/%/)
  })

  it('未接时表体照旧完整：色带、内圈青弧、刻度都在，表下不再挂占位框', async () => {
    const host = await mount({ positioning })
    const dials = host.querySelectorAll<HTMLElement>('[data-cockpit-slot="dials"] .mi-cockpit-drawer__dial')
    const body = dials[1]!.querySelector<HTMLElement>('[data-dial-body="risk"]')!
    // 中表那条宽色带（红区）是表盘的一部分：未接只藏针，不许连色带一起藏（2026-12-09 真机）。
    const band = [...body.querySelectorAll<SVGPathElement>('#c_ticks path')]
      .find((path) => path.getAttribute('stroke-width') === '26')
    expect(band, '中表那条宽色带不见了').toBeDefined()
    expect(band!.getAttribute('stroke')).toBe('#ff4d5e')
    expect(visibleInTree(band), '未接时把色带（或它所在的那一组）藏了').toBe(true)
    for (const id of ['c_cyanarc', 'c_cyanarc2', 'c_outerRing', 'c_ringG']) {
      const node = body.querySelector<SVGElement>(`#${id}`)
      expect(node, `中表的 ${id} 不见了`).not.toBeNull()
      expect(visibleInTree(node), `未接时把 ${id}（或它的祖先）藏了`).toBe(true)
    }
    // 骨架期那圈占位框（表下的横向刻度条）已经删掉：读数下面只留数值。
    for (const dial of dials) expect(dial.querySelector('.mi-cockpit-drawer__dial-strip')).toBeNull()
  })

  it('一段数据都没有：三只表都写「未接」，表体都在，一根针都不画', async () => {
    const host = await mount()
    const shown = dialValues(host)
    expect(Object.values(shown).every(value => value === DRAWER.notConnected)).toBe(true)
    expect(host.querySelectorAll('[data-cockpit-slot="dials"] [data-dial-body]')).toHaveLength(3)
    for (const id of ['f_needleG', 'c_needleG', 'c_needleG2', 'o_needleG']) {
      expect(host.querySelector(`#${id}`)?.getAttribute('style'), `${id} 没数据时还在`).toContain('none')
    }
  })

  it('有读数：针按同一份 view 的角度写进表体（读哪张表、指多少度都由 view 决定）', async () => {
    const host = await mount({
      positioning,
      liquidation: { state: { state: 'available', result: liquidation }, reload: () => undefined, enabled: false, setEnabled: () => undefined }
    })
    const view = cockpitCardView(cockpitCardInputs({
      asset: 'btc', positioning,
      liquidation: { state: { state: 'available', result: liquidation } },
      quote: { price: liquidation.lastPrice }
    }))
    const dials = host.querySelectorAll('[data-cockpit-slot="dials"] .mi-cockpit-drawer__dial')
    const flow = dials[0]!.querySelector('#f_rot')?.getAttribute('transform') ?? ''
    expect(flow).toContain(`rotate(${view.left.angleDeg!.toFixed(2)})`)
    const down = dials[1]!.querySelector('#c_rot1')?.getAttribute('transform') ?? ''
    expect(down).toContain(`rotate(${view.center.downAngle!.toFixed(2)})`)
    expect(dials[1]!.querySelector('#c_needleG')?.getAttribute('style') ?? '').not.toContain('none')
  })
})
