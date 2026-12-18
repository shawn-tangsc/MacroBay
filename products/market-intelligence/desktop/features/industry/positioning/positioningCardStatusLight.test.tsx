// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import { PositioningPanel } from '@capabilities/derivatives/ui'
import type { DashboardPositioningViewState } from '@capabilities/derivatives/ui'
import type { DashboardFundingRateHistoryState } from '@capabilities/derivatives/ui'
import type { DashboardRatioState } from '@capabilities/derivatives/ui'
import type { DashboardFootprintState } from '@capabilities/derivatives/ui'
import type { PositioningCells } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from '../cockpit/cockpitTestUi'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'

/**
 * 戌狗·永续持仓与资金费率这张卡的卡头灯（用户 2026-12-09 定，ui-rules §5）。
 *
 * 这张卡原来没有灯。四路源＝持仓、费率、多空比、足迹；四档判据与合约驾驶舱同一套纯函数：
 * 红＝四路全都调不通；黄＝部分不通/部分未接/旧读数；绿＝全通且新；灰＝四路都未接。
 *
 * 判据走真实挂载路径（`PositioningPanel` → `CardZodiacMark`/`h2`/`CardStatusLight`），
 * 不从组件内部取中间量。持有读数的那几行**不渲染也没关系**：灯看的是源状态，
 * 抽屉里那张卡就是把四份读数交给这个组件、自己不画多空比/足迹两行的。
 */
const TEXT = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning
const at = (hour: number): string => new Date(Date.UTC(2026, 11, 9, hour, 0)).toISOString()

const positioning: DashboardPositioningViewState = {
  state: 'available', window: '7d',
  btc: [{ observedAt: at(2), notionalUsd: 5.2e9 }, { observedAt: at(1), notionalUsd: 5.24e9 }],
  eth: [{ observedAt: at(2), notionalUsd: 2.1e9 }, { observedAt: at(1), notionalUsd: 2.12e9 }],
  pointAt: at(1), hints: [], hiddenHits: 0, signal: { state: 'hidden' }, onReload: () => undefined
}
const positioningUnavailable: DashboardPositioningViewState = {
  state: 'unavailable', cause: 'query-failed', onReload: () => undefined
}
const funding: DashboardFundingRateHistoryState = {
  state: 'available',
  btc: [{ observedAt: at(1), ratePercent: 0.0082, paymentDirection: 'long-pays-short' }],
  eth: [{ observedAt: at(1), ratePercent: -0.0042, paymentDirection: 'short-pays-long' }]
}
const fundingUnavailable: DashboardFundingRateHistoryState = { state: 'unavailable' }

function ratioSource(kind: 'available' | 'unavailable' | 'idle'): { state: DashboardRatioState; reload: () => void } {
  if (kind !== 'available') return { state: { state: kind }, reload: () => undefined }
  const points = Array.from({ length: 4 }, (_, index) => ({
    observedAt: new Date(Date.parse('2026-12-09T00:00:00.000Z') + index * 3_600_000).toISOString(),
    ratio: 2.4 + index * 0.01
  }))
  return {
    state: {
      state: 'available',
      result: {
        state: 'available', asOf: at(3), asset: 'btc', barMs: 3_600_000, windowMs: 604_800_000,
        points: { topPositions: points, topAccounts: points, allAccounts: points }
      }
    },
    reload: () => undefined
  }
}

function footprintSource(kind: 'available' | 'unavailable' | 'idle'): { state: DashboardFootprintState; reload: () => void } {
  if (kind !== 'available') return { state: { state: kind }, reload: () => undefined }
  return {
    state: {
      state: 'available',
      result: {
        state: 'available', asOf: at(3), windowMs: 604_800_000, barMs: 3_600_000, bars: 168,
        bands: {
          btc: [{ lowPrice: 44_000, highPrice: 44_300, buyVolume: 12, sellVolume: 7 }],
          eth: [{ lowPrice: 2_200, highPrice: 2_220, buyVolume: 30, sellVolume: 11 }]
        }
      }
    },
    reload: () => undefined
  }
}

const CELLS: PositioningCells = { oi: 'available', funding: 'available', reasons: {} }

/**
 * happy-dom 不带 ResizeObserver；这张卡的两张图都拿它量布局。这里只关心灯，
 * 观察器用空壳顶掉（与服务端渲染时的行为一致：量不到就不画图，不报错）。
 */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const roots: Root[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

async function mount(extra: Readonly<Record<string, unknown>> = {}): Promise<HTMLElement> {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(PositioningPanel, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
      funding, positioning, window: '7d', onWindowChange: () => undefined, text: TEXT, cells: CELLS,
      ...extra
    } as never) }))
  })
  return host
}

const light = (host: HTMLElement): HTMLElement | null =>
  host.querySelector<HTMLElement>('[data-card-head-light] [data-card-status-light]')
const toneOf = (host: HTMLElement): string | null => light(host)?.getAttribute('data-tone') ?? null

describe('戌狗·永续持仓与资金费率：卡头灯的四个档', () => {
  it('四路都通且新 → 绿', async () => {
    const host = await mount({ ratioState: ratioSource('available'), footprintState: footprintSource('available') })
    expect(toneOf(host)).toBe('ok')
  })

  it('一路不通、三路通 → 黄，不是红', async () => {
    const host = await mount({
      funding: fundingUnavailable, ratioState: ratioSource('available'), footprintState: footprintSource('available')
    })
    expect(toneOf(host)).toBe('warn')
  })

  it('四路全都调不通 → 红', async () => {
    const host = await mount({
      positioning: positioningUnavailable,
      funding: fundingUnavailable,
      ratioState: ratioSource('unavailable'),
      footprintState: footprintSource('unavailable')
    })
    expect(toneOf(host)).toBe('bad')
  })

  it('四路都未接（两格没启用、多空比与足迹没开）→ 灰', async () => {
    const host = await mount({
      cells: { oi: 'disabled', funding: 'disabled', reasons: {} },
      ratioState: ratioSource('idle'),
      footprintState: footprintSource('idle')
    })
    expect(toneOf(host)).toBe('muted')
  })

  it('一路未接（多空比没开）、其余三路通 → 黄', async () => {
    const host = await mount({ ratioState: ratioSource('idle'), footprintState: footprintSource('available') })
    expect(toneOf(host)).toBe('warn')
  })

  it('四路都通但持仓是旧读数（staleSince）→ 黄', async () => {
    const stale: DashboardPositioningViewState = { ...positioning, staleSince: at(0) } as DashboardPositioningViewState
    const host = await mount({
      positioning: stale, ratioState: ratioSource('available'), footprintState: footprintSource('available')
    })
    expect(toneOf(host)).toBe('warn')
  })

  it('灯在卡头里、卡名之后（DOM：徽记 → h2 → 灯），读屏名不是空串', async () => {
    const host = await mount({ ratioState: ratioSource('available'), footprintState: footprintSource('available') })
    const head = host.querySelector('.mi-positioning-panel__head')
    const node = light(host)
    expect(node).not.toBeNull()
    expect(head).not.toBeNull()
    // 灯不是塞进 h2 的：进 h2 就会把「状态词」念成标题的一部分。
    expect(node!.closest('h2')).toBeNull()
    expect(node!.closest('[data-card-head]')).toBe(head)
    const heading = head!.querySelector('h2')
    expect(heading).not.toBeNull()
    // DOM 顺序：h2 在灯之前（视觉顺序靠 order 排成「徽记 → 灯 → 卡名」）。
    expect(heading!.compareDocumentPosition(node!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(node!.getAttribute('aria-label')).toBe('正常')
  })
})
