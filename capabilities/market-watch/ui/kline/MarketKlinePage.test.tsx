// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import type { KlineQueryResult } from '../../kline/klineContracts'
import { KLINE_SETTINGS_STORAGE_KEY } from './klinePersistentState'
import { MarketKlinePage } from './MarketKlinePage'

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  list: vi.fn(),
  save: vi.fn(),
  del: vi.fn()
}))

vi.mock('./klineClient', () => ({
  marketKlineClient: {
    query: mocks.query,
    listDrawings: mocks.list,
    saveDrawing: mocks.save,
    deleteDrawing: mocks.del
  }
}))

vi.mock('./MarketKlineChart', async () => {
  const React = await import('react')
  return {
    MarketKlineChart: React.forwardRef(function MarketKlineChartStub(props: {
      forming?: unknown
      indicators?: Record<string, boolean>
      standardIndicators?: readonly string[]
      favoriteConfigs?: { MA?: { kind: string; lines?: Array<{ period: number; color?: string }> } }
      standardInputs?: Record<string, Record<string, unknown>>
      standardColors?: Record<string, Record<string, string>>
      drawingStyles?: Record<string, Record<string, unknown>>
      tool?: string | null
    }, _ref: unknown) {
      return React.createElement('div', {
        'data-test': 'kline-chart-stub',
        'data-forming': props.forming === undefined ? '0' : '1',
        'data-indicators': Object.entries(props.indicators ?? {}).filter(([, on]) => on).map(([key]) => key).join(','),
        'data-standard': (props.standardIndicators ?? []).join(','),
        'data-ma-fast': String(props.favoriteConfigs?.MA?.lines?.[0]?.period ?? ''),
        'data-ma-lines': String(props.favoriteConfigs?.MA?.lines?.length ?? ''),
        'data-ma-color': String(props.favoriteConfigs?.MA?.lines?.[0]?.color ?? ''),
        'data-rsi-length': String(props.standardInputs?.rsi?.length ?? ''),
        'data-rsi-plot-color': String(props.standardColors?.rsi?.plot0 ?? ''),
        'data-drawing-color': String(props.drawingStyles?.['trend-line']?.color ?? ''),
        'data-tool': props.tool ?? ''
      })
    })
  }
})

const NOW = Date.parse('2026-12-26T12:35:00.000Z')
const SOURCE = 'binance-futures-klines'

const availableResult: KlineQueryResult = {
  state: 'available',
  symbol: 'BTCUSDT',
  interval: '5m',
  retentionDays: 120,
  asOfMs: NOW,
  bars: [{ openMs: NOW - 300_000, closeMs: NOW, open: 100, high: 105, low: 99, close: 104, volume: 12, sourceId: SOURCE }],
  lastClosed: { openMs: NOW - 300_000, closeMs: NOW, close: 104, sourceId: SOURCE, observedAtMs: NOW },
  nextCloseMs: NOW + 300_000,
  coverage: { fromMs: NOW - 1500 * 300_000, toMs: NOW, expectedBars: 1500, presentBars: 1 },
  gaps: [],
  caveats: [],
  quote: { state: 'available', price: 104.5, atMs: NOW, sourceId: SOURCE }
}

const formingResult: KlineQueryResult = {
  ...availableResult,
  forming: { openMs: NOW, closeMs: NOW + 300_000, open: 104, high: 106, low: 103, close: 105.2, volume: 5, sourceId: SOURCE, observedAtMs: NOW + 1000 }
}

const emptyResult: KlineQueryResult = {
  state: 'empty',
  symbol: 'BTCUSDT',
  interval: '5m',
  retentionDays: 120,
  asOfMs: NOW,
  bars: [],
  coverage: { fromMs: 0, toMs: 0, expectedBars: 0, presentBars: 0 },
  gaps: [],
  failureCode: 'before-retention',
  caveats: ['before-retention'],
  quote: { state: 'unavailable', sourceId: SOURCE, failureCode: 'provider-unavailable' }
}

const unavailableResult: KlineQueryResult = {
  state: 'unavailable',
  symbol: 'BTCUSDT',
  interval: '5m',
  retentionDays: 120,
  asOfMs: NOW,
  bars: [],
  coverage: { fromMs: 0, toMs: 0, expectedBars: 0, presentBars: 0 },
  gaps: [],
  failureCode: 'storage-unavailable',
  caveats: ['storage-unavailable'],
  quote: { state: 'unavailable', sourceId: SOURCE, failureCode: 'storage-unavailable' }
}

const mounted: Array<{ root: Root; host: HTMLElement }> = []

afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) {
    await act(async () => root.unmount())
    host.remove()
  }
  document.body.replaceChildren()
})

beforeEach(() => {
  window.localStorage.clear()
  mocks.query.mockReset()
  mocks.list.mockReset()
  mocks.save.mockReset()
  mocks.del.mockReset()
  mocks.list.mockResolvedValue({ state: 'available', drawings: [], aiLines: { state: 'not-integrated' } })
  mocks.save.mockResolvedValue(true)
  mocks.del.mockResolvedValue(true)
})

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
        children: createElement(MarketKlinePage)
      })
    }))
  })
  await flush()
  return host
}

describe('行情 K 线页面', () => {
  it('顶部工具栏只有品种、周期、指标入口、画图入口与刷新，不把指标/画线工具铺开', async () => {
    mocks.query.mockResolvedValue(availableResult)
    const host = await mount()
    expect(mocks.query).toHaveBeenCalledWith(expect.objectContaining({
      symbol: 'BTCUSDT', interval: '5m', fromMs: expect.any(Number), toMs: expect.any(Number)
    }))
    const toolbar = host.querySelector('[role="toolbar"]')
    expect(toolbar).not.toBeNull()
    expect(toolbar?.querySelector('select.mi-kline__select')).not.toBeNull()
    expect(toolbar?.querySelectorAll('.mi-kline__interval-option')).toHaveLength(6)
    expect(toolbar?.querySelector('[data-test="kline-indicator-entry"]')).not.toBeNull()
    expect(toolbar?.querySelector('[data-test="kline-drawing-entry"]')).not.toBeNull()
    expect(toolbar?.querySelectorAll('.mi-kline__indicator-toggle')).toHaveLength(0)
    expect(toolbar?.querySelectorAll('.mi-kline__drawing-option')).toHaveLength(0)
    expect(host.querySelector('[data-test="kline-chart-stub"]')).not.toBeNull()
    expect(host.querySelector('.mi-kline__card')).toBeNull() // 图组件被 mock，卡片由降级后的 stub 代表
    expect(host.querySelector('.mi-kline__side')).toBeNull()
  })

  it('「指标」入口打开选择弹窗，勾选 BOLL 就生效，图组件收到新的指标状态', async () => {
    mocks.query.mockResolvedValue(availableResult)
    const host = await mount()
    const chart = host.querySelector('[data-test="kline-chart-stub"]')
    expect(chart?.getAttribute('data-indicators')).toBe('MA,MAVOL')
    const entry = host.querySelector<HTMLButtonElement>('[data-test="kline-indicator-entry"]')
    expect(entry).not.toBeNull()
    await act(async () => { entry!.click() })
    await flush()
    expect(document.body.querySelector('[data-test="kline-indicator-picker"]')).not.toBeNull()
    expect(document.body.querySelectorAll('[data-test^="kline-indicator-category-"]')).toHaveLength(9)
    const boll = document.body.querySelector<HTMLInputElement>('[data-test="kline-favorite-BOLL"]')
    await act(async () => { boll!.click() })
    await flush()
    expect(boll?.checked).toBe(true)
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-indicators')).toContain('BOLL')
  })

  it('「指标」弹窗里可选指标库的标准指标，并传给图组件', async () => {
    mocks.query.mockResolvedValue(availableResult)
    const host = await mount()
    const entry = host.querySelector<HTMLButtonElement>('[data-test="kline-indicator-entry"]')
    await act(async () => { entry!.click() })
    await flush()
    const oscillators = document.body.querySelector<HTMLButtonElement>(
      '[data-test="kline-indicator-category-Oscillators"]'
    )
    await act(async () => { oscillators!.click() })
    await flush()
    const rsi = document.body.querySelector<HTMLInputElement>('[data-test="kline-library-rsi"]')
    expect(rsi).not.toBeNull()
    await act(async () => { rsi!.click() })
    await flush()
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-standard')).toBe('rsi')
  })

  it('常用预设 MA 有周期和颜色、可加线；改完立刻传给图组件，恢复默认回到初始值', async () => {
    mocks.query.mockResolvedValue(availableResult)
    const host = await mount()
    const entry = host.querySelector<HTMLButtonElement>('[data-test="kline-indicator-entry"]')
    await act(async () => { entry!.click() })
    await flush()
    const gear = document.body.querySelector<HTMLButtonElement>('[data-test="kline-favorite-settings-MA"]')
    expect(gear).not.toBeNull()
    await act(async () => { gear!.click() })
    await flush()
    expect(document.body.querySelector('[data-test="kline-indicator-settings"]')).not.toBeNull()
    const fast = document.body.querySelector<HTMLInputElement>('[data-test="kline-setting-line-0"]')
    expect(fast?.value).toBe('5')
    const color = document.body.querySelector<HTMLInputElement>('[data-test="kline-setting-line-0-color"]')
    expect(color).not.toBeNull()
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(fast, '7')
      fast!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await flush()
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-ma-fast')).toBe('7')
    await act(async () => {
      setter.call(color, '#ff0000')
      color!.dispatchEvent(new Event('input', { bubbles: true }))
      color!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await flush()
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-ma-color')).toBe('#ff0000')
    const addLine = document.body.querySelector<HTMLButtonElement>('[data-test="kline-add-line-MA"]')
    expect(addLine).not.toBeNull()
    await act(async () => { addLine!.click() })
    await flush()
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-ma-lines')).toBe('3')
    const reset = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button'))
      .find(button => button.textContent === '恢复默认')
    expect(reset).not.toBeUndefined()
    await act(async () => { reset!.click() })
    await flush()
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-ma-fast')).toBe('5')
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-ma-lines')).toBe('2')
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-ma-color')).toBe('')
    const done = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button'))
      .find(button => button.textContent === '完成')
    await act(async () => { done!.click() })
    await flush()
    await act(async () => { entry!.click() })
    await flush()
    expect(document.body.querySelector('[data-test="kline-indicator-picker"]')).not.toBeNull()
    expect(document.body.querySelector('[data-test="kline-indicator-settings"]')).toBeNull()
    expect(
      document.body.querySelector('[data-test="kline-indicator-category-favorites"]')?.getAttribute('aria-pressed')
    ).toBe('true')
  })

  it('指标库指标也有自己的设置项：RSI 的 length 可改并传给图组件', async () => {
    mocks.query.mockResolvedValue(availableResult)
    const host = await mount()
    const entry = host.querySelector<HTMLButtonElement>('[data-test="kline-indicator-entry"]')
    await act(async () => { entry!.click() })
    await flush()
    const oscillators = document.body.querySelector<HTMLButtonElement>(
      '[data-test="kline-indicator-category-Oscillators"]'
    )
    await act(async () => { oscillators!.click() })
    await flush()
    const gear = document.body.querySelector<HTMLButtonElement>('[data-test="kline-library-settings-rsi"]')
    expect(gear).not.toBeNull()
    await act(async () => { gear!.click() })
    await flush()
    const length = document.body.querySelector<HTMLInputElement>('[data-test="kline-setting-length"]')
    expect(length?.value).toBe('14')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(length, '7')
      length!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await flush()
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-rsi-length')).toBe('7')
    const plotColor = document.body.querySelector<HTMLInputElement>('[data-test="kline-plot-color-plot0"]')
    expect(plotColor).not.toBeNull()
    const colorSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      colorSetter.call(plotColor, '#00ff00')
      plotColor!.dispatchEvent(new Event('input', { bubbles: true }))
      plotColor!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await flush()
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-rsi-plot-color')).toBe('#00ff00')
  })

  it('「画图」入口打开工具弹窗，列出 70 种几何工具，选中后工具栏显示当前工具', async () => {
    mocks.query.mockResolvedValue(availableResult)
    const host = await mount()
    const entry = host.querySelector<HTMLButtonElement>('[data-test="kline-drawing-entry"]')
    await act(async () => { entry!.click() })
    await flush()
    expect(document.body.querySelector('[data-test="kline-drawing-picker"]')).not.toBeNull()
    expect(document.body.querySelectorAll('[data-test^="kline-drawing-category-"]')).toHaveLength(8)
    expect(document.body.querySelectorAll('.mi-kline__drawing-option')).toHaveLength(15)
    const gear = document.body.querySelector<HTMLButtonElement>('[data-test="kline-drawing-settings-trend-line"]')
    expect(gear).not.toBeNull()
    await act(async () => { gear!.click() })
    await flush()
    const color = document.body.querySelector<HTMLInputElement>('[data-test="kline-drawing-color"]')
    expect(color).not.toBeNull()
    const colorSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      colorSetter.call(color, '#ff0000')
      color!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await flush()
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-drawing-color')).toBe('#ff0000')
    const back = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button'))
      .find(button => button.textContent === '返回')
    await act(async () => { back!.click() })
    await flush()
    const trend = document.body.querySelector<HTMLButtonElement>('[data-test="kline-drawing-option-trend-line"]')
    expect(trend).not.toBeNull()
    await act(async () => { trend!.click() })
    await flush()
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-tool')).toBe('trend-line')
    expect(host.querySelector('[data-test="kline-drawing-entry"]')?.textContent).toContain('趋势线')
    const reopen = host.querySelector<HTMLButtonElement>('[data-test="kline-drawing-entry"]')
    await act(async () => { reopen!.click() })
    await flush()
    const fib = document.body.querySelector<HTMLButtonElement>('[data-test="kline-drawing-category-drawingGroupFib"]')
    await act(async () => { fib!.click() })
    await flush()
    expect(document.body.querySelectorAll('.mi-kline__drawing-option')).toHaveLength(10)
    expect(document.body.querySelector('[data-test="kline-drawing-option-fib-retracement"]')).not.toBeNull()
  })

  it('刷新能带回实时未收盘最后一根', async () => {
    mocks.query.mockResolvedValueOnce(availableResult).mockResolvedValueOnce(formingResult)
    const host = await mount()
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-forming')).toBe('0')
    const refresh = host.querySelector<HTMLButtonElement>('button[aria-label="刷新 K 线"]')
    expect(refresh).not.toBeNull()
    await act(async () => { refresh!.click() })
    await flush()
    expect(mocks.query).toHaveBeenCalledTimes(2)
    expect(host.querySelector('[data-test="kline-chart-stub"]')?.getAttribute('data-forming')).toBe('1')
  })

  it('确实为空：显示空态，不画图', async () => {
    mocks.query.mockResolvedValue(emptyResult)
    const host = await mount()
    expect(host.querySelector('[data-state="empty"]')).not.toBeNull()
    expect(host.querySelector('[data-test="kline-chart-stub"]')).toBeNull()
  })

  it('读不到：错误态有重试，点一次重读', async () => {
    mocks.query.mockResolvedValue(unavailableResult)
    const host = await mount()
    expect(host.querySelector('[data-state="error"]')).not.toBeNull()
    const action = host.querySelector<HTMLButtonElement>('.state-view__action')
    expect(action).not.toBeNull()
    mocks.query.mockResolvedValue({ ...availableResult })
    await act(async () => { action!.click() })
    await flush()
    expect(mocks.query).toHaveBeenCalledTimes(2)
    expect(host.querySelector('[data-test="kline-chart-stub"]')).not.toBeNull()
  })

  it('切品种会重读 K 线与画线列表', async () => {
    mocks.query.mockResolvedValue({ ...availableResult, symbol: 'ETHUSDT' })
    const host = await mount()
    mocks.query.mockClear()
    mocks.list.mockClear()
    const select = host.querySelector<HTMLSelectElement>('select.mi-kline__select')
    expect(select).not.toBeNull()
    await act(async () => {
      select!.value = 'ETHUSDT'
      select!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await flush()
    expect(mocks.query).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'ETHUSDT' }))
    expect(mocks.list).toHaveBeenCalledWith('ETHUSDT')
  })

  it('下次打开页面恢复上次指标开关、参数与颜色（本地存储读取）', async () => {
    window.localStorage.setItem(KLINE_SETTINGS_STORAGE_KEY, JSON.stringify({
      indicators: { MA: false, EMA: false, BOLL: true, MACD: false, RSI: false, KDJ: false, ATR: false },
      favoriteConfigs: {
        MA: { kind: 'lines', source: 'close', lines: [{ period: 7 }, { period: 10 }] },
        BOLL: { kind: 'boll', source: 'close', period: 20, mult: 2, colors: { fill: '#00ff00' } }
      }
    }))
    mocks.query.mockResolvedValue(availableResult)
    const host = await mount()
    const stub = host.querySelector('[data-test="kline-chart-stub"]')
    expect(stub?.getAttribute('data-indicators')).toBe('BOLL,MAVOL')
    expect(stub?.getAttribute('data-ma-fast')).toBe('7')
  })
})
