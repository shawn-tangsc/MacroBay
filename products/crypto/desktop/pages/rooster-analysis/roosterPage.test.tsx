// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ConfirmProvider } from '@platform/ui/components/confirm'
import { agentAvatarUrlOf } from '@platform/agent-hall/desktop/avatarUrls'
import { MARKET_OPEN_ROOSTER_HERO_URL } from '@capabilities/market-open/ui'

import type {
  RoosterCallView,
  RoosterRecordsView,
  RoosterRefreshView,
  RoosterRevisionView,
  RoosterTodayView
} from '../../shared/rooster/roosterAnalysis'
import type { RoosterClient } from '../../shared/rooster/roosterClient'
import { resolveProductTextKey } from '../../shared/i18n/productTextTable'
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
const zh = (key: string, params?: Readonly<Record<string, string | number>>): string => resolveProductTextKey('zh-CN', key, params)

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
    comparison: null,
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
    readings: { state: 'available', asOf: at, domains: [], cards: [] },
    charts: { state: 'available', asOf: at, price: [], domains: [] },
    intraday: { state: 'available', checked: true, lastCheckedAt: at, uncheckedCategories: [], reviews: [] },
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
  it('今天还没出：品牌页头照辰龙/巳蛇，没有回退链接与箭头，页面切换在右侧，不出现重新判断', async () => {
    const client = fakeClient({ today: { state: 'not-yet', scheduledFor: at } })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    expect(dom.textContent).toContain('今天 08:00 的定调还没出')
    expect(dom.textContent).not.toContain('←')
    expect(dom.textContent).not.toContain('十二生肖殿')
    expect(dom.textContent).not.toContain('重新判断')
    expect(dom.querySelectorAll('h1')).toHaveLength(1)
    expect(dom.querySelector('h1')?.textContent).toContain('酉鸡 · 跨资产策略师')
    expect(dom.querySelector('h1')?.textContent).toContain('CROSS-ASSET STRATEGIST')
    expect(dom.querySelector('.rooster-brand__sub')?.textContent).toBe('每天 08:00 给 BTC / ETH 一份 24 小时定调，不下单、不读账户')
    const mark = dom.querySelector<HTMLImageElement>('.rooster-brand__mark')
    expect(mark?.getAttribute('src')).toBe(agentAvatarUrlOf('zodiac-rooster'))
    expect(mark?.getAttribute('src')).toBeTruthy()
    expect(dom.querySelector('.rooster-topbar__left')).toBeNull()
    expect(dom.querySelector('.rooster-topbar__right')?.textContent).toContain('往期定调')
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

  it('跨资产走势渲染独立日程卡：事件名、时间与级别', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({
        readings: {
          state: 'available', asOf: at, cards: [],
          domains: [{
            domain: 'calendar', label: '日程', state: 'available',
            items: [
              { key: 'event-name:consumer-price-index', label: '事件 · 消费者物价指数', value: 'CPI', observedAt: at, sourceLabel: 'event-watch', state: 'available' },
              { key: 'scheduled-at:consumer-price-index', label: '计划时间 · 消费者物价指数', value: at, observedAt: at, sourceLabel: 'event-watch', state: 'available' },
              { key: 'importance:consumer-price-index', label: '重要性 · 消费者物价指数', value: 'high', observedAt: at, sourceLabel: 'event-watch', state: 'available' }
            ]
          }]
        }
      })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    expect(dom.textContent).toContain('日程')
    expect(dom.textContent).toContain('CPI')
    expect(dom.textContent).toContain('一级')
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
    expect(dom.querySelector<HTMLImageElement>('.rooster-brand__mark')?.getAttribute('src')).toBe(agentAvatarUrlOf('zodiac-rooster'))
    expect(dom.querySelector<HTMLImageElement>('.rooster-rail__portrait img')?.getAttribute('src')).toBe(MARKET_OPEN_ROOSTER_HERO_URL)
    const topButtons = [...dom.querySelectorAll('.rooster-topbar button')]
    expect(topButtons.length).toBeGreaterThan(0)
    expect(topButtons.every((button) => dom.querySelector('.rooster-topbar__right')?.contains(button))).toBe(true)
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
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const past = [...dom.querySelectorAll('button')].find((button) => button.textContent?.includes('往期定调'))
    expect(past).toBeDefined()
    expect(dom.querySelector('.rooster-topbar__right')?.contains(past ?? null)).toBe(true)
    act(() => { past?.click() })
    await flush()
    expect(dom.querySelectorAll('h1')).toHaveLength(1)
    expect(dom.querySelector('h1')?.textContent).toContain('酉鸡 · 跨资产策略师')
    expect(dom.querySelector('h2.rooster-history__title')?.textContent).toBe('往期定调')
    expect(dom.querySelector('.rooster-topbar__right')?.textContent).toContain('完整分析')
    expect(dom.textContent).not.toContain('←')
    const row = dom.querySelector<HTMLButtonElement>('.rooster-history__row')
    expect(row).not.toBeNull()
    act(() => { row?.click() })
    await flush()
    expect(client.revision).toHaveBeenCalledWith({ recordId: 'rec-2', version: 3 })
  })

  it('盘中异动：固定句、四段口径、原判断没有改、最新在上', async () => {
    const review = (reviewId: string, triggeredAt: string, happened: string) => ({
      reviewId, triggeredAt, anomalies: ['BTC 1 小时收在 92,400 以上，升破上方价位（收 93,000）'],
      happened, implication: '意味着什么', standing: [{ instrument: 'btc' as const, verdict: 'holds' as const }],
      watchNext: '接下来看什么', dataCutoff: triggeredAt, status: 'succeeded' as const
    })
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({
        intraday: {
          state: 'available', checked: true, lastCheckedAt: at, uncheckedCategories: ['news'],
          reviews: [review('old', '2026-12-26T02:00:00.000Z', '旧的复判'), review('new', '2026-12-26T06:00:00.000Z', '新的复判')]
        }
      })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    expect(dom.textContent).toContain('盘中复判只作附注，不改原判断；是否已不算数仍以失效条件为准。')
    expect(dom.textContent).toContain('对今天这条判断意味着什么')
    expect(dom.textContent).toContain('原判断还成不成立')
    expect(dom.textContent).toContain('接下来盯什么')
    expect(dom.textContent).toContain('原判断没有改')
    const text = dom.textContent ?? ''
    expect(text.indexOf('新的复判')).toBeLessThan(text.indexOf('旧的复判'))
  })

  it('盘中异动：查过无异动写时间与类别没检查，复判失败写时刻与原因', async () => {
    const noneClient = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({
        intraday: { state: 'available', checked: true, lastCheckedAt: at, uncheckedCategories: ['新闻'], reviews: [] }
      })
    })
    const noneDom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client: noneClient }))
    await flush()
    expect(noneDom.textContent).toContain('没有需要复判的异动')
    expect(noneDom.textContent).toContain('新闻没检查')
    expect(noneDom.textContent).not.toContain('盘中复判只作附注')
    act(() => { root?.unmount() })
    root = undefined
    container?.remove()
    const failedClient = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({
        intraday: {
          state: 'available', checked: true, lastCheckedAt: at, uncheckedCategories: [],
          reviews: [{ reviewId: 'f1', triggeredAt: at, anomalies: [], happened: '', implication: '', standing: [], watchNext: '', dataCutoff: at, status: 'failed', failureCode: 'analysis-provider-error' }]
        }
      })
    })
    const failedDom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client: failedClient }))
    await flush()
    expect(failedDom.textContent).toContain('有异动，复判没出来')
    expect(failedDom.textContent).toContain('模型没回应')
  })

  it('盘中异动读不到：给原因句，不显示条目固定句', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({ intraday: { state: 'unavailable', reasonCode: 'missing-block' } })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    expect(dom.textContent).toContain('盘中异动没读到')
    expect(dom.textContent).toContain('异动记录读取失败，暂时显示不出来。')
    expect(dom.textContent).not.toContain('盘中复判只作附注')
  })

  it('跨资产混合缺态：同域可用序列照画，缺的逐条标「走势：缺」，出处用真实来源名', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({
        charts: {
          state: 'available', asOf: at, price: [],
          domains: [{
            domain: 'funding', label: '资金费率', state: 'missing', sourceLabel: '戌狗 · 衍生品 · 截至 08:00',
            series: [
              { key: 'funding-btc-7d', label: 'BTC 资金费率', state: 'available', points: [{ at: '2026-12-25T00:00:00.000Z', value: 1 }, { at: at, value: 2 }], valueText: '2', windowLabel: '7 天' },
              { key: 'funding-eth-7d', label: 'ETH 资金费率', state: 'missing', points: [], valueText: null, windowLabel: '7 天', reasonText: '这版快照没有这条序列' }
            ]
          }]
        }
      })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    expect(dom.querySelectorAll('.rooster-domain-series')).toHaveLength(2)
    expect(dom.querySelectorAll('.rooster-spark')).toHaveLength(1)
    expect(dom.textContent).toContain('BTC 资金费率')
    expect(dom.textContent).toContain('ETH 资金费率')
    expect(dom.textContent).toContain('走势：缺')
    expect(dom.textContent).toContain('出处：戌狗 · 衍生品 · 截至 08:00')
    expect(dom.textContent).not.toContain('这一版冻结读数')
  })

  it('重新判断失败：停止等待并写原因与第 N 版没有变', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false, manualFailureCode: 'analysis-provider-error' },
      revision: revision()
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    expect(dom.textContent).toContain('这次重新判断没成')
    expect(dom.textContent).toContain('模型没回应')
    expect(dom.textContent).toContain('第 1 版没有变')
  })
})
