// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'

import { macroRatesSnapshotPublicPolicy } from '../../../../contracts/macro/macroRatesSnapshotContracts'
import type { MacroRatesReading, MacroRatesSnapshotView } from '../../../../contracts/macro/macroRatesSnapshotContracts'
import { resolveProductTextKey } from '../../../shared/i18n/productTextKey'
import { UstYieldCurveSection } from './UstYieldCurveSection'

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
