// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import type { KlineBarValues } from './klineModel'
import type { KlineOverlays } from './klineOverlays'
import { MarketKlinePanel } from './MarketKlinePanel'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  del: vi.fn()
}))

vi.mock('./klineClient', () => ({
  marketKlineClient: {
    query: vi.fn(),
    listDrawings: mocks.list,
    saveDrawing: mocks.save,
    deleteDrawing: mocks.del
  }
}))

vi.mock('./MarketKlineChart', async () => {
  const React = await import('react')
  return {
    MarketKlineChart: React.forwardRef(function MarketKlineChartStub(props: {
      indicators?: Record<string, boolean>
      standardIndicators?: readonly string[]
      drawings?: readonly unknown[]
      tool?: string | null
      overlays?: unknown
      onOverlayMarkerClick?: unknown
    }, _ref: unknown) {
      return React.createElement('div', {
        'data-test': 'panel-chart-stub',
        'data-indicators': Object.entries(props.indicators ?? {}).filter(([, on]) => on).map(([key]) => key).join(','),
        'data-standard': (props.standardIndicators ?? []).join(','),
        'data-drawings': String((props.drawings ?? []).length),
        'data-tool': props.tool ?? '',
        'data-overlays': props.overlays === undefined ? '0' : '1',
        'data-marker-click': typeof props.onOverlayMarkerClick === 'function' ? '1' : '0'
      })
    })
  }
})

const NOW = Date.parse('2026-12-27T10:00:00.000Z')
const bars: readonly KlineBarValues[] = Array.from({ length: 40 }, (_, index) => ({
  openMs: NOW - (40 - index) * 300_000,
  closeMs: NOW - (39 - index) * 300_000,
  open: 100 + index,
  high: 102 + index,
  low: 99 + index,
  close: 101 + index,
  volume: 10 + index,
  sourceId: 'sample'
}))
const overlays: KlineOverlays = {
  band: [95, 110],
  invalidation: 90,
  markers: [{ time: bars[10]!.openMs, position: 'aboveBar', shape: 'arrowUp', color: 'red', text: '信号' }]
}

const mounted: Array<{ root: Root; host: HTMLElement }> = []

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

async function mount(): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  await act(async () => {
    root.render(createElement(ShellLanguageProvider, {
      language: 'zh-CN',
      children: createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(MarketKlinePanel, {
          symbol: 'BTCUSDT',
          interval: '5m',
          bars,
          overlays,
          onOverlayMarkerClick: () => undefined
        })
      })
    }))
  })
  await flush()
  return host
}

beforeEach(() => {
  window.localStorage.clear()
  mocks.list.mockReset()
  mocks.save.mockReset()
  mocks.del.mockReset()
  mocks.list.mockResolvedValue({
    state: 'available',
    drawings: [{
      id: 'd1', origin: 'user', symbol: 'BTCUSDT', kind: 'trend-line',
      anchors: [{ timeMs: 1, price: '1' }, { timeMs: 2, price: '2' }], createdAtMs: 1, updatedAtMs: 1
    }],
    aiLines: { state: 'not-integrated' }
  })
})

afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) {
    await act(async () => root.unmount())
    host.remove()
  }
  document.body.replaceChildren()
})

describe('可嵌入的行情 K 线面板', () => {
  it('工具栏只留指标/画图入口；标的与周期由宿主控制，不显示切换控件', async () => {
    const host = await mount()
    const toolbar = host.querySelector('[role="toolbar"]')
    expect(toolbar).not.toBeNull()
    expect(toolbar?.querySelector('.mi-kline__select')).toBeNull()
    expect(toolbar?.querySelectorAll('.mi-kline__interval-option')).toHaveLength(0)
    expect(toolbar?.querySelector('[data-test="kline-indicator-entry"]')).not.toBeNull()
    expect(toolbar?.querySelector('[data-test="kline-drawing-entry"]')).not.toBeNull()
    expect(toolbar?.querySelector('[aria-label="刷新 K 线"]')).toBeNull()
    const stub = host.querySelector('[data-test="panel-chart-stub"]')
    expect(stub?.getAttribute('data-drawings')).toBe('1')
    expect(stub?.getAttribute('data-overlays')).toBe('1')
    expect(stub?.getAttribute('data-marker-click')).toBe('1')
  })

  it('指标与画图由面板自身管理：勾选 BOLL、选趋势线都会传给图组件，且与 overlays 共存', async () => {
    const host = await mount()
    const indicatorEntry = host.querySelector<HTMLButtonElement>('[data-test="kline-indicator-entry"]')
    await act(async () => { indicatorEntry!.click() })
    await flush()
    const boll = document.body.querySelector<HTMLInputElement>('[data-test="kline-favorite-BOLL"]')
    expect(boll).not.toBeNull()
    await act(async () => { boll!.click() })
    await flush()
    expect(host.querySelector('[data-test="panel-chart-stub"]')?.getAttribute('data-indicators')).toContain('BOLL')

    const drawingEntry = host.querySelector<HTMLButtonElement>('[data-test="kline-drawing-entry"]')
    await act(async () => { drawingEntry!.click() })
    await flush()
    const trend = document.body.querySelector<HTMLButtonElement>('[data-test="kline-drawing-option-trend-line"]')
    expect(trend).not.toBeNull()
    await act(async () => { trend!.click() })
    await flush()
    const stub = host.querySelector('[data-test="panel-chart-stub"]')
    expect(stub?.getAttribute('data-tool')).toBe('trend-line')
    expect(stub?.getAttribute('data-overlays')).toBe('1')
    expect(stub?.getAttribute('data-drawings')).toBe('1')
  })
})
