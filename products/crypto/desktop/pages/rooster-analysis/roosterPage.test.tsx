// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ConfirmProvider } from '@platform/ui/components/confirm'

import type {
  RoosterCallView,
  RoosterRecordsView,
  RoosterRefreshView,
  RoosterRevisionView,
  RoosterTodayView
} from '../../shared/rooster/roosterAnalysis'
import type { RoosterClient } from '../../shared/rooster/roosterClient'
import { RoosterAnalysisPage } from './RoosterAnalysisPage'

let container: HTMLDivElement | undefined
let root: Root | undefined

afterEach(() => {
  if (root !== undefined) {
    const current = root
    root = undefined
    act(() => { current.unmount() })
  }
  container?.remove()
  container = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

const resolveText = (key: string, params?: Readonly<Record<string, string | number>>): string => {
  const value = key.split('.').at(-1) ?? key
  if (params === undefined) return value
  return `${value}(${Object.values(params).join(',')})`
}

const at = '2026-12-26T00:00:00.000Z'

function call(overrides: Partial<RoosterCallView> = {}): RoosterCallView {
  return {
    instrument: 'btc',
    symbol: 'BTC/USDT',
    priceBasis: { kind: 'spot', quoteCurrency: 'USDT' },
    startPrice: 90200,
    direction24h: 'bearish',
    allocation24h: 'normal',
    noCallReason24h: null,
    noCallReason24hCode: null,
    direction7d: 'bullish',
    direction30d: 'bullish',
    confidence: 'low',
    confidenceReasonCodes: ['direction-opposite'],
    keyLevels: {
      above: { price: 92400, basis: '24h-high', observedAt: at },
      below: { price: 88900, basis: '24h-low', observedAt: at }
    },
    invalidation: [{ sentence: '1 小时收在 92,400 以上就不算数' }],
    status: 'pending-review',
    statusDetail: null,
    why: '实际利率与美元走强',
    watchpoints: [{ horizon: '24h', text: '盯 92,400', windowEnd: at }],
    counterEvidence: null,
    weighBack: null,
    flipConditions: [],
    changeSinceLast: { kind: 'first' },
    expiresAt: { '24h': at, '7d': at, '30d': at },
    ...overrides
  }
}

function revision(overrides: Partial<RoosterRevisionView> = {}): RoosterRevisionView {
  return {
    recordId: 'rec-1',
    version: 1,
    latestVersion: 1,
    versions: [{ version: 1, publishedAt: at, manualRefresh: false }],
    scheduledFor: at,
    publishedAt: at,
    dataCutoff: at,
    manualRefresh: false,
    canRefresh: true,
    generating: false,
    snapshot: { id: 'snap-1', sha256: 'a'.repeat(64) },
    calls: [call()],
    mainline: { state: 'available', links: [{ text: '利率上行 → 美元走强', sources: ['辰龙'] }], dominantDriver: { text: '实际利率', sources: ['辰龙'] }, impacts: [{ instrument: 'btc', text: '承压' }] },
    tape: { state: 'available', asOf: at, sourceLabel: '子鼠', tiles: [] },
    meeting: { state: 'empty' },
    readings: { state: 'available', asOf: at, domains: [] },
    charts: { state: 'available', asOf: at, price: [], domains: [] },
    intraday: { state: 'available', checked: true, lastCheckedAt: at, reviews: [] },
    reviewSummary: { state: 'illustrative' },
    missingData: [],
    diff: null,
    ...overrides
  }
}

function fakeClient(input: Readonly<{
  today: RoosterTodayView
  revision?: RoosterRevisionView
  records?: RoosterRecordsView
}>): RoosterClient {
  return {
    today: vi.fn(async () => input.today),
    revision: vi.fn(async () => input.revision ?? revision()),
    records: vi.fn(async () => input.records ?? { state: 'empty' }),
    refresh: vi.fn(async () => ({ state: 'unavailable', reasonCode: 'test' }) as RoosterRefreshView)
  } as unknown as RoosterClient
}

function mount(node: ReactElement): HTMLDivElement {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => { root?.render(createElement(ConfirmProvider, null, node)) })
  return container
}

describe('酉鸡 · 完整分析页', () => {
  it('今天还没出：显示「今天 08:00 的定调还没出」，不出现重新判断；返回十二生肖殿走 home', async () => {
    const client = fakeClient({ today: { state: 'not-yet', scheduledFor: at } })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText, active: true, client }))
    await flush()
    expect(dom.textContent).toContain('notYetTitle')
    expect(dom.textContent).not.toContain('refresh')
    const listener = vi.fn()
    window.addEventListener('app-shell:navigate', listener)
    const back = [...dom.querySelectorAll('button')].find((button) => button.textContent?.includes('hall'))
    expect(back).toBeDefined()
    act(() => { back?.click() })
    expect(listener).toHaveBeenCalledTimes(1)
    expect((listener.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({ navKey: 'home' })
    window.removeEventListener('app-shell:navigate', listener)
  })

  it('正在生成/正在再试：显示等待态，不出现重新判断', async () => {
    const client = fakeClient({ today: { state: 'retrying', scheduledFor: at, attempt: 1 } })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText, active: true, client }))
    await flush()
    expect(dom.textContent).toContain('retrying')
    expect(dom.textContent).not.toContain('button')
    act(() => { root?.unmount() })
    root = undefined
    container?.remove()
    const runningClient = fakeClient({ today: { state: 'running', scheduledFor: at } })
    const runningDom = mount(createElement(RoosterAnalysisPage, { resolveText, active: true, client: runningClient }))
    await flush()
    expect(runningDom.textContent).toContain('running')
    expect(runningDom.textContent).not.toContain('button')
  })

  it('缺价 no-call：不显示价位行，不崩、不补 0', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({
        calls: [call({
          direction24h: 'no-call', allocation24h: null, noCallReason24hCode: 'price-unavailable',
          startPrice: null, keyLevels: { above: null, below: null }, invalidation: []
        })]
      })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText, active: true, client }))
    await flush()
    expect(dom.querySelector('.rooster-call__levels')).toBeNull()
    expect(dom.textContent).toContain('priceUnavailable')
  })

  it('已发布：渲染行情带/主线/盘中异动/价格与跨资产区；可刷新时显示重新判断', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision()
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText, active: true, client }))
    await flush()
    expect(dom.querySelector('.rooster-tape')).not.toBeNull()
    expect(dom.querySelector('.rooster-mainline')).not.toBeNull()
    expect(dom.querySelector('.rooster-intraday')).not.toBeNull()
    expect(dom.querySelector('.rooster-domains')).not.toBeNull()
    expect([...dom.querySelectorAll('button')].some((button) => button.textContent?.includes('button'))).toBe(true)
    expect(dom.querySelector('.rooster-more')).toBeNull()
  })

  it('查看旧版或生成中：canRefresh=false 时不出现重新判断', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 2, generating: false },
      revision: revision({ version: 1, latestVersion: 2, canRefresh: false, versions: [{ version: 2, publishedAt: at, manualRefresh: true }, { version: 1, publishedAt: at, manualRefresh: false }] })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText, active: true, client }))
    await flush()
    expect([...dom.querySelectorAll('button')].some((button) => button.textContent?.includes('button'))).toBe(false)
  })

  it('判断记录读不到：显示错误态与重试，不拿旧稿顶', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({ recordId: '', version: 0 })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText, active: true, client }))
    await flush()
    expect(dom.textContent).toContain('unreadableTitle')
    expect(dom.textContent).not.toContain('rooster-mainline')
  })

  it('往期定调：点行带回 recordId/version 进完整分析', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      records: {
        state: 'available',
        rows: [{
          recordId: 'rec-2',
          version: 3,
          latestVersion: 3,
          scheduledFor: at,
          publishedAt: at,
          manualRefresh: true,
          instrument: 'eth',
          direction24h: 'range',
          allocation24h: 'normal',
          status: 'pending-review'
        }],
        nextCursor: null
      }
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText, active: true, client }))
    await flush()
    const past = [...dom.querySelectorAll('button')].find((button) => button.textContent?.includes('past'))
    expect(past).toBeDefined()
    act(() => { past?.click() })
    await flush()
    const row = dom.querySelector<HTMLButtonElement>('.rooster-history__row')
    expect(row).not.toBeNull()
    act(() => { row?.click() })
    await flush()
    expect(client.revision).toHaveBeenCalledWith({ recordId: 'rec-2', version: 3 })
  })
})
