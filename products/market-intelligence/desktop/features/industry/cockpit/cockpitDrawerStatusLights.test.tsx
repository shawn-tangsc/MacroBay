// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import type { DashboardPositioningViewState } from '@capabilities/derivatives/ui'
import type { DashboardFundingRateHistoryState } from '@capabilities/derivatives/ui'
import { cockpitExtrasUnavailable } from '../../../shared/ipc/intelligenceCockpitExtrasClient'
import { CockpitDrawer } from '@capabilities/derivatives/ui'
import { CockpitDrawerSections, type CockpitDrawerSectionsProps } from '@capabilities/derivatives/ui'
import type { CockpitExtraProps } from '@capabilities/derivatives/ui'
import { cockpitCombineTones, cockpitDrawerLight, cockpitDrawerLightText, cockpitDrawerSections, cockpitDrawerTones, cockpitToneOf, cockpitWorstTone } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from './cockpitTestUi'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'

/**
 * 抽屉里的状态灯（用户 2026-12-10）：
 * - 每个段标题后面一颗，表示**这一段自己的数据联通情况**；
 * - 页头标题后面一颗，表示**整个抽屉**的综合情况（取九段最差）。
 *
 * 判据只在数据 state 上算（`cockpitSectionTone`），渲染层不猜；颜色只是第二信号，
 * 读屏靠共享件的 `aria-label` 状态词。
 */
const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const POSITIONING = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning
const CARD = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpit
const AS_OF = '2026-12-09T05:00:00.000Z'

const series = Array.from({ length: 5 }, (_, index) => ({
  observedAt: new Date(Date.parse(AS_OF) - index * 3_600_000).toISOString(),
  notionalUsd: 5.2e9
}))

const positioning: DashboardPositioningViewState = {
  state: 'available', window: '7d', btc: series, eth: series, pointAt: AS_OF,
  hints: [], hiddenHits: 0, signal: { state: 'hidden' }, onReload: () => undefined
}

const funding: DashboardFundingRateHistoryState = {
  state: 'available',
  btc: [{ observedAt: AS_OF, ratePercent: 0.0043, paymentDirection: 'long-pays-short' as never }],
  eth: [{ observedAt: AS_OF, ratePercent: 0.0041, paymentDirection: 'long-pays-short' as never }]
}

const extrasAvailable: CockpitExtraProps = {
  asOf: AS_OF,
  liquidationBars: {
    state: 'available', asOf: AS_OF, stale: false,
    value: [{ bucketAt: AS_OF, longUsd: 1e6, shortUsd: 2e6 }]
  },
  liquidationOrders: {
    state: 'available', asOf: AS_OF, stale: false,
    value: [{ createdAt: AS_OF, side: 'long', price: 45_000, qtyBase: 0.1, volUsd: 1e6, cexname: 'Binance' }]
  },
  whale: {
    scope: 'hyperliquid-only',
    bands: {
      state: 'available', asOf: AS_OF, stale: false,
      value: [{ direction: 'short', priceBandLow: 52_000, positions: 3, sizeBase: 120, positionUsd: 6.2e6, marginUsd: 8e5 }]
    },
    top: {
      state: 'available', asOf: AS_OF, stale: false,
      value: [{
        userId: '0xabc', direction: 'short' as const, entryPrice: 50_000, leverage: 10,
        liquidationPrice: 55_000, sizeBase: 10, positionUsd: 1e6
      }]
    }
  }
}

const roots: ReturnType<typeof createRoot>[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
})

async function mountSections(
  extras: CockpitExtraProps,
  ratio?: CockpitDrawerSectionsProps['ratio']
): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(CockpitDrawerSections, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
        positioningText: POSITIONING, positioning, funding, extras,
        ...(ratio === undefined ? {} : { ratio })
      })
    }))
  })
  return host
}

const lightOf = (section: HTMLElement): string | null =>
  section.querySelector<HTMLElement>('.mi-cockpit-drawer__section-head [data-card-status-light]')?.getAttribute('data-card-status-light') ?? null

describe('抽屉段头的状态灯', () => {
  it('九段每段都有一颗灯，读屏名是状态词', async () => {
    const host = await mountSections(extrasAvailable)
    const sections = [...host.querySelectorAll<HTMLElement>('[data-cockpit-section]')]
    expect(sections).toHaveLength(9)
    for (const section of sections) {
      const light = section.querySelector<HTMLElement>('.mi-cockpit-drawer__section-head [data-card-status-light]')
      expect(light, `${section.getAttribute('data-cockpit-section')} 段没有灯`).not.toBeNull()
      expect((light!.getAttribute('aria-label') ?? '').length, '灯没有状态词').toBeGreaterThan(0)
    }
  })

  it('tone 随该段 state 变：可用 → ok，确实没有 → muted，读失败 → bad', async () => {
    const ok = await mountSections(extrasAvailable)
    expect(lightOf(ok.querySelector<HTMLElement>("[data-cockpit-section='orders']")!)).toBe('ok')

    const empty = await mountSections({ ...extrasAvailable, liquidationOrders: { state: 'empty', asOf: AS_OF } })
    expect(lightOf(empty.querySelector<HTMLElement>("[data-cockpit-section='orders']")!)).toBe('muted')

    const broken = await mountSections(cockpitExtrasUnavailable)
    expect(lightOf(broken.querySelector<HTMLElement>("[data-cockpit-section='orders']")!)).toBe('bad')
    expect(lightOf(broken.querySelector<HTMLElement>("[data-cockpit-section='liquidations']")!)).toBe('bad')
  })
})

describe('抽屉页头的汇总灯', () => {
  it('页头标题后面有一颗灯（整体联通情况）', async () => {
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
    const light = host.querySelector<HTMLElement>('[data-cockpit-drawer-header] .mi-cockpit-drawer__title-row [data-card-status-light]')
    expect(light, '页头没有汇总灯').not.toBeNull()
    expect((light!.getAttribute('aria-label') ?? '').length).toBeGreaterThan(0)
  })
})

describe('判据（纯函数）：单份 state → 灯、多份合并、全抽屉取最差', () => {
  it('单份：available→ok，stale→warn，partial→warn，unavailable→bad，empty/idle/缺→muted', () => {
    expect(cockpitToneOf('available')).toBe('ok')
    expect(cockpitToneOf('available', true)).toBe('warn')
    expect(cockpitToneOf('partial')).toBe('warn')
    expect(cockpitToneOf('unavailable')).toBe('bad')
    expect(cockpitToneOf('empty')).toBe('muted')
    expect(cockpitToneOf('idle')).toBe('muted')
    expect(cockpitToneOf(undefined)).toBe('muted')
  })

  it('多份合并：坏优先，ok 与 muted 混着算降级', () => {
    expect(cockpitCombineTones(['ok', 'ok'])).toBe('ok')
    expect(cockpitCombineTones(['ok', 'muted'])).toBe('warn')
    expect(cockpitCombineTones(['ok', 'bad'])).toBe('bad')
    expect(cockpitCombineTones(['muted', 'muted'])).toBe('muted')
  })

  it('全抽屉：任一段 bad → bad；否则 warn；九段全 muted 才 muted；否则 ok', () => {
    expect(cockpitWorstTone(['ok', 'bad', 'muted'])).toBe('bad')
    expect(cockpitWorstTone(['ok', 'warn', 'muted'])).toBe('warn')
    expect(cockpitWorstTone(['muted', 'muted'])).toBe('muted')
    expect(cockpitWorstTone(['ok', 'muted'])).toBe('ok')
  })

  it('九段的来源字段：一段一个 state，不互相串', () => {
    const tones = cockpitDrawerTones({
      positioning: { state: 'available' },
      funding: { state: 'partial' },
      ratio: { state: { state: 'unavailable' } },
      footprint: { state: { state: 'empty' } },
      liquidationRead: { state: { state: 'available', result: { levels: [{ price: 1_400, notionalUsd: 1e8 }], lastPrice: 1_448, asOf: '2026-12-14T00:00:00.000Z' } } },
      extras: {
        liquidationBars: { state: 'available' },
        liquidationOrders: { state: 'empty' },
        liquidationHeatmap: { state: 'available' },
        whale: { bands: { state: 'available' }, top: { state: 'empty' } }
      }
    })
    expect(tones.dials).toBe('ok')
    expect(tones.map).toBe('ok')
    expect(tones.heatmap).toBe('ok')
    expect(tones.liquidations).toBe('ok')
    expect(tones.orders).toBe('muted')
    expect(tones.series).toBe('warn')
    expect(tones.ratios).toBe('bad')
    expect(tones.footprint).toBe('muted')
    expect(tones.whales).toBe('warn')
  })
})

/**
 * 段级灯的**句子**（用户 2026-12-10）：按原因分，不再一句「这张卡的数据源都连不上」——
 * 一段读不到不等于整卡，读者还要知道是读失败、没启用、还是这段时间确实没有。
 */
describe('段级灯的句子：按原因分、不说「这张卡」', () => {
  const lightLabel = (host: HTMLElement, id: string): string =>
    host.querySelector<HTMLElement>(`[data-cockpit-section='${id}'] .mi-cockpit-drawer__section-head [data-card-status-light]`)
      ?.getAttribute('aria-label') ?? ''

  it('读失败：带原因码', async () => {
    const host = await mountSections(cockpitExtrasUnavailable)
    expect(lightLabel(host, 'orders')).toBe(DRAWER.sectionLightBad.replace('{code}', 'cockpit-extras-query-unavailable'))
  })

  it('确实没有 / 没启用 / 没有这份源：三种话分开', async () => {
    const empty = await mountSections({ ...extrasAvailable, liquidationOrders: { state: 'empty', asOf: AS_OF } })
    expect(lightLabel(empty, 'orders')).toBe(DRAWER.sectionLightEmpty)

    const idle = await mountSections(extrasAvailable, { state: { state: 'idle' }, reload: () => undefined } as never)
    expect(lightLabel(idle, 'ratios')).toBe(DRAWER.sectionLightDisabled)

    const absent = await mountSections(extrasAvailable)
    expect(lightLabel(absent, 'ratios')).toBe(DRAWER.sectionLightAbsent)
  })

  it('有数 / 部分缺：各自一句', async () => {
    const ok = await mountSections(extrasAvailable)
    expect(lightLabel(ok, 'orders')).toBe(DRAWER.sectionLightOk)
  })

  it('四档文案里都不出现「这张卡」（段级结论不许冒充整卡）', async () => {
    for (const phase of [DRAWER.sectionLightOk, DRAWER.sectionLightWarn, DRAWER.sectionLightBad, DRAWER.sectionLightEmpty]) {
      expect(phase).not.toContain('这张卡')
    }
  })
})

/**
 * 页头那颗灯分级（用户 2026-12-10）：一段次要数据缺，不该等于整个抽屉坏。
 * 关键段＝三只表（持仓 + 中表清算）与持仓名义额+费率；其余段缺口最多琥珀，并列出段名。
 */
describe('页头灯分级：关键段坏了才红', () => {
  const sectionsOf = (overrides: Readonly<Record<string, Readonly<{ state: string; failureCode?: string }>>>) => ({
    positioning: overrides.positioning ?? { state: 'available' },
    funding: overrides.funding ?? { state: 'available' },
    ratio: { state: overrides.ratio ?? { state: 'available' } },
    footprint: { state: overrides.footprint ?? { state: 'available' } },
    // 地图那段的灯看的是「能不能真画出图」：available 还要带档位才算 ok。
    liquidationRead: {
      state: {
        state: overrides.liquidationRead?.state ?? 'available',
        ...(overrides.liquidationRead?.failureCode === undefined ? {} : { failureCode: overrides.liquidationRead.failureCode }),
        ...((overrides.liquidationRead?.state ?? 'available') === 'available'
          ? { result: { levels: [{ price: 1_400, notionalUsd: 1e8 }], lastPrice: 1_448, asOf: '2026-12-14T00:00:00.000Z' } }
          : {})
      }
    },
    extras: {
      liquidationBars: overrides.liquidationBars ?? { state: 'available' },
      liquidationOrders: overrides.liquidationOrders ?? { state: 'available' },
      liquidationHeatmap: overrides.liquidationHeatmap ?? { state: 'available' },
      whale: {
        bands: overrides.whaleBands ?? { state: 'available' },
        top: overrides.whaleTop ?? { state: 'available' }
      }
    }
  })

  it('多空比读失败、关键段正常 → 琥珀，并列段名', () => {
    const sections = cockpitDrawerSections(sectionsOf({ ratio: { state: 'unavailable', failureCode: 'long-short-ratio-query-unavailable' } }))
    const light = cockpitDrawerLight(sections)
    expect(light.tone).toBe('warn')
    expect(light.gaps).toEqual(['ratios'])
    const line = cockpitDrawerLightText(DRAWER, light)
    expect(line).toBe(DRAWER.drawerLightGaps.replace('{count}', '1').replace('{names}', DRAWER.anchorRatios))
    expect(line).not.toContain('都连不上')
  })

  it('关键段（三只表 / 持仓与费率）读失败 → 红', () => {
    expect(cockpitDrawerLight(cockpitDrawerSections(sectionsOf({ liquidationRead: { state: 'unavailable' } }))).tone).toBe('bad')
    expect(cockpitDrawerLight(cockpitDrawerSections(sectionsOf({ positioning: { state: 'unavailable' } }))).tone).toBe('bad')
    expect(cockpitDrawerLightText(DRAWER, cockpitDrawerLight(cockpitDrawerSections(sectionsOf({ funding: { state: 'unavailable' } }))))).toBe(DRAWER.drawerLightBad)
  })

  it('九段全都 muted → 灰；九段都有数 → 绿', () => {
    const muted = cockpitDrawerLight(cockpitDrawerSections({
      positioning: { state: 'idle' }, funding: { state: 'idle' }, ratio: { state: { state: 'idle' } },
      footprint: { state: { state: 'idle' } }, liquidationRead: { state: { state: 'idle' } },
      extras: {
        liquidationBars: { state: 'empty' }, liquidationOrders: { state: 'empty' },
        liquidationHeatmap: { state: 'empty' },
        whale: { bands: { state: 'empty' }, top: { state: 'empty' } }
      }
    }))
    expect(muted.tone).toBe('muted')
    expect(cockpitDrawerLightText(DRAWER, muted)).toBe(DRAWER.drawerLightAllMuted)
    expect(cockpitDrawerLight(cockpitDrawerSections(sectionsOf({}))).tone).toBe('ok')
  })
})
