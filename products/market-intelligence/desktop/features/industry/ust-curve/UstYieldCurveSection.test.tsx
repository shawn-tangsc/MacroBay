// @vitest-environment happy-dom
import { act, createElement } from 'react'
import type { ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { macroRatesSnapshotPublicPolicy } from '../../../../contracts/macro/macroRatesSnapshotContracts'
import type { MacroRatesReading, MacroRatesSnapshotView } from '../../../../contracts/macro/macroRatesSnapshotContracts'
import { resolveProductTextKey } from '../../../shared/i18n/productTextKey'
import { UstYieldCurveSection } from './UstYieldCurveSection'
import { resetMacroRatesReadClockForTests, useMacroRatesSnapshot } from '../cross-asset/useMacroRatesSnapshot'

const series = macroRatesSnapshotPublicPolicy.series
const copy = (key: string): string => resolveProductTextKey('zh-CN', key)

function reading(seriesId: string): MacroRatesReading {
  const points = Array.from({ length: 30 }, (_, index) => {
    const day = new Date(Date.UTC(2026, 9, 1) + index * 86_400_000)
    return { period: day.toISOString().slice(0, 10), value: 4 + index / 100 }
  })
  const last = points[points.length - 1]!
  return {
    seriesId,
    metricKey: (macroRatesSnapshotPublicPolicy.metricKeys as Record<string, string>)[seriesId]!,
    actual: last.value,
    period: last.period,
    window: points
  }
}

const snapshot: MacroRatesSnapshotView = {
  state: 'available',
  asOf: '2026-11-22T00:00:00.000Z',
  caveats: ['official-daily-close'],
  spreads: [],
  readings: [reading(series.us10y)]
}

function mount(props: Parameters<typeof UstYieldCurveSection>[0]) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => root.render(createElement(UstYieldCurveSection, props)))
  return { host, unmount: () => act(() => root.unmount()) }
}

const base = {
  enabled: true,
  resolveText: copy,
  refresh: () => undefined,
  onEnable: () => undefined
}

describe('国债收益率这一段的三态', () => {
  it('shows the rows the snapshot already has while the page gate is still pending', () => {
    // 真机场景（2026-12-14）：格级启停/源状态那一次读比利率快照慢；以前 `settled` 为假就整卡转圈，
    // 快照明明已经到了也不画。现在只有图区等，表必须先出现。
    const { host, unmount } = mount({
      ...base,
      view: { snapshot, state: 'ready' },
      settled: false
    })
    expect(host.querySelector('.mi-ust__table')).not.toBeNull()
    expect(host.querySelectorAll('.mi-ust__table tbody tr')).toHaveLength(9)
    expect(host.querySelector('.mi-ust__chart-col [aria-busy="true"]')).not.toBeNull()
    unmount()
  })

  it('spins the whole card before anything is readable', () => {
    const { host, unmount } = mount({
      ...base,
      view: { state: 'loading' },
      settled: false
    })
    expect(host.querySelector('.mi-ust__table')).toBeNull()
    expect(host.querySelector('[aria-busy="true"]')).not.toBeNull()
    unmount()
  })

  it('says not-enabled, not "reading", once the gate settles with the cell off', () => {
    const { host, unmount } = mount({
      ...base,
      view: { snapshot, state: 'ready' },
      settled: true,
      enabled: false
    })
    expect(host.querySelector('[data-state="disabled"]')).not.toBeNull()
    unmount()
  })
})

/**
 * 2026-12-14 真机：桩永不返回时，卡片不许超过 10 秒还只画 spinner。
 * 这里走的是真 hook + 真 section（不是把 `state:'unavailable'` 硬塞进去），所以测的是那条读链。
 */
const never = (): Promise<never> => new Promise<never>(() => undefined)
const hangingClient = { query: never } as never
let hangRoot: ReturnType<typeof createRoot> | undefined
let hangHost: HTMLDivElement | undefined

beforeEach(() => {
  resetMacroRatesReadClockForTests()
  vi.useFakeTimers()
})

afterEach(async () => {
  await act(async () => hangRoot?.unmount())
  hangRoot = undefined
  hangHost?.remove()
  hangHost = undefined
  vi.useRealTimers()
})

function mountHungCard(): HTMLDivElement {
  function Probe(): ReactElement {
    const view = useMacroRatesSnapshot({ client: hangingClient })
    return createElement(UstYieldCurveSection, { ...base, view, settled: true, enabled: true })
  }
  hangHost = document.createElement('div')
  document.body.append(hangHost)
  hangRoot = createRoot(hangHost)
  act(() => hangRoot!.render(createElement(Probe)))
  return hangHost
}

async function advanceHang(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

describe('国债卡 10 秒封顶', () => {
  it('lands on the error StateView at 10 000ms and never shows LoadingState', async () => {
    const host = mountHungCard()
    await advanceHang(9_999)
    expect(host.querySelector('[aria-busy="true"]')).not.toBeNull()
    await advanceHang(1)
    expect(host.querySelector('[data-state="error"]')).not.toBeNull()
    expect(host.querySelector('[aria-busy="true"]')).toBeNull()
  })

  it('still lands on the error at a cumulative 10s when the card remounts every 3s', async () => {
    mountHungCard()
    await advanceHang(3_000)
    await act(async () => hangRoot!.unmount())
    mountHungCard()
    await advanceHang(3_000)
    await act(async () => hangRoot!.unmount())
    const host = mountHungCard()
    await advanceHang(4_000)
    expect(host.querySelector('[data-state="error"]')).not.toBeNull()
    expect(host.querySelector('[aria-busy="true"]')).toBeNull()
  })
})
