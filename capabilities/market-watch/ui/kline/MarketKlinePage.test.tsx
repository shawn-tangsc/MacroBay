// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import type { KlineQueryResult } from '../../kline/klineContracts'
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
    MarketKlineChart: React.forwardRef(function MarketKlineChartStub() {
      return React.createElement('div', { 'data-test': 'kline-chart-stub' })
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
  it('有数据：读口带品种/周期/窗口，图与截止条都出现，报价与 K 线各自显示', async () => {
    mocks.query.mockResolvedValue(availableResult)
    const host = await mount()
    expect(mocks.query).toHaveBeenCalledWith(expect.objectContaining({
      symbol: 'BTCUSDT', interval: '5m', fromMs: expect.any(Number), toMs: expect.any(Number)
    }))
    expect(host.querySelector('[data-test="kline-chart-stub"]')).not.toBeNull()
    expect(host.querySelectorAll('.mi-kline__cutoff-value')[0]?.textContent).toContain('104')
    expect(host.querySelectorAll('.mi-kline__cutoff-value')[1]?.textContent).toContain('104.5')
    expect(host.querySelector('.mi-kline__tool-state')?.textContent).toContain('选择/平移')
    expect(host.querySelector('.mi-kline__drawing-list')).toBeNull()
  })

  it('确实为空：显示空态，不画图，也不把空当读失败', async () => {
    mocks.query.mockResolvedValue(emptyResult)
    const host = await mount()
    expect(host.querySelector('[data-state="empty"]')).not.toBeNull()
    expect(host.querySelector('[data-state="error"]')).toBeNull()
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

  it('切品种会重读 K 线与画线列表，并换测试菜单的承载组件数据', async () => {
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
})
