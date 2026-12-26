// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { RoosterRevisionView } from './roosterAnalysis'
import { registerHallDetailDefault, resolveHallDetailContent, resetHallDetailContentsForTest } from '@platform/agent-hall/desktop/detailRegistry'
import { registerRoosterHallDetail, RoosterTaskDetailContent, roosterDetailOf } from './RoosterTaskDetailContent'
import type { RoosterClient } from './roosterClient'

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
})

const resolveText = (key: string, params?: Readonly<Record<string, string | number>>): string => {
  const value = key.split('.').at(-1) ?? key
  return params === undefined ? value : `${value}(${Object.values(params).join(',')})`
}

const at = '2026-12-26T00:00:00.000Z'

function revision(overrides: Partial<RoosterRevisionView> = {}): RoosterRevisionView {
  return {
    recordId: 'rec-1', version: 1, latestVersion: 1,
    versions: [{ version: 1, publishedAt: at, manualRefresh: false }],
    scheduledFor: at, publishedAt: at, dataCutoff: at,
    manualRefresh: false, canRefresh: false, generating: false,
    snapshot: { id: 'snap-1', sha256: 'a'.repeat(64) },
    calls: [{
      instrument: 'btc', symbol: 'BTCUSDT', priceBasis: { kind: 'spot', quoteCurrency: 'USDT' }, startPrice: 90200,
      direction24h: 'bearish', allocation24h: 'normal', noCallReason24h: null, noCallReason24hCode: null,
      direction7d: 'bullish', direction30d: 'bullish', confidence: 'low', confidenceReasonCodes: ['direction-opposite'],
      keyLevels: { above: { price: 92400, basis: '24h-high', observedAt: at }, below: null },
      invalidation: [{ sentence: '1 小时收在 92,400 以上就不算数' }],
      status: 'pending-review', statusDetail: null, why: '实际利率与美元走强',
      watchpoints: [{ horizon: '24h', text: '盯 92,400', windowEnd: at }],
      counterEvidence: null, weighBack: null, flipConditions: [], changeSinceLast: { kind: 'first' }, comparison: null,
      expiresAt: { '24h': at, '7d': at, '30d': at }
    }],
    mainline: { state: 'unavailable', links: [], dominantDriver: null, impacts: [] },
    tape: { state: 'unavailable', reasonCode: 'x' },
    meeting: { state: 'empty' },
    readings: { state: 'unavailable', reasonCode: 'x' },
    charts: { state: 'unavailable', reasonCode: 'x' },
    intraday: { state: 'available', checked: true, lastCheckedAt: at, uncheckedCategories: [], reviews: [] },
    reviewSummary: { state: 'illustrative' },
    missingData: [],
    diff: null,
    ...overrides
  }
}

function mount(node: ReturnType<typeof createElement>): HTMLDivElement {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => { root?.render(node) })
  return container
}

describe('酉鸡任务抽屉内容', () => {
  it('从 rowDetail 读新档详情；旧记录没有这个字段', () => {
    expect(roosterDetailOf({ workKey: 'w', items: [], bodyState: 'ok', rowDetail: { marketOpenDetail: { recordId: 'rec-1', version: 2 } } })).toEqual({ recordId: 'rec-1', version: 2 })
    expect(roosterDetailOf({ workKey: 'w', items: [], bodyState: 'ok' })).toBeUndefined()
  })

  it('旧记录：加改版前标记与说明后保留默认只读内容', () => {
    resetHallDetailContentsForTest()
    registerHallDetailDefault('zodiac-rooster', () => createElement('div', null, '旧正文'))
    registerRoosterHallDetail()
    const renderer = resolveHallDetailContent('zodiac-rooster')
    const element = renderer?.({ workKey: 'w', items: [], bodyState: 'ok' }, resolveText)
    expect(element).not.toBeNull()
    const dom = mount(element as ReturnType<typeof createElement>)
    expect(dom.textContent).toContain('oldBadge')
    expect(dom.textContent).toContain('oldText')
    expect(dom.textContent).toContain('旧正文')
    resetHallDetailContentsForTest()
  })

  it('运行中只给 LoadingState，不拿旧稿顶', () => {
    const dom = mount(createElement(RoosterTaskDetailContent, { detail: { recordId: 'rec-1', version: 1, state: 'running' }, resolveText }))
    expect(dom.textContent).toContain('runningText')
    expect(dom.querySelector('.rooster-drawer-call')).toBeNull()
  })

  it('没出来给具名原因，不放查看完整详情', () => {
    const dom = mount(createElement(RoosterTaskDetailContent, { detail: { recordId: 'rec-1', version: 1, state: 'failed', failureCode: 'model-no-response' }, resolveText }))
    expect(dom.textContent).toContain('failedTitle')
    expect(dom.textContent).toContain('modelNoResponse')
    expect(dom.textContent).not.toContain('查看完整详情')
  })

  it('已发布：渲染标的卡、失效句、和上次比与盘中异动摘要', async () => {
    const client = {
      revision: vi.fn(async () => revision({
        intraday: { state: 'available', checked: true, lastCheckedAt: at, uncheckedCategories: [], reviews: [{ reviewId: 'r1', triggeredAt: at, anomalies: [], happened: 'h', implication: 'i', standing: [{ instrument: 'btc', verdict: 'holds' }], watchNext: 'w', dataCutoff: at, status: 'succeeded' }] }
      }))
    } as unknown as RoosterClient
    const dom = mount(createElement(RoosterTaskDetailContent, { detail: { recordId: 'rec-1', version: 1 }, resolveText, client }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(dom.textContent).toContain('BTCUSDT')
    expect(dom.textContent).toContain('1 小时收在 92,400 以上就不算数')
    expect(dom.textContent).toContain('first')
    expect(dom.textContent).toContain('intraday')
    expect(dom.textContent).toContain('foot')
  })

  it('盘中异动摘要取最新一条复判；最新复判失败时带最近时刻与失败句', async () => {
    const olderAt = '2026-12-26T02:00:00.000Z'
    const newerAt = '2026-12-26T06:00:00.000Z'
    const review = (reviewId: string, triggeredAt: string, status: 'succeeded' | 'failed', verdict: 'holds' | 'not-holds') => status === 'failed'
      ? { reviewId, triggeredAt, anomalies: [], happened: '', implication: '', standing: [], watchNext: '', dataCutoff: triggeredAt, status: 'failed' as const, failureCode: 'analysis-provider-error' }
      : { reviewId, triggeredAt, anomalies: [], happened: 'h', implication: 'i', standing: [{ instrument: 'btc' as const, verdict }], watchNext: 'w', dataCutoff: triggeredAt, status: 'succeeded' as const }
    const newestSucceeded = {
      revision: vi.fn(async () => revision({
        intraday: { state: 'available', checked: true, lastCheckedAt: newerAt, uncheckedCategories: [], reviews: [review('new', newerAt, 'succeeded', 'holds'), review('old', olderAt, 'succeeded', 'not-holds')] }
      }))
    } as unknown as RoosterClient
    const dom = mount(createElement(RoosterTaskDetailContent, { detail: { recordId: 'rec-1', version: 1 }, resolveText, client: newestSucceeded }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(dom.textContent).toContain('intradayStandingHolds')
    expect(dom.textContent).not.toContain('intradayStandingNotHolds')
    act(() => { root?.unmount() })
    root = undefined
    container?.remove()
    container = undefined
    const newestFailed = {
      revision: vi.fn(async () => revision({
        intraday: { state: 'available', checked: true, lastCheckedAt: newerAt, uncheckedCategories: [], reviews: [review('new', newerAt, 'failed', 'holds'), review('old', olderAt, 'succeeded', 'holds')] }
      }))
    } as unknown as RoosterClient
    const failedDom = mount(createElement(RoosterTaskDetailContent, { detail: { recordId: 'rec-1', version: 1 }, resolveText, client: newestFailed }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(failedDom.textContent).toContain('intradayFailed(2,')
    expect(failedDom.textContent).not.toContain('intradayFailed(2,)')
    expect(failedDom.textContent).not.toMatch(/intraday\(2,/u)
  })
})
