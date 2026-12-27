// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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
import { directionTone } from '../../shared/rooster/roosterTone'
import type { RoosterClient } from '../../shared/rooster/roosterClient'
import { resolveProductTextKey } from '../../shared/i18n/productTextTable'
import { RoosterAnalysisPage } from './RoosterAnalysisPage'
import { RoosterMoreDrawer } from './RoosterMoreDrawer'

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
    mainline: { state: 'available', links: [{ text: '利率上行 → 美元走强', sources: ['辰龙'], domain: '利率' }], dominantDriver: { text: '实际利率', sources: ['辰龙'] }, impacts: [{ instrument: 'btc', text: '承压' }] },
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
    expect(dom.querySelector('.rooster-analysis .rail .portrait')).not.toBeNull()
    expect(dom.querySelector('.rooster-analysis .rail .panel')).toBeNull()
    expect(dom.querySelector('.rooster-analysis .portrait .kpis')?.textContent).toContain('今天还没出')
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
    expect(dom.querySelector('.call.nocall')).not.toBeNull()
    expect(dom.querySelectorAll('.call.nocall .levels .lv')).toHaveLength(2)
    expect(dom.querySelector('.call.nocall')?.textContent).not.toContain('90,200')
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
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const layout = dom.querySelector('.rooster-analysis .layout')
    expect(layout).not.toBeNull()
    expect([...(layout?.children ?? [])].map((child) => child.className)).toEqual([
      'rail', 'stack top-stack', 'stack chart-stack', 'stack domain-stack', 'stack mainline-stack'
    ])
    const topPanels = [...dom.querySelectorAll('.rooster-analysis .top-stack > .panel')]
    expect(topPanels).toHaveLength(2)
    expect(topPanels[0]?.querySelector('.panel-h h2')?.textContent).toContain('行情带')
    expect(topPanels[1]?.querySelector('.panel-h h2')?.textContent).toContain('今日定调')
    expect(dom.querySelector('.rooster-intraday')).toBeNull()
    expect(dom.textContent).not.toContain('盘中复判只作附注')
    expect(dom.querySelector('.rooster-analysis .rail .portrait .tag')?.textContent).toBe('定调中')
    expect(dom.querySelector('.rooster-analysis .rail .portrait .id b')?.textContent).toBe('酉鸡 · 跨资产策略师')
    expect(dom.querySelectorAll('.rooster-analysis .rail .portrait .kpi')).toHaveLength(2)
    expect(dom.querySelector('.rooster-analysis .rail .portrait .kpis')?.textContent).toContain('BTC 看跌')
    expect(dom.querySelectorAll('.rooster-analysis .rail .w-item')).toHaveLength(3)
    expect(dom.querySelector('.rooster-analysis .call-head .pill')).not.toBeNull()
    expect(dom.querySelector('.rooster-analysis .status-pill')).toBeNull()
    expect(dom.querySelectorAll('.rooster-analysis .rail .per-item')).toHaveLength(2)
    expect(dom.querySelector('.rooster-analysis .rail .per-cap')?.textContent).toBe('怎么看（BTC / ETH）')
    expect(dom.querySelector('.rooster-analysis .rail .wlog')?.textContent).toContain('这一版没有可核的五步记录；真实运行时间线接上后会按时间列在这里。')
    const workPanel = [...dom.querySelectorAll('.rooster-analysis .panel')]
      .find((panel) => panel.querySelector('.panel-h h2')?.textContent?.startsWith('工作记录'))
    expect(workPanel?.querySelector('.panel-h h2 .sub')).toBeNull()
    expect(dom.querySelectorAll('.rooster-analysis .domains .dom-trio')).toHaveLength(1)
    expect(dom.querySelectorAll('.rooster-analysis .domains .dom-pair')).toHaveLength(1)
    // 单图三卡（美元指数 / 黄金 / 纳指）：图名已经写在 .dom-h，不再重复画组标题；多图卡保留分组标题。
    const trioCards = [...dom.querySelectorAll('.rooster-analysis .domains .dom-trio > .dom-card')]
    expect(trioCards).toHaveLength(3)
    expect(trioCards.every((card) => card.querySelector('.dom-title') === null)).toBe(true)
    expect(trioCards.map((card) => card.querySelector('.dom-h b')?.textContent)).toEqual(['美元指数', '黄金', '纳指'])
    const groupTitles = [...dom.querySelectorAll('.rooster-analysis .domains .dom-card > .dom-title')].map((title) => title.textContent)
    expect(groupTitles).toEqual(expect.arrayContaining(['利率', 'ETF / 稳定币', '资金费率 / 未平仓 / 爆仓', '恐贪 / 偏斜 / 波动率']))
    expect(groupTitles).not.toEqual(expect.arrayContaining(['美元', '黄金', '纳指']))
    expect(dom.querySelector('.rooster-analysis .chain')).not.toBeNull()
    expect([...dom.querySelectorAll('button')].some((button) => button.textContent?.includes('重新判断'))).toBe(true)
    expect(dom.querySelector('.rooster-more')).toBeNull()
    expect(dom.querySelector<HTMLImageElement>('.rooster-brand__mark')?.getAttribute('src')).toBe(agentAvatarUrlOf('zodiac-rooster'))
    expect(dom.querySelector<HTMLImageElement>('.rooster-analysis .portrait img.hero')?.getAttribute('src')).toBe(MARKET_OPEN_ROOSTER_HERO_URL)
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
    mount(createElement(RoosterMoreDrawer, { open: true, onClose: () => undefined, revision: revision({
      intraday: {
        state: 'available', checked: true, lastCheckedAt: at, uncheckedCategories: ['news'],
        reviews: [review('old', '2026-12-26T02:00:00.000Z', '旧的复判'), review('new', '2026-12-26T06:00:00.000Z', '新的复判')]
      }
    }), resolveText: zh }))
    await flush()
    const text = document.body.textContent ?? ''
    expect(text).toContain('盘中复判只作附注，不改原判断；是否已不算数仍以失效条件为准。')
    expect(text).toContain('对今天这条判断意味着什么')
    expect(text).toContain('原判断还成不成立')
    expect(text).toContain('接下来盯什么')
    expect(text).toContain('原判断没有改')
    expect(text.indexOf('新的复判')).toBeLessThan(text.indexOf('旧的复判'))
  })

  it('盘中异动：查过无异动写时间与类别没检查，复判失败写时刻与原因', async () => {
    const noneDom = mount(createElement(RoosterMoreDrawer, {
      open: true, onClose: () => undefined,
      revision: revision({ intraday: { state: 'available', checked: true, lastCheckedAt: at, uncheckedCategories: ['新闻'], reviews: [] } }),
      resolveText: zh
    }))
    await flush()
    expect(document.body.textContent).not.toContain('盘中复判只作附注')
    expect(document.body.textContent).not.toContain('盘中异动')
    act(() => { root?.unmount() })
    root = undefined
    container?.remove()
    document.body.replaceChildren()
    const failedDom = mount(createElement(RoosterMoreDrawer, {
      open: true, onClose: () => undefined,
      revision: revision({
        intraday: {
          state: 'available', checked: true, lastCheckedAt: at, uncheckedCategories: [],
          reviews: [{ reviewId: 'f1', triggeredAt: at, anomalies: [], happened: '', implication: '', standing: [], watchNext: '', dataCutoff: at, status: 'failed', failureCode: 'analysis-provider-error' }]
        }
      }),
      resolveText: zh
    }))
    await flush()
    expect(document.body.textContent).toContain('有异动，复判没出来')
    expect(document.body.textContent).toContain('模型没回应')
  })

  it('盘中异动读不到：给原因句，不显示条目固定句', async () => {
    mount(createElement(RoosterMoreDrawer, {
      open: true, onClose: () => undefined,
      revision: revision({ intraday: { state: 'unavailable', reasonCode: 'missing-block' } }),
      resolveText: zh
    }))
    await flush()
    expect(document.body.textContent).not.toContain('盘中异动')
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
              { key: 'funding-eth-7d', label: 'ETH 资金费率', state: 'missing', points: [], valueText: '1.5', windowLabel: '7 天', reasonText: '这版快照没有这条序列' }
            ]
          }]
        }
      })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const fundingCard = [...dom.querySelectorAll('.dom-card')].find((card) => card.querySelector('.dom-title')?.textContent === '资金费率 / 未平仓 / 爆仓')
    expect(fundingCard).toBeDefined()
    expect(fundingCard?.querySelectorAll('.dom-svg').length).toBeGreaterThanOrEqual(1)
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

  it('之前说得准不准：示意徽标、两条计数行、展开/收起两组，不显示百分比', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision()
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const hitPanel = [...dom.querySelectorAll('.rooster-analysis .rail .panel')]
      .find((panel) => panel.querySelector('.panel-h h2')?.textContent?.includes('之前说得准不准'))
    expect(hitPanel).toBeDefined()
    expect(hitPanel?.querySelector('.h-right')?.textContent).toContain('示意')
    expect(hitPanel?.textContent).toContain('近 30 条')
    expect(hitPanel?.textContent).toContain('已核对 7 条')
    expect(hitPanel?.textContent).toContain('上线以来')
    expect(hitPanel?.textContent).toContain('已核对 12 条')
    expect(hitPanel?.textContent).not.toContain('%')
    const toggle = [...(hitPanel?.querySelectorAll('button') ?? [])].find((button) => button.textContent?.includes('展开分组'))
    expect(toggle).toBeDefined()
    act(() => { toggle?.click() })
    await flush()
    expect(hitPanel?.textContent).toContain('收起分组')
    expect(hitPanel?.textContent).toContain('按方向')
    expect(hitPanel?.textContent).toContain('按有多确定')
    expect(hitPanel?.textContent).toContain('看涨')
    expect(hitPanel?.textContent).toContain('看跌')
    expect(hitPanel?.textContent).toContain('震荡')
    expect(hitPanel?.textContent).toContain('高')
    expect(hitPanel?.textContent).toContain('中')
    expect(hitPanel?.textContent).toContain('低')
  })

  it('今天没出来：左列 full rail 诚实态 + 上一次判断块，不出现补跑按钮', async () => {
    const client = fakeClient({ today: { state: 'failed', scheduledFor: at, failureCode: 'model-no-response' } })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    expect(dom.querySelector('.rooster-analysis .rail .portrait')).not.toBeNull()
    expect(dom.querySelector('.rooster-analysis .portrait .kpis')?.textContent).toContain('没出来')
    expect(dom.textContent).toContain('今天还没有定调，暂时没有可盯的内容。')
    expect(dom.textContent).toContain('今天还没有定调，周期看法暂时没有。')
    expect(dom.querySelector('.rooster-analysis .rail .wlog')).not.toBeNull()
    expect(dom.textContent).toContain('上一次判断')
    expect(dom.textContent).toContain('还没有上一次判断')
    expect(dom.textContent).not.toContain('立即定调')
    const emptyWorkRow = dom.querySelector('.rooster-analysis .wl-row--empty')
    expect(emptyWorkRow?.getAttribute('title')).toBe('这一版没有可核的五步记录；真实运行时间线接上后会按时间列在这里。')
    expect(emptyWorkRow?.textContent).toBe('这一版没有可核的五步记录；真实运行时间线接上后会按时间列在这里。')
  })

  it('今天没出来：上一次判断一行显示 BTC 与 ETH 两只方向', async () => {
    const client = fakeClient({
      today: { state: 'failed', scheduledFor: at, failureCode: 'model-no-response' },
      records: {
        state: 'available',
        rows: [
          { recordId: 'rec-0', version: 1, latestVersion: 1, scheduledFor: at, publishedAt: at, manualRefresh: false, instrument: 'btc', direction24h: 'bearish', allocation24h: 'normal', status: 'pending-review' },
          { recordId: 'rec-0', version: 1, latestVersion: 1, scheduledFor: at, publishedAt: at, manualRefresh: false, instrument: 'eth', direction24h: 'range', allocation24h: 'normal', status: 'pending-review' }
        ],
        nextCursor: null
      }
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const previousPanel = [...dom.querySelectorAll('.rooster-analysis .panel')]
      .find((panel) => panel.querySelector('.panel-h h2')?.textContent === '上一次判断')
    expect(previousPanel?.querySelector('.line')?.textContent).toBe('BTC 看跌 · ETH 震荡')
    expect(client.records).toHaveBeenCalledWith({ limit: 20 })
  })

  it('主线节点显示真实域标签，主导节点标「· 主导」', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({
        mainline: {
          state: 'available',
          links: [
            { text: '实际利率上行', sources: ['辰龙'], domain: '利率' },
            { text: '美元走强', sources: ['子鼠'], domain: '美元' }
          ],
          dominantDriver: { text: '实际利率上行', sources: ['辰龙'] },
          impacts: []
        }
      })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    expect([...dom.querySelectorAll('.rooster-analysis .chain .domn')].map((node) => node.textContent)).toEqual(['利率 · 主导', '美元'])
    expect(dom.querySelectorAll('.rooster-analysis .chain li.node.dom')).toHaveLength(1)
  })

  it('行情带 9 格缺读口保留格位并标未接，有序列的格画真实 sparkline', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({
        tape: {
          state: 'available', asOf: at, sourceLabel: '子鼠 · 行情 · 截至 08:00',
          tiles: [
            { key: 'btc', label: 'BTC', valueText: '90,200', changeText: '−2.1%', tone: 'down', state: 'available', points: [{ at: '2026-12-25T00:00:00.000Z', value: 1 }, { at, value: 2 }] },
            { key: 'sol', label: 'SOL', valueText: '—', changeText: null, tone: 'neutral', state: 'missing', points: [], reasonText: '这一版没接这个数据' }
          ]
        }
      })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const cards = [...dom.querySelectorAll('.rooster-analysis .tape .tape-card')]
    expect(cards).toHaveLength(2)
    expect(cards[0]?.querySelector('svg')).not.toBeNull()
    expect(cards[1]?.textContent).toContain('这一版没接这个数据')
    expect(cards[1]?.querySelector('svg')).toBeNull()
  })

  it('行情带 SOL 有序列：显示值、24h 变化与迷你走势，不标缺', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({
        tape: {
          state: 'available', asOf: at, sourceLabel: '子鼠 · 行情 · 截至 08:00',
          tiles: [
            { key: 'sol', label: 'SOL', valueText: '165', changeText: '+10%', tone: 'up', state: 'available', points: [{ at: '2026-12-25T00:00:00.000Z', value: 150 }, { at, value: 165 }] }
          ]
        }
      })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const card = dom.querySelector('.rooster-analysis .tape .tape-card')
    expect(card?.textContent).toContain('SOL')
    expect(card?.textContent).toContain('165')
    expect(card?.textContent).toContain('+10%')
    expect(card?.textContent).not.toContain('这一版没接这个数据')
    expect(card?.querySelector('svg')).not.toBeNull()
  })

  it('行情带加密总市值 / BTC 市占率：显示值、24h 变化（% / pp）与真实迷你走势', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({
        tape: {
          state: 'available', asOf: at, sourceLabel: '子鼠 · 行情 · 截至 08:00',
          tiles: [
            { key: 'total', label: '加密总市值', valueText: '$3.21T', changeText: '+7%', tone: 'up', state: 'available', points: [{ at: '2026-12-25T00:00:00.000Z', value: 3_000_000_000_000 }, { at, value: 3_210_000_000_000 }] },
            { key: 'dom', label: 'BTC 市占率', valueText: '55.4%', changeText: '+0.4pp', tone: 'up', state: 'available', points: [{ at: '2026-12-25T00:00:00.000Z', value: 55 }, { at, value: 55.4 }] }
          ]
        }
      })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const cards = [...dom.querySelectorAll('.rooster-analysis .tape .tape-card')]
    expect(cards).toHaveLength(2)
    expect(cards[0]?.textContent).toContain('加密总市值')
    expect(cards[0]?.textContent).toContain('$3.21T')
    expect(cards[0]?.textContent).toContain('+7%')
    expect(cards[0]?.textContent).not.toContain('这一版没接这个数据')
    expect(cards[0]?.querySelector('svg')).not.toBeNull()
    expect(cards[1]?.textContent).toContain('BTC 市占率')
    expect(cards[1]?.textContent).toContain('55.4%')
    expect(cards[1]?.textContent).toContain('+0.4pp')
    expect(cards[1]?.textContent).not.toContain('这一版没接这个数据')
    expect(cards[1]?.querySelector('svg')).not.toBeNull()
  })

  it('工作记录真实五步：数据三步共用 dataCutoff（HH:mm）、定调与发布带秒，不出现完成/设计稿时刻', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({
        dataCutoff: '2026-12-26T23:30:00.000Z',
        meeting: {
          state: 'available',
          steps: [
            { at: '2026-12-26T23:30:00.000Z', label: '隔夜盘面', detail: '取自本版冻结快照', status: 'snapshot' },
            { at: '2026-12-26T23:30:00.000Z', label: '今日日程', detail: '取自本版冻结快照', status: 'snapshot' },
            { at: '2026-12-26T23:30:00.000Z', label: '各腿证据', detail: '取自本版冻结快照', status: 'snapshot' },
            { at: '2026-12-27T00:00:24.000Z', label: '定调', detail: '模型运行开始', status: 'runStart' },
            { at: '2026-12-27T00:02:09.000Z', label: '发布留档', detail: '实际发布时刻', status: 'published' }
          ]
        }
      })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const panel = [...dom.querySelectorAll('.rooster-analysis .panel')]
      .find((node) => node.querySelector('.panel-h h2')?.textContent?.startsWith('工作记录'))
    const rows = [...(panel?.querySelectorAll('.wlog .wl-row') ?? [])]
    expect(rows).toHaveLength(5)
    expect(rows[0]?.textContent).toContain('07:30')
    expect(rows[0]?.textContent).toContain('随快照')
    expect(rows[0]?.textContent).toContain('隔夜盘面')
    expect(rows[0]?.textContent).toContain('取自本版冻结快照')
    expect(rows[2]?.textContent).toContain('各腿证据')
    expect(rows[3]?.textContent).toContain('08:00:24')
    expect(rows[3]?.textContent).toContain('运行开始')
    expect(rows[3]?.textContent).toContain('定调')
    expect(rows[4]?.textContent).toContain('08:02:09')
    expect(rows[4]?.textContent).toContain('已发布')
    expect(rows[4]?.textContent).toContain('发布留档')
    expect(panel?.textContent).not.toContain('完成')
    for (const forbidden of ['07:40', '07:45', '07:50', '07:55']) expect(panel?.textContent).not.toContain(forbidden)
    expect(panel?.querySelector('.wl-head')?.textContent).toBe('zsh · live')
    expect(panel?.querySelector('.panel-h h2')?.textContent).not.toContain('晨会五步')
  })

  it('工作记录缺步：未记录步显示 — 与「未记录」，其他有记录步照常显示', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({
        meeting: {
          state: 'available',
          steps: [
            { at: '2026-12-26T23:30:00.000Z', label: '隔夜盘面', detail: '取自本版冻结快照', status: 'snapshot' },
            { at: '2026-12-26T23:30:00.000Z', label: '今日日程', detail: '取自本版冻结快照', status: 'snapshot' },
            { at: '2026-12-26T23:30:00.000Z', label: '各腿证据', detail: '取自本版冻结快照', status: 'snapshot' },
            { at: null, label: '定调', detail: '没有这条真实记录', status: 'notRecorded' },
            { at: '2026-12-27T00:02:09.000Z', label: '发布留档', detail: '实际发布时刻', status: 'published' }
          ]
        }
      })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const rows = [...dom.querySelectorAll('.rooster-analysis .wlog .wl-row')]
    expect(rows).toHaveLength(5)
    expect(rows[3]?.textContent).toContain('—')
    expect(rows[3]?.textContent).toContain('未记录')
    expect(rows[3]?.textContent).toContain('没有这条真实记录')
    expect(rows[3]?.textContent).not.toContain('完成')
    expect(rows[4]?.textContent).toContain('已发布')
    expect(resolveProductTextKey('en-US', 'pages.roosterAnalysis.meeting.status.snapshot')).toBe('From snapshot')
    expect(resolveProductTextKey('en-US', 'pages.roosterAnalysis.meeting.detail.notRecorded')).toBe('No real record for this step')
  })

  it('工作记录时间线读不到：显示「工作记录没读到：原因」，不显示为空态', async () => {
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({ meeting: { state: 'unavailable', reasonCode: 'timeline-unavailable', reasonText: '这一次没读到' } })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const panel = [...dom.querySelectorAll('.rooster-analysis .panel')]
      .find((node) => node.querySelector('.panel-h h2')?.textContent?.startsWith('工作记录'))
    expect(panel?.textContent).toContain('工作记录没读到：这一次没读到')
    expect(panel?.querySelector('.wl-row--empty')).toBeNull()
  })

  it('价格与关键位：两张价格卡结构、价位签贴线端、无重复说明行与起止时刻', async () => {
    const chart = (instrument: 'btc' | 'eth', symbol: string) => ({
      instrument, symbol,
      levels: {
        '24h': {
          upper: { price: 92400, basis: '24h-high', observedAt: at },
          lower: { price: 88900, basis: '24h-low', observedAt: at }
        },
        '7d': {
          upper: { price: 94100, basis: '7d-high', observedAt: at },
          lower: null
        }
      },
      startPrice: 90200,
      ranges: {
        '24h': { state: 'available' as const, sourceLabel: '子鼠 · 行情 · 截至 08:00', points: [{ at: '2026-12-25T00:00:00.000Z', value: 90000 }, { at, value: 90200 }] },
        '7d': { state: 'available' as const, sourceLabel: '子鼠 · 行情 · 截至 08:00', points: [{ at: '2026-12-20T00:00:00.000Z', value: 88000 }, { at, value: 90200 }] }
      }
    })
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({ charts: { state: 'available', asOf: at, price: [chart('btc', 'BTC/USDT'), chart('eth', 'ETH/USDT')], domains: [] } })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    expect(dom.querySelectorAll('.rooster-analysis .charts .chart-card')).toHaveLength(2)
    expect(dom.querySelectorAll('.rooster-analysis .charts svg.chart')).toHaveLength(2)
    expect(dom.querySelector('.rooster-analysis .chart-axis')?.textContent).toContain('起点')
    expect(dom.querySelector('.rooster-analysis .legend')).toBeNull()
    const upperTag24 = dom.querySelector('.rooster-analysis .charts .chart-card .chart-tag--upper')
    const lowerTag24 = dom.querySelector('.rooster-analysis .charts .chart-card .chart-tag--lower')
    expect(upperTag24?.textContent).toBe('92,400')
    expect(lowerTag24?.textContent).toBe('88,900')
    expect(lowerTag24?.classList.contains('chart-tag--left')).toBe(false)
    expect((upperTag24 as HTMLElement | null)?.style.top).toMatch(/^\d+(\.\d+)?%$/u)
    expect(dom.querySelector('.rooster-analysis .chart-missing')).toBeNull()
    const seven = [...dom.querySelectorAll<HTMLButtonElement>('.rooster-analysis .segmented button')].find((button) => button.textContent === '7 天')
    act(() => { seven?.click() })
    await flush()
    expect(dom.querySelector('.rooster-analysis .charts .chart-card .chart-tag--upper')?.textContent).toBe('94,100')
    expect(dom.querySelector('.rooster-analysis .charts .chart-card line.lv-lower')).toBeNull()
    expect(dom.querySelector('.rooster-analysis .charts .chart-card .chart-tag--lower')).toBeNull()
    expect(dom.querySelector('.rooster-analysis .chart-missing')?.textContent).toContain('7 日低：缺')
    expect(dom.querySelector('.rooster-analysis .legend')).toBeNull()
    expect(dom.querySelector('.rooster-analysis .chart-stack .panel-h h2')?.textContent).toContain('价格与关键位')
  })

  it('跨资产与行情带：有读数无序列显示值+走势缺；合成/代理标记可见；单图卡不重复组标题', async () => {
    const seriesOf = (key: string, label: string, valueText: string, extra: Record<string, unknown> = {}) => ({
      key, label, state: 'available' as const,
      points: [{ at: '2026-12-25T00:00:00.000Z', value: 1 }, { at, value: 2 }],
      valueText, windowLabel: '近 7 天', ...extra
    })
    const revisionWithCharts = revision({
      charts: {
        state: 'available', asOf: at, price: [],
        domains: [
          { domain: 'ust10', label: '10 年期美债', state: 'available', sourceLabel: '子鼠 · 行情 · 截至 08:00', series: [seriesOf('ust10-30d', '10 年期美债', '4.99%', { windowLabel: '近 30 天' })] },
          { domain: 'dxy', label: '美元指数', state: 'available', sourceLabel: '子鼠 · 行情 · 截至 08:00', series: [seriesOf('dxy-7d', '美元指数', '106.01', { tag: '合成', tagTitle: '合成指数，不是官方 ICE DXY', flags: { synthetic: true } })] },
          { domain: 'gold', label: '黄金', state: 'available', sourceLabel: '子鼠 · 行情 · 截至 08:00', series: [seriesOf('gold-7d', '黄金', '3,646.8')] },
          { domain: 'ndx', label: '纳指', state: 'available', sourceLabel: '子鼠 · 行情 · 截至 08:00', series: [seriesOf('ndx-7d', '纳指', '679.07', { tag: '代理', tagTitle: 'QQQUSDT 代理，不是纳指点位', flags: { proxy: true } })] }
        ]
      },
      readings: {
        state: 'available', asOf: at, cards: [],
        domains: [{
          domain: 'rates', label: '利率', state: 'available',
          items: [
            { key: 'us-10y-real-yield:us-treasury', label: '实际利率', value: '2.86%', observedAt: at, sourceLabel: '辰龙 · 利率 · 截至 08:00', state: 'available' },
            { key: 'us-10y-2y-term-spread:us-treasury', label: '期限利差', value: '18bp', observedAt: at, sourceLabel: '辰龙 · 利率 · 截至 08:00', state: 'available' }
          ]
        }]
      },
      tape: {
        state: 'available', asOf: at, sourceLabel: '子鼠 · 行情 · 截至 08:00',
        tiles: [
          { key: 'dxy', label: '美元指数', valueText: '106.01', changeText: '−0.11%', tone: 'down', state: 'available', points: [], flags: { synthetic: true }, tag: '合成', tagTitle: '合成指数，不是官方 ICE DXY' },
          { key: 'ndx', label: '纳指', valueText: '679.07', changeText: '−0.08%', tone: 'down', state: 'available', points: [], flags: { proxy: true }, tag: '代理', tagTitle: 'QQQUSDT 代理，不是纳指点位' }
        ]
      }
    })
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revisionWithCharts
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const ratesCard = [...dom.querySelectorAll('.rooster-analysis .dom-card')]
      .find((card) => card.querySelector('.dom-title')?.textContent === '利率')
    expect(ratesCard?.textContent).toContain('2.86%')
    expect(ratesCard?.textContent).toContain('4.99%')
    expect(ratesCard?.textContent).toContain('18bp')
    expect([...ratesCard?.querySelectorAll('.dom-note') ?? []].map((node) => node.textContent)).toEqual(['走势：缺', '走势：缺'])
    expect(ratesCard?.querySelector('.miss')).toBeNull()
    const trio = dom.querySelector('.rooster-analysis .dom-trio')
    expect(trio?.querySelectorAll('.dom-title')).toHaveLength(0)
    const trioCards = [...trio?.querySelectorAll('.dom-card') ?? []]
    expect(trioCards).toHaveLength(3)
    expect(trioCards.map((card) => card.querySelector('.dom-h b')?.textContent)).toEqual(['美元指数', '黄金', '纳指'])
    for (const card of trioCards) {
      expect(card.querySelector('.dom-v')?.textContent).toBeTruthy()
      expect(card.querySelector('.dom-svg')).not.toBeNull()
      expect(card.querySelector('.src')?.textContent).toContain('出处')
    }
    expect(trio?.querySelector('.dom-h b')?.getAttribute('title')).toBe('美元指数')
    expect([...trio?.querySelectorAll('.dom-tag') ?? []].map((node) => node.textContent)).toEqual(['合成', '代理'])
    expect(trio?.querySelector('.dom-tag')?.getAttribute('title')).toBe('合成指数，不是官方 ICE DXY')
    expect(trio?.textContent).toContain('106.01')
    expect(trio?.textContent).toContain('3,646.8')
    expect(trio?.textContent).toContain('679.07')
    const tapeCards = [...dom.querySelectorAll('.rooster-analysis .tape-card')]
    const dxyTape = tapeCards.find((card) => card.querySelector('.th-name')?.textContent === '美元指数')
    const ndxTape = tapeCards.find((card) => card.querySelector('.th-name')?.textContent === '纳指')
    expect(dxyTape?.querySelector('.th .dom-tag')?.textContent).toBe('合成')
    expect(ndxTape?.querySelector('.th .dom-tag')?.textContent).toBe('代理')
    expect(dxyTape?.textContent).toContain('−0.11%')
    expect(ndxTape?.textContent).toContain('−0.08%')
    expect(dom.textContent).not.toMatch(/[亿万]/u)
  })

  it('浅色主题覆盖 call/lv/portrait，合成代理标压深，旧图例死 CSS 已删', () => {
    const css = readFileSync(join(process.cwd(), 'products', 'crypto', 'desktop', 'pages', 'rooster-analysis', 'roosterDesign.css'), 'utf8')
    expect(css).toContain('html[data-theme="light"] .rooster-analysis .call { background: linear-gradient(160deg, rgba(109, 74, 214, .05), rgba(255, 255, 255, .9) 48%); }')
    expect(css).toContain('html[data-theme="light"] .rooster-analysis .lv { background: rgba(109, 74, 214, .04); }')
    expect(css).toContain('html[data-theme="light"] .rooster-analysis .portrait { background: radial-gradient(280px 220px at 50% 24%, rgba(120, 80, 220, .18), transparent 62%), linear-gradient(180deg, #2a2340, #15102a); }')
    expect(css).toContain('html[data-theme="light"] .rooster-analysis .dom-tag { color: color-mix(in srgb, var(--rooster-gold) 78%, black); }')
    expect(css).toContain('html[data-theme="light"] .rooster-analysis .pill.warn { color: color-mix(in srgb, var(--rooster-gold) 78%, black); }')
    expect(css).toContain('html[data-theme="dark"] .rooster-analysis .wl-t, html[data-theme="dark"] .rooster-analysis .wl-head, html[data-theme="dark"] .rooster-analysis .wl-ok--notRecorded { color: color-mix(in srgb, var(--rooster-wlog-muted) 85%, white); }')
    expect(css).toContain('html[data-theme="light"] .rooster-analysis .wl-ok:not(.wl-ok--notRecorded) { color: color-mix(in srgb, var(--rooster-lime) 90%, black); }')
    expect(css).not.toContain('html[data-theme="light"] .rooster-analysis .wl-ok {')
    expect(css).not.toContain('.rooster-analysis .legend')
    const chartTag = css.match(/\.rooster-analysis \.chart-tag \{[^}]*\}/u)?.[0] ?? ''
    expect(chartTag).toContain('border-radius: 99px;')
    expect(chartTag).not.toContain('border-radius: 999px')
  })

  it('利率卡：实际利率/期限利差有 30 天序列时画真实迷你图，旧版无序列仍回退读数+走势缺', async () => {
    const point = (at: string, value: number) => ({ at, value })
    const series = (key: string, label: string, valueText: string, values: readonly number[]) => ({
      key, label, state: 'available' as const, valueText, windowLabel: '30 天',
      points: values.map((value, index) => point(`2026-12-${String(10 + index).padStart(2, '0')}T00:00:00.000Z`, value))
    })
    const withSeries = revision({
      charts: {
        state: 'available', asOf: at, price: [],
        domains: [{
          domain: 'ust10', label: '10 年期美债', state: 'available', sourceLabel: '辰龙 · 利率 · 截至 08:00',
          series: [
            series('ust10-real-30d', '实际利率', '2.86%', [2.8, 2.86]),
            series('ust10-30d', '10 年期美债', '4.99%', [4.9, 4.99]),
            series('ust10-spread-30d', '期限利差', '18bp', [15, 18])
          ]
        }]
      }
    })
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: withSeries
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const ratesCard = [...dom.querySelectorAll('.rooster-analysis .dom-card')]
      .find((card) => card.querySelector('.dom-title')?.textContent === '利率')
    expect(ratesCard).toBeDefined()
    expect([...ratesCard?.querySelectorAll('.dom-h b') ?? []].map((node) => node.textContent)).toEqual(['实际利率', '10 年期美债', '期限利差'])
    expect([...ratesCard?.querySelectorAll('.dom-v') ?? []].map((node) => node.textContent)).toEqual(['2.86%', '4.99%', '18bp'])
    expect(ratesCard?.querySelectorAll('.dom-svg')).toHaveLength(3)
    expect(ratesCard?.querySelector('.dom-note')).toBeNull()
    expect(ratesCard?.querySelector('.miss')).toBeNull()
  })

  it('方向标签：震荡用金黄色 warn，看涨/看跌/不判断不变', async () => {
    expect(directionTone('bullish')).toBe('ok')
    expect(directionTone('bearish')).toBe('bad')
    expect(directionTone('range')).toBe('warn')
    expect(directionTone('no-call')).toBe('muted')
    const client = fakeClient({
      today: { state: 'published', recordId: 'rec-1', latestVersion: 1, generating: false },
      revision: revision({ calls: [call({ direction24h: 'range' })] })
    })
    const dom = mount(createElement(RoosterAnalysisPage, { resolveText: zh, active: true, client }))
    await flush()
    const pill = dom.querySelector('.rooster-analysis .call-head .pill')
    expect(pill?.classList.contains('warn')).toBe(true)
    expect(pill?.textContent).toContain('震荡')
  })
})
