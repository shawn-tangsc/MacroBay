// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { KLINE_DEFAULT_INDICATORS, type KlineIndicatorState, type KlineUserDrawing } from './klineModel'
import type { KlineOverlayMarker, KlineOverlays } from './klineOverlays'

const chartCalls = vi.hoisted(() => ({
  charts: [] as Array<{ series: Array<{ definition: unknown; options: unknown }> }>,
  primitives: [] as unknown[],
  ranges: [] as Array<{ from: number; to: number }>,
  rangeHandlers: [] as Array<(range: { from: number; to: number }) => void>,
  autoRangeFired: false,
  priceLines: [] as Array<{ price: number; color: string; title: string; lineStyle: unknown; axisLabelVisible?: boolean }>,
  markers: [] as unknown[],
  clickHandlers: [] as Array<(param: { point?: { x: number; y: number } }) => void>,
  drawingJson: ''
}))
const libraryRenderCalls = vi.hoisted(() => ({ items: [] as Array<{ entryId: string; overlay: boolean; options: unknown }> }))

vi.mock('lightweight-charts', () => {
  const CandlestickSeries = { kind: 'candlestick' }
  const LineSeries = { kind: 'line' }
  const HistogramSeries = { kind: 'histogram' }
  return {
    CandlestickSeries,
    LineSeries,
    HistogramSeries,
    ColorType: { Solid: 'solid' },
    CrosshairMode: { Normal: 0 },
    LineStyle: { Dashed: 0, Solid: 1, Dotted: 2 },
    createSeriesMarkers: (_series: unknown, markers: unknown[]) => {
      chartCalls.markers = markers
      return { setMarkers: (next: unknown[]) => { chartCalls.markers = next } }
    },
    createChart: () => {
      const record = { series: [] as Array<{ definition: unknown; options: unknown }> }
      chartCalls.charts.push(record)
      return {
        addSeries: (definition: unknown, options?: unknown) => {
          const entry = { definition, options }
          record.series.push(entry)
          return {
            setData: () => {
              if (!chartCalls.autoRangeFired) {
                chartCalls.autoRangeFired = true
                for (const handler of chartCalls.rangeHandlers) handler({ from: 0, to: 40 })
              }
            },
            priceScale: () => ({ applyOptions: () => undefined }),
            applyOptions: () => undefined,
            attachPrimitive: (primitive: unknown) => { chartCalls.primitives.push(primitive) },
            detachPrimitive: () => undefined,
            priceToCoordinate: (price: number) => 200 - price,
            createPriceLine: (options: { price: number; color: string; title: string; lineStyle: unknown; axisLabelVisible?: boolean }) => {
              chartCalls.priceLines.push(options)
              return options
            },
            removePriceLine: () => undefined
          }
        },
        removeSeries: () => undefined,
        timeScale: () => ({
          subscribeVisibleLogicalRangeChange: (handler: (range: { from: number; to: number }) => void) => {
            chartCalls.rangeHandlers.push(handler)
          },
          unsubscribeVisibleLogicalRangeChange: () => undefined,
          setVisibleLogicalRange: (range: { from: number; to: number }) => { chartCalls.ranges.push(range) },
          timeToCoordinate: (time: number) => time * 2,
          applyOptions: () => undefined
        }),
        subscribeCrosshairMove: () => undefined,
        unsubscribeCrosshairMove: () => undefined,
        setCrosshairPosition: () => undefined,
        clearCrosshairPosition: () => undefined,
        paneSize: () => ({ width: 400, height: 300 }),
        subscribeClick: (handler: (param: { point?: { x: number; y: number } }) => void) => {
          chartCalls.clickHandlers.push(handler)
        },
        unsubscribeClick: () => undefined,
        remove: () => undefined
      }
    }
  }
})

vi.mock('lightweight-charts-drawing', () => ({
  DrawingManager: class {
    on() { return () => undefined }
    drawings() { return [] }
    selection() { return [] }
    setTool() { return undefined }
    tool() { return null }
    importJSON(json: string) { chartCalls.drawingJson = json }
    remove() { return undefined }
    destroy() { return undefined }
  },
  setNumberFormat: () => undefined,
  defaultStyleFor: () => ({ color: 'black', width: 2, lineStyle: 'solid' }),
  setDefaultStyleOverride: () => undefined
}))

vi.mock('lightweight-charts-indicators/render', () => ({
  IndicatorRenderer: class {
    render(entry: { id: string; overlay: boolean }, _result: unknown, _bars: unknown, options?: unknown) {
      libraryRenderCalls.items.push({ entryId: entry.id, overlay: entry.overlay, options })
    }
    clear() { return undefined }
  }
}))

vi.mock('./klineChartTheme', () => ({
  readKlineChartPalette: () => ({
    surface: 'surface', text: 'text', muted: 'muted', grid: 'grid', up: 'up', down: 'down',
    indicator: ['ind1', 'ind2', 'ind3', 'ind4', 'ind5', 'ind6'],
    fontFamily: 'sans-serif', bodySize: 12, metaSize: 11
  }),
  klineNumberFormat: () => ({ formatNumber: String, formatPercent: String, formatVolume: String })
}))

import { MarketKlineChart } from './MarketKlineChart'

const NOW = Date.parse('2026-12-26T12:00:00.000Z')
const bars = Array.from({ length: 40 }, (_, index) => ({
  openMs: NOW - (40 - index) * 60_000,
  closeMs: NOW - (39 - index) * 60_000,
  open: 100 + index, high: 102 + index, low: 99 + index, close: 101 + index,
  volume: 10 + index, sourceId: 'binance-futures-klines'
}))

const mounted: Array<{ root: Root; host: HTMLElement }> = []
afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) {
    await act(async () => root.unmount())
    host.remove()
  }
  document.body.replaceChildren()
  chartCalls.charts.length = 0
  chartCalls.primitives.length = 0
  chartCalls.ranges.length = 0
  chartCalls.rangeHandlers.length = 0
  chartCalls.autoRangeFired = false
  chartCalls.priceLines.length = 0
  chartCalls.markers.length = 0
  chartCalls.clickHandlers.length = 0
  chartCalls.drawingJson = ''
  libraryRenderCalls.items.length = 0
})

async function mount(
  indicators: KlineIndicatorState,
  standardIndicators: readonly string[] = [],
  overlays?: KlineOverlays,
  onOverlayMarkerClick?: (marker: KlineOverlayMarker) => void,
  options?: Readonly<{ drawings?: readonly KlineUserDrawing[]; tool?: string | null; onOverlayBandClick?: () => void }>
): Promise<void> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  await act(async () => {
    root.render(createElement(ShellLanguageProvider, {
      language: 'zh-CN',
      children: createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(MarketKlineChart, {
          bars, symbol: 'BTCUSDT', interval: '5m', language: 'zh-CN', timeZone: 'UTC',
          indicators, standardIndicators, drawings: options?.drawings ?? [], tool: options?.tool ?? null,
          ...(overlays === undefined ? {} : { overlays }),
          ...(onOverlayMarkerClick === undefined ? {} : { onOverlayMarkerClick }),
          ...(options?.onOverlayBandClick === undefined ? {} : { onOverlayBandClick: options.onOverlayBandClick }),
          onToolChange: () => undefined, onDrawingsChange: () => undefined
        })
      })
    }))
  })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
}

const kindOf = (item: unknown): string | undefined => (item as { kind?: string }).kind

describe('K 线图表组件接线', () => {
  it('默认 MA：价格图画 K 线 + 两条均线；成交量单独一张图', async () => {
    await mount(KLINE_DEFAULT_INDICATORS)
    expect(chartCalls.charts).toHaveLength(2)
    const definitions = chartCalls.charts.flatMap(chart => chart.series.map(series => series.definition))
    expect(definitions.filter(item => kindOf(item) === 'candlestick')).toHaveLength(1)
    expect(definitions.filter(item => kindOf(item) === 'line')).toHaveLength(4) // MA5/10 + 量图 MAVOL5/10
    expect(definitions.filter(item => kindOf(item) === 'histogram')).toHaveLength(1)
    expect(chartCalls.ranges.at(-1)).toEqual({ from: 0, to: 69 })
  })

  it('打开 BOLL / MACD：主图多三条线，并多一张 MACD 卡', async () => {
    await mount({ ...KLINE_DEFAULT_INDICATORS, BOLL: true, MACD: true })
    expect(chartCalls.charts).toHaveLength(3)
    const definitions = chartCalls.charts.flatMap(chart => chart.series.map(series => series.definition))
    expect(definitions.filter(item => kindOf(item) === 'candlestick')).toHaveLength(1)
    expect(definitions.filter(item => kindOf(item) === 'line')).toHaveLength(9) // MA5/10 + MAVOL 5/10 + BOLL 3 + MACD 2
    expect(definitions.filter(item => kindOf(item) === 'histogram')).toHaveLength(2) // 成交量 + MACD 柱
    expect(chartCalls.primitives).toHaveLength(1) // BOLL 上轨—下轨面积带
  })

  it('库指标：叠加型画在价格图上，副图型占一张独立卡', async () => {
    await mount(KLINE_DEFAULT_INDICATORS, ['supertrend', 'rsi'])
    expect(chartCalls.charts).toHaveLength(3) // 价格 + 成交量 + RSI 副图
    expect(libraryRenderCalls.items.map(item => item.entryId).sort()).toEqual(['rsi', 'supertrend'])
    const supertrend = libraryRenderCalls.items.find(item => item.entryId === 'supertrend')
    expect(supertrend?.overlay).toBe(true)
  })

  it('库指标算不出来只占一张提示卡，不拖垮主图与其它指标', async () => {
    await mount(KLINE_DEFAULT_INDICATORS, ['auto-fib-extension', 'rsi'])
    expect(chartCalls.charts).toHaveLength(3)
    const host = document.body
    expect(host.textContent).toContain('这个指标算不出来')
    expect(libraryRenderCalls.items.map(item => item.entryId)).toContain('rsi')
  })

  it('调用方 overlays：画带上下沿/失效线 priceLine 与事件 markers，退役不画失效线', async () => {
    let bandClicks = 0
    await mount(KLINE_DEFAULT_INDICATORS, [], {
      dir: 'resistance',
      band: [100, 120],
      invalidation: 90,
      entry: 105,
      takeProfit: 130,
      markers: [{
        time: bars[10]!.openMs,
        position: 'aboveBar',
        shape: 'arrowUp',
        color: 'green',
        text: '突破'
      }]
    }, undefined, { onOverlayBandClick: () => { bandClicks += 1 } })
    expect(chartCalls.priceLines.map(line => [line.price, line.title])).toEqual([
      [100, ''],
      [120, '阻力带 100–120'],
      [90, '失效线'],
      [105, '计划入场'],
      [130, '止盈']
    ])
    expect(chartCalls.priceLines[0]?.axisLabelVisible).toBe(false)
    expect(chartCalls.priceLines[1]?.axisLabelVisible).toBe(true)
    expect(chartCalls.priceLines[0]?.color).toBe('ind2')
    expect(chartCalls.priceLines[2]?.color).toBe('down')
    expect(chartCalls.priceLines[3]?.color).toBe('ind1')
    expect(chartCalls.priceLines[4]?.color).toBe('up')
    expect(chartCalls.markers).toHaveLength(1)
    expect((chartCalls.markers[0] as { time: number; text: string }).time).toBe(
      Math.floor(bars[10]!.openMs / 1000)
    )
    const clickHandler = chartCalls.clickHandlers[0]
    expect(clickHandler).toBeDefined()
    await act(async () => { clickHandler!({ point: { x: 200, y: 90 } }) })
    expect(bandClicks).toBe(1)
  })

  it('调用方 overlays 退役后不画失效线，markers 清空', async () => {
    await mount(KLINE_DEFAULT_INDICATORS, [], {
      status: 'retired', band: [100, 120], invalidation: 90, entry: 105, takeProfit: 130
    })
    expect(chartCalls.priceLines.map(line => line.price)).toEqual([100, 120])
    expect(chartCalls.markers).toEqual([])
  })

  it('overlays plan：入场/TP1/TP2 可指定颜色线型；点击 marker 回调原 marker', async () => {
    const clicked: KlineOverlayMarker[] = []
    await mount(KLINE_DEFAULT_INDICATORS, [], {
      plan: {
        entry: { price: 101, color: 'blue', lineStyle: 'solid', title: '计划入场线' },
        tp1: { price: 110, color: 'green', lineStyle: 'dotted' },
        tp2: { price: 120, color: 'lime', lineStyle: 'dashed' }
      },
      markers: [{
        id: 'rule-1',
        time: bars[10]!.openMs,
        position: 'aboveBar',
        shape: 'arrowUp',
        color: 'red',
        text: '信号'
      }]
    }, marker => clicked.push(marker))
    expect(chartCalls.priceLines.map(line => [line.price, line.color, line.lineStyle, line.title])).toEqual([
      [101, 'blue', 1, '计划入场线'],
      [110, 'green', 2, 'TP1'],
      [120, 'lime', 0, 'TP2']
    ])
    const handler = chartCalls.clickHandlers[0]
    expect(handler).toBeDefined()
    const x = Math.floor(bars[10]!.openMs / 1000) * 2
    const anchorY = 200 - bars[10]!.high - 12
    await act(async () => { handler!({ point: { x, y: anchorY } }) })
    expect(clicked).toHaveLength(1)
    expect(clicked[0]).toMatchObject({ id: 'rule-1', text: '信号' })
  })

  it('指标、画图工具与 overlays 同时存在：三者各自生效、互不影响', async () => {
    const drawings: readonly KlineUserDrawing[] = [{
      id: 'd1', origin: 'user', symbol: 'BTCUSDT', kind: 'trend-line',
      anchors: [{ timeMs: bars[5]!.openMs, price: '105' }, { timeMs: bars[8]!.openMs, price: '108' }],
      createdAtMs: 1, updatedAtMs: 1
    }]
    await mount(KLINE_DEFAULT_INDICATORS, ['rsi'], {
      band: [100, 120],
      invalidation: 90,
      markers: [{ time: bars[10]!.openMs, position: 'aboveBar', shape: 'arrowUp', color: 'red', text: '信号' }]
    }, undefined, { drawings, tool: 'trend-line' })
    expect(chartCalls.drawingJson).toContain('trend-line')
    expect(libraryRenderCalls.items.map(item => item.entryId)).toContain('rsi')
    expect(chartCalls.priceLines.map(line => line.price)).toEqual([100, 120, 90])
    expect(chartCalls.markers).toHaveLength(1)
  })
})
