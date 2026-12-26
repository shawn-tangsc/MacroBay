// @vitest-environment happy-dom
/**
 * 辰龙工作台静态壳 + 已接真实读口区块：
 *  - 区块顺序：定价背景 → 舞台/Tab → 轮播 → 事件队列 → 宏观读数；
 *  - 小弟区按设计稿展示两个占位小弟，主页证据图不渲染；
 *  - 现在·纸面建议 / 纸面记录与复盘 / 首页结论卡走 event-trade 读口（此处 mock 客户端）；
 *  - Tab 切换、轮播手动切换、抽屉打开/关闭保持静态页内交互。
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CurrentEventTradeItem, EventTradeDetailView, EventTradeReviewRecord, EventTradeRevision } from '../../contracts/eventTradeRecords'
import { policyPathReadingClient } from '@capabilities/macro-research/ui'
import { eventTradeClient } from '../read/eventTradeClient'
import { EventTradeConclusionCard } from '../home/EventTradeConclusionCard'
import { DragonWorkbenchPageEntry } from './DragonWorkbenchPageEntry'
import { DragonWorkbenchScenariosLive } from './DragonWorkbenchScenariosLive'

let container: HTMLDivElement | undefined
let root: Root | undefined

const asOf = '2026-12-24T02:00:00.000Z'
const BTC_BASIS = { market: 'crypto-spot' as const, instrument: 'btc' as const, sourceId: 'binance-spot-market' as const, venue: 'binance-spot' as const, symbol: 'BTCUSDT' as const, quoteCurrency: 'USDT' as const }
const ETH_BASIS = { ...BTC_BASIS, instrument: 'eth' as const, symbol: 'ETHUSDT' as const }

function item(recordId: string, overrides: Partial<CurrentEventTradeItem> = {}): CurrentEventTradeItem {
  return {
    recordId,
    version: 1,
    eventName: '美国 · 11 月核心 PCE 年率',
    eventSourceType: 'scheduled',
    action: 'buy',
    instrument: 'btc',
    instrumentKind: 'crypto-spot',
    directionProbability: 61,
    confidence: 'medium',
    allocation: 'less',
    stop: [{ kind: 'price', instrument: 'btc', comparator: 'below', levelRef: '24h-low' }],
    priceBasis: BTC_BASIS,
    entry: { price: 90000, at: '2026-12-24T01:00:00.000Z', observedAt: '2026-12-24T01:00:00.000Z', resolution: '5m' },
    publishedAt: '2026-12-24T01:00:00.000Z',
    expiresAt: '2026-12-24T03:00:00.000Z',
    ...overrides
  }
}

function revision(recordId: string): EventTradeRevision {
  return {
    recordId,
    version: 1,
    eventKey: 'US.CORE_PCE.2026-12',
    eventName: '美国 · 11 月核心 PCE 年率',
    eventSourceType: 'scheduled',
    instrument: 'btc',
    instrumentKind: 'crypto-spot',
    action: 'buy',
    allocation: 'less',
    horizon: '60m',
    stop: [{ kind: 'price', instrument: 'btc', comparator: 'below', levelRef: '24h-low' }],
    directionProbability: 61,
    directionProbabilityBasis: '盘口与近期读数',
    confidence: 'medium',
    confidenceBasis: '证据齐',
    basis: '依据',
    evidenceRefIds: ['ev-1'],
    why: '因为',
    priceBasis: BTC_BASIS,
    entry: { price: 90000, at: '2026-12-24T01:00:00.000Z', observedAt: '2026-12-24T01:00:00.000Z', resolution: '5m' },
    expiryDueAt: '2026-12-24T03:00:00.000Z',
    publishedAt: '2026-12-24T01:00:00.000Z',
    dataCutoff: '2026-12-24T00:55:00.000Z',
    runId: 'run-1',
    snapshot: { id: 'snap-1', sha256: 'a'.repeat(64) },
    marketImplied: { state: 'none' }
  }
}

function detail(recordId: string): EventTradeDetailView {
  const review: EventTradeReviewRecord = {
    recordId,
    version: 1,
    attempt: 1,
    exitPrice: 90900,
    exitObservedAt: '2026-12-24T03:00:00.000Z',
    returnPercent: 1,
    outcome: 'hit',
    computedAt: '2026-12-24T03:05:00.000Z'
  }
  return { state: 'available', phase: 'closed', revision: revision(recordId), review, brier: 0.1521 }
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
  ;(globalThis as unknown as { matchMedia: (query: string) => MediaQueryList }).matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia
  vi.spyOn(eventTradeClient, 'queryCurrentTrades').mockResolvedValue({ state: 'empty', asOf })
  vi.spyOn(eventTradeClient, 'queryExpiries').mockResolvedValue({ state: 'available', asOf, items: [] })
  vi.spyOn(eventTradeClient, 'queryRecords').mockResolvedValue({
    state: 'available',
    records: [{
      recordId: 'zodiac-dragon:e1:btc',
      version: 1,
      eventName: '美国 · 11 月核心 PCE 年率',
      action: 'buy',
      instrument: 'btc',
      entryPrice: 90000,
      exitPrice: 90900,
      returnPercent: 1,
      outcome: 'hit',
      brier: 0.1521,
      closedAt: '2026-12-24T03:05:00.000Z'
    }],
    counts: { hit: 1, miss: 0, stopped: 0, unreviewed: 0 }
  })
  vi.spyOn(eventTradeClient, 'queryDetail').mockImplementation(async (input) => detail(input.recordId))
  vi.spyOn(eventTradeClient, 'queryHomeConclusionCard').mockResolvedValue({
    state: 'available',
    asOf,
    totalCount: 3,
    items: [item('zodiac-dragon:e1:btc'), item('zodiac-dragon:e1:eth', { instrument: 'eth', priceBasis: ETH_BASIS })]
  })
  const inTwoDays = new Date(Date.now() + 2 * 24 * 60 * 60 * 1_000).toISOString()
  const inThreeDays = new Date(Date.now() + 3 * 24 * 60 * 60 * 1_000).toISOString()
  const release = (releaseKey: string, title: string, scheduledAt: string) => ({
    releaseKey, title, countryCode: 'US', isFomc: false, scheduledAt, timePrecision: 'minute',
    publishedAt: { state: 'missing' }, eligibility: { eligible: true, rule: 'event-watch:us-tier1-12-codes-or-fomc' },
    primaryMeasure: { observationKey: releaseKey, title, actual: { state: 'missing' }, consensus: { state: 'missing' }, previous: { state: 'missing' }, consensusKind: 'none', surprise: null, polymarketConsensus: { state: 'not-applicable' } },
    measures: [], branchTemplate: [], threshold: null, polymarketConsensus: { state: 'not-applicable' },
    coverage: 'available', sourceObservedAt: scheduledAt, asOf: scheduledAt
  })
  vi.spyOn(eventTradeClient, 'queryMacroReleases').mockResolvedValue({
    state: 'available', asOf: new Date().toISOString(), from: new Date().toISOString(), to: inThreeDays,
    releases: [release('e1', '美国 · 11 月核心 PCE 年率', inTwoDays), release('e2', '美国 · 12 月非农就业', inThreeDays)]
  } as never)
})

afterEach(() => {
  vi.restoreAllMocks()
  if (root !== undefined) {
    const current = root
    root = undefined
    act(() => { current.unmount() })
  }
  container?.remove()
  container = undefined
  document.body.replaceChildren()
})

async function flush(): Promise<void> {
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
}

function mount(): HTMLDivElement {
  act(() => { root?.render(createElement(DragonWorkbenchPageEntry)) })
  return container!
}

function remount(node: () => ReactElement): HTMLDivElement {
  act(() => { root?.unmount() })
  container?.remove()
  document.body.replaceChildren()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => { root?.render(node()) })
  return container
}

describe('辰龙工作台静态页', () => {
  it('按设计稿区块顺序渲染，小弟区与主页证据图不出现', () => {
    const dom = mount()
    expect(dom.querySelector('.dragon-wb #app')).not.toBeNull()
    expect(dom.querySelector('.brand h1')?.textContent).toContain('辰龙 · 事件驱动策略师')
    const sections = [...dom.querySelectorAll<HTMLElement>('#pricing, #macroRead, #now, #scen, #queue, #macro')].map((node) => node.id)
    expect(sections).toEqual(['pricing', 'macroRead', 'now', 'scen', 'queue', 'macro'])
    expect(dom.querySelector('#macroRead .panel-h h2')?.textContent).toBe('最新宏观解读')
    expect(dom.querySelector('#macroReadLive')).not.toBeNull()
    expect(dom.querySelectorAll('#pricing .tiles > .tile')).toHaveLength(6)
    expect(dom.querySelector('#pricing .panel-h')).toBeNull()
    expect(dom.querySelector('#app .toggle')).toBeNull()
    expect(dom.querySelectorAll('#crew .member')).toHaveLength(2)
    expect(dom.querySelector('#crew')?.textContent).toContain('逆鳞 · 读数')
    expect(dom.querySelector('#crew')?.textContent).toContain('龙须 · 情景')
    expect(dom.querySelectorAll('#crew .member .av svg')).toHaveLength(2)
    expect(dom.querySelectorAll('#crew .member .st.idle')).toHaveLength(2)
    expect(dom.querySelector('#evid')).toBeNull()
    expect(dom.querySelector('[data-dragon-workbench="static"]')).not.toBeNull()
    expect(dom.querySelectorAll('#stageKpis .kpi')).toHaveLength(3)
    expect(dom.querySelectorAll('#queueLive .q-col-h')).toHaveLength(2)
    expect(dom.querySelectorAll('#queueLive .q-list')).toHaveLength(2)
    expect(dom.querySelector('#nowTabs .segmented')).not.toBeNull()
  })

  it('页头右上角有宏观解读按钮；页面宿主传了设置回调时同时出设置齿轮', async () => {
    const dom = remount(() => createElement(DragonWorkbenchPageEntry, { onOpenSettings: () => undefined }))
    await flush()
    expect(dom.querySelector('#topActions .dw-top-read')?.textContent).toContain('宏观解读')
    expect(dom.querySelector('#topActions button[aria-label="设置"]')).not.toBeNull()
  })

  it('Tab 切换与轮播手动切换保持在本区块内', async () => {
    const dom = mount()
    await flush()
    const recordsTab = [...dom.querySelectorAll<HTMLButtonElement>('#nowTabs button')].find((button) => button.textContent === '纸面记录与复盘')
    expect(recordsTab).not.toBeUndefined()
    await act(async () => { recordsTab!.click(); await Promise.resolve() })
    expect(dom.querySelector<HTMLElement>('#records')?.hidden).toBe(false)
    expect(dom.querySelector<HTMLElement>('#now')?.hidden).toBe(true)
    const nowTab = [...dom.querySelectorAll<HTMLButtonElement>('#recordsTabs button')].find((button) => button.textContent === '现在 · 纸面建议')
    expect(nowTab).not.toBeUndefined()
    await act(async () => { nowTab!.click(); await Promise.resolve() })
    expect(dom.querySelector<HTMLElement>('#now')?.hidden).toBe(false)

    const tabs = [...dom.querySelectorAll<HTMLElement>('#scen .tabs__tab')]
    expect(tabs.length).toBeGreaterThan(1)
    expect(dom.querySelector('#scenIdx')?.textContent).toBe(`1 / ${tabs.length}`)
    await act(async () => { dom.querySelector<HTMLButtonElement>('[data-scen-next]')!.click(); await Promise.resolve() })
    expect(dom.querySelector('#scenIdx')?.textContent).toBe(`2 / ${tabs.length}`)
    expect(dom.querySelector('#scen .scen-slide')?.textContent).toContain('非农就业')
    const controller = readFileSync(resolve(process.cwd(), 'capabilities/event-trade/ui/workbench/dragonWorkbenchStaticController.ts'), 'utf8')
    expect(controller).not.toContain('setInterval')
  })

  it('接下来事件为空时卡片仍显示，空态用圆环 + 居中一句话', async () => {
    vi.spyOn(eventTradeClient, 'queryMacroReleases').mockResolvedValue({
      state: 'available', asOf: new Date().toISOString(), from: new Date().toISOString(), to: new Date().toISOString(), releases: []
    } as never)
    const dom = remount(() => createElement(DragonWorkbenchPageEntry))
    await flush()
    const scen = dom.querySelector<HTMLElement>('#scen')
    expect(scen?.hidden).toBe(false)
    expect(scen?.textContent).toContain('接下来事件与情景预案')
    expect(scen?.querySelector('.dw-empty-ring')).not.toBeNull()
    expect(scen?.querySelector('.dw-empty-msg')?.textContent).toBe('现在没有可展示的预案')
    expect(dom.querySelector('#scenIdx')?.textContent).toBe('0 / 0')
  })

  it('事件队列接申猴确认突发与线索：线索标「线索 · 观察中」、背景事件写原因', async () => {
    vi.spyOn(eventTradeClient, 'queryEventTradeQueues').mockResolvedValue({
      state: 'available',
      asOf: new Date().toISOString(),
      triggerRequests: [],
      eventQueue: [{
        eventKey: 'monkey:h-1', handoffId: 'h-1', kind: 'event', status: 'background', title: '币安监控标签公告',
        type: 'corporate-action', confirmation: 'official', confirmedAt: '2026-12-24T02:00:00.000Z',
        magnitude: 'medium', sensitivity: 'high', firstSeenAt: '2026-12-24T01:58:00.000Z',
        dataCutoff: '2026-12-24T01:59:00.000Z', updatedAt: '2026-12-24T02:00:00.000Z',
        affectedSymbols: ['BNB'], eligibleInstruments: [], outOfPool: ['BNB'], blockedReason: 'no-eligible-instrument'
      }],
      leadQueue: [{
        eventKey: 'monkey:lead-1', handoffId: 'lead-1', kind: 'lead', status: 'lead-observed', title: '某科技公司高管变动传闻',
        sourceKind: 'x-post', sourceRef: { handle: '@a' }, confirmation: null, confirmedAt: null,
        firstSeenAt: '2026-12-24T01:40:00.000Z', dataCutoff: '2026-12-24T01:45:00.000Z', updatedAt: '2026-12-24T01:45:00.000Z',
        affectedSymbols: ['NVDA'], eligibleInstruments: ['NVDA'], outOfPool: [], reason: '可能影响价格交易'
      }]
    } as never)
    const dom = remount(() => createElement(DragonWorkbenchPageEntry))
    await flush()
    const queue = dom.querySelector('#queue')
    const columns = [...(queue?.querySelectorAll('.q-col') ?? [])]
    expect(columns).toHaveLength(2)
    expect(columns[0]?.querySelector('.q-col-h')?.textContent).toContain('日程事件')
    expect(columns[1]?.querySelector('.q-col-h')?.textContent).toContain('突发')
    expect(queue?.textContent).not.toContain('丑牛 · 美国一级')
    expect(queue?.textContent).not.toContain('申猴确认后手递')
    expect(queue?.querySelector('.panel-h .h-right')?.textContent).toBe('未来 7 天 · 最近 24 小时')
    expect(queue?.textContent).toContain('币安监控标签公告')
    expect(queue?.textContent).toContain('背景事件 · 池内无受影响标的')
    expect(queue?.textContent).toContain('线索 · 观察中')
    expect(queue?.textContent).toContain('博主帖')
    expect(queue?.textContent).toContain('某科技公司高管变动传闻')
    // 设计稿行型：类型标签 + 量级 + 状态胶囊；确认时刻与受影响标的收在标题下一行。
    const backgroundRow = [...(queue?.querySelectorAll('.q-row') ?? [])].find((row) => row.textContent?.includes('币安监控标签公告'))
    expect(backgroundRow?.querySelector('.tag')?.textContent).toBe('公司动作')
    expect(backgroundRow?.querySelector('em')?.textContent).toBe('量级 中')
    expect(backgroundRow?.querySelector('.chip')?.textContent).toBe('背景事件 · 池内无受影响标的')
    expect(backgroundRow?.nextElementSibling?.classList.contains('q-sub')).toBe(true)
    expect(backgroundRow?.nextElementSibling?.textContent).toContain('确认 ')
    expect(backgroundRow?.nextElementSibling?.textContent).toContain('池外：BNB')
    const leadRow = [...(queue?.querySelectorAll('.q-row') ?? [])].find((row) => row.textContent?.includes('某科技公司高管变动传闻'))
    expect(leadRow?.querySelector('.tag')?.textContent).toBe('博主帖')
    expect(leadRow?.querySelector('.chip')?.textContent).toBe('线索 · 观察中')
    expect(leadRow?.nextElementSibling?.textContent).toContain('可能影响价格交易')
    expect(leadRow?.nextElementSibling?.textContent).toContain('NVDA')
  })

  it('重点二级标「二级」；月度/季度到期只在到期前 24 小时到后 4 小时窗口出现', async () => {
    const now = Date.now()
    const at = new Date(now + 2 * 60 * 60 * 1_000).toISOString()
    vi.spyOn(eventTradeClient, 'queryMacroReleases').mockResolvedValue({
      state: 'available', asOf: new Date(now).toISOString(), from: new Date(now).toISOString(), to: new Date(now + 7 * 86_400_000).toISOString(),
      releases: [{
        releaseKey: 'US.ISM.2026-11', title: 'ISM 服务业 PMI', countryCode: 'US', isFomc: false, scheduledAt: at, timePrecision: 'minute',
        publishedAt: { state: 'missing' },
        eligibility: { eligible: true, rule: 'event-watch:us-tier1-12-codes-or-fomc-or-event-trade-tier2', tier: 2 },
        primaryMeasure: { observationKey: 'obs-ism', title: 'ISM 服务业 PMI', actual: { state: 'missing' }, consensus: { state: 'missing' }, previous: { state: 'missing' }, consensusKind: 'none', surprise: null, polymarketConsensus: { state: 'not-applicable' } },
        measures: [], branchTemplate: [], threshold: null, polymarketConsensus: { state: 'not-applicable' },
        coverage: 'available', sourceObservedAt: at, asOf: at
      }]
    } as never)
    vi.spyOn(eventTradeClient, 'queryExpiries').mockResolvedValue({
      state: 'available', asOf: new Date(now).toISOString(),
      items: [
        { day: '2026-12-27', at, kind: 'quarterly' },
        { day: '2026-12-31', at: new Date(now + 5 * 86_400_000).toISOString(), kind: 'monthly' }
      ]
    })
    const dom = remount(() => createElement(DragonWorkbenchPageEntry))
    await flush()
    const column = dom.querySelectorAll('#queue .q-col')[0]
    expect(column?.textContent).toContain('ISM 服务业 PMI')
    expect(column?.textContent).toContain('二级')
    expect(column?.textContent).toContain('季度大到期')
    expect(column?.textContent).toContain('到期前 24 小时')
    expect(column?.textContent).not.toContain('月度到期')
  })

  it('事件队列每栏是内部卡片，每批 3 条，滚动到底部继续加载下一批', async () => {
    const event = (index: number) => ({
      eventKey: `monkey:many-${index}`, handoffId: `many-${index}`, kind: 'event' as const, status: 'triggered' as const,
      title: `突发事件 ${index}`, type: 'policy' as const, confirmation: 'official' as const,
      confirmedAt: `2026-12-24T0${9 - index}:00:00.000Z`, magnitude: 'high' as const, sensitivity: 'high' as const,
      firstSeenAt: `2026-12-24T0${9 - index}:00:00.000Z`, dataCutoff: `2026-12-24T0${9 - index}:00:00.000Z`,
      updatedAt: `2026-12-24T0${9 - index}:00:00.000Z`, affectedSymbols: ['BTC'], eligibleInstruments: ['BTC'], outOfPool: []
    })
    vi.spyOn(eventTradeClient, 'queryEventTradeQueues').mockResolvedValue({
      state: 'available', asOf: new Date().toISOString(), triggerRequests: [],
      eventQueue: [event(1), event(2), event(3), event(4)], leadQueue: []
    } as never)
    const dom = remount(() => createElement(DragonWorkbenchPageEntry))
    await flush()
    const column = dom.querySelectorAll('#queue .q-col')[1]
    expect(column?.querySelectorAll('.q-item')).toHaveLength(3)
    const list = column?.querySelector<HTMLDivElement>('.q-list')
    Object.defineProperty(list!, 'clientHeight', { value: 120, configurable: true })
    Object.defineProperty(list!, 'scrollHeight', { value: 160, configurable: true })
    Object.defineProperty(list!, 'scrollTop', { value: 40, writable: true, configurable: true })
    await act(async () => {
      list!.dispatchEvent(new Event('scroll', { bubbles: true }))
    })
    expect(column?.querySelectorAll('.q-item')).toHaveLength(4)
  })

  it('小弟区用页签切换「小弟 / 工作」，工作页读 agentHall', async () => {
    const dom = mount()
    await flush()
    const tabs = [...dom.querySelectorAll<HTMLButtonElement>('#crew .crew-tabs button')]
    expect(tabs.map((button) => button.textContent)).toEqual(['小弟', '工作'])
    expect(dom.querySelectorAll('#crew .member')).toHaveLength(2)
    await act(async () => { tabs[1]!.click(); await Promise.resolve() })
    await flush()
    expect(dom.querySelector('#crew .dw-worklog, #crew .dw-worklog-empty')).not.toBeNull()
    expect(dom.querySelectorAll('#crew .member')).toHaveLength(0)
  })

  it('事件队列只查未来 7 天，过去 24 小时已发布的事件不进队列', async () => {
    const calls: Array<{ from: string; to: string }> = []
    const past = new Date(Date.now() - 10 * 60 * 60 * 1_000).toISOString()
    vi.spyOn(eventTradeClient, 'queryMacroReleases').mockImplementation(async (input) => {
      calls.push({ from: input.from, to: input.to })
      return {
      state: 'available', asOf: new Date().toISOString(), from: input.from, to: input.to,
      releases: [{
        releaseKey: 'past|1', title: '美国 · 11 月核心 PCE 年率', countryCode: 'US', isFomc: false,
        scheduledAt: past, timePrecision: 'minute', publishedAt: { state: 'present', value: past, origin: 'source' },
        eligibility: { eligible: true, rule: 'event-watch:us-tier1-12-codes-or-fomc' },
        primaryMeasure: { observationKey: 'o', title: '核心 PCE', actual: { state: 'present', value: 0.2 }, consensus: { state: 'present', value: 0.2 }, previous: { state: 'present', value: 0.1 }, consensusKind: 'vendor', surprise: null, polymarketConsensus: { state: 'not-applicable' } },
        measures: [], branchTemplate: [], threshold: null, polymarketConsensus: { state: 'not-applicable' },
        coverage: 'available', sourceObservedAt: past, asOf: past
      }]
      } as never
    })
    const dom = remount(() => createElement(DragonWorkbenchPageEntry))
    await flush()
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) expect(Date.parse(call.from)).toBeGreaterThanOrEqual(Date.now() - 5_000)
    expect(dom.querySelector('#queue')?.textContent).not.toContain('核心 PCE')
  })

  it('利率决议排定具体时刻后进日程事件队列（不受 7 天窗口限制），待排时刻的不进', async () => {
    const far = new Date(Date.now() + 40 * 24 * 60 * 60 * 1_000)
    far.setUTCMinutes(0, 0, 0)
    const farDay = far.toISOString().slice(0, 10)
    const laterDay = new Date(Date.now() + 60 * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10)
    const fomcRow = (releaseKey: string, scheduledAt: string | undefined, scheduledDate: string) => ({
      releaseKey, title: '美联储议息会议', countryCode: 'US', isFomc: true,
      ...(scheduledAt === undefined ? {} : { scheduledAt }),
      scheduledDate, timePrecision: scheduledAt === undefined ? 'date' : 'minute',
      publishedAt: { state: 'missing' }, eligibility: { eligible: true, rule: 'event-watch:us-tier1-12-codes-or-fomc' },
      primaryMeasure: { observationKey: releaseKey, title: '议息会议', actual: { state: 'missing' }, consensus: { state: 'missing' }, previous: { state: 'missing' }, consensusKind: 'none', surprise: null, polymarketConsensus: { state: 'not-applicable' } },
      measures: [], branchTemplate: [], threshold: null, polymarketConsensus: { state: 'not-applicable' },
      coverage: 'available', sourceObservedAt: scheduledAt ?? scheduledDate, asOf: scheduledAt ?? scheduledDate
    })
    vi.spyOn(eventTradeClient, 'queryMacroReleases').mockImplementation(async (input) => {
      const span = Date.parse(input.to) - Date.parse(input.from)
      const releases = span > 100 * 24 * 60 * 60 * 1_000
        ? [fomcRow('fomc|dated', far.toISOString(), farDay), fomcRow('fomc|date-only', undefined, laterDay)]
        : []
      return { state: 'available', asOf: new Date().toISOString(), from: input.from, to: input.to, releases } as never
    })
    const dom = remount(() => createElement(DragonWorkbenchPageEntry))
    await flush()
    await flush()
    const scheduledRows = [...(dom.querySelector('#queue .q-col')?.querySelectorAll('.q-row') ?? [])]
    expect(scheduledRows).toHaveLength(1)
    expect(scheduledRows[0]?.textContent).toContain('美联储议息会议')
    expect(scheduledRows[0]?.querySelector('time')?.textContent).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/u)
  })

  it('FOMC 轮播卡显示市场定价 / 政策区间 / SEP，不拿数据类的市场预期与前值占位', async () => {
    const day = new Date(Date.now() + 30 * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10)
    vi.spyOn(eventTradeClient, 'queryMacroReleases').mockResolvedValue({
      state: 'available', asOf: new Date().toISOString(), from: new Date().toISOString(), to: new Date(Date.now() + 400 * 24 * 60 * 60 * 1_000).toISOString(),
      releases: [{
        releaseKey: 'fomc|' + day, title: '美联储议息会议', countryCode: 'US', isFomc: true,
        scheduledDate: day, timePrecision: 'date', publishedAt: { state: 'missing' },
        eligibility: { eligible: true, rule: 'event-watch:us-tier1-12-codes-or-fomc' },
        primaryMeasure: { observationKey: 'o', title: '议息会议', actual: { state: 'missing' }, consensus: { state: 'missing' }, previous: { state: 'missing' }, consensusKind: 'none', surprise: null, polymarketConsensus: { state: 'not-applicable' } },
        measures: [], branchTemplate: [], threshold: null, polymarketConsensus: { state: 'not-applicable' },
        coverage: 'available', sourceObservedAt: new Date().toISOString(), asOf: new Date().toISOString()
      }]
    } as never)
    vi.spyOn(policyPathReadingClient, 'read').mockResolvedValue({
      state: 'available', asOf: new Date().toISOString(),
      reading: {
        meetingDate: day, daysUntilMeeting: 30, hasProjectionMaterials: false, phase: { kind: 'normal' },
        probability: { outcome: 'hike-25', value: 0.868 },
        targetRange: { lowerPercent: 3.75, upperPercent: 4 },
        sep: { asOf: '2026-12-09', medianPath: { y2026: 4.1 }, medianCurrentYear: 4.1, sourceUrl: 'https://example.test' },
        staleness: 'live'
      }
    } as never)
    const dom = remount(() => createElement(DragonWorkbenchPageEntry))
    await flush()
    await flush()
    const scen = dom.querySelector('#scen')?.textContent ?? ''
    expect(scen).toContain('市场定价')
    expect(scen).toContain('加息 25bp 86.8%')
    expect(scen).toContain('当前政策区间')
    expect(scen).toContain('3.75–4.00%')
    expect(scen).toContain('SEP 中位')
    expect(scen).toContain('4.1%')
    expect(scen).not.toContain('市场预期')
    expect(scen).not.toContain('前值')
    expect(dom.querySelector('#stageKpis')?.textContent).toContain('美联储议息会议')
  })

  it('旧版留下的 hidden / is-no-scen 在挂载时被清掉，卡片恢复可见', async () => {
    const host = document.createElement('div')
    host.className = 'dragon-wb is-no-scen'
    host.innerHTML = '<section class="panel" id="scen" hidden><div id="scenLive"></div></section>'
    document.body.append(host)
    const target = host.querySelector<HTMLElement>('#scenLive')!
    const localRoot = createRoot(target)
    await act(async () => { localRoot.render(createElement(DragonWorkbenchScenariosLive)); await Promise.resolve() })
    await flush()
    expect(host.querySelector<HTMLElement>('#scen')?.hidden).toBe(false)
    expect(host.classList.contains('is-no-scen')).toBe(false)
    act(() => { localRoot.unmount() })
    host.remove()
  })

  it('情景预案按事件读最新一份：有预案渲染 branches；没有预案的场次不展示；读不到给重试', async () => {
    const plan = {
      state: 'available', asOf,
      record: {
        eventKey: 'bull:e1', eventName: '美国 · 11 月核心 PCE 年率', version: 2,
        generatedAt: '2026-12-25T07:00:00.000Z', runId: 'run-plan-1', snapshot: { id: 'snap-1', sha256: 'b'.repeat(64) },
        plan: {
          schemaVersion: 1, kind: 'plan',
          branches: [
            { id: 'above', match: 'above', label: '高于预期', condition: '≥ +0.2pp', tone: 'high', primary: true, base: false, probability: 30,
              calls: [
                { instrument: 'btc', action: 'sell', allocation: 'less', horizon: '60m', stop: [{ kind: 'price', instrument: 'btc', comparator: 'above', levelRef: '24h-high' }] },
                { instrument: 'eth', action: 'no-op', allocation: null, horizon: null, stop: [] }
              ] },
            { id: 'inline', match: 'inline', label: '符合预期', condition: '−0.2pp ~ +0.2pp', tone: 'mid', primary: false, base: false, probability: 50, calls: [] },
            { id: 'below', match: 'below', label: '低于预期', condition: '≤ −0.2pp', tone: 'low', primary: false, base: false, probability: 20,
              calls: [{ instrument: 'eth', action: 'buy', allocation: 'normal', horizon: '60m', stop: [{ kind: 'price', instrument: 'eth', comparator: 'below', levelRef: '24h-low' }] }] }
          ]
        }
      }
    }
    const queryPlan = vi.spyOn(eventTradeClient, 'queryPlan').mockImplementation(async ({ eventKey }) => (
      eventKey === 'bull:e1' ? plan : { state: 'empty', asOf, eventKey }
    ) as never)
    const dom = mount()
    await flush()
    await flush()
    expect(queryPlan).toHaveBeenCalledWith(expect.objectContaining({ eventKey: 'bull:e1' }))
    const scen = dom.querySelector('#scen')
    expect(scen?.textContent).toContain('预案已写 · 3 条')
    const branches = [...(scen?.querySelectorAll('.branches .branch') ?? [])]
    expect(branches).toHaveLength(3)
    expect(branches[0]?.textContent).toContain('高于预期')
    expect(branches[0]?.textContent).toContain('≥ +0.2pp')
    expect(branches[0]?.textContent).toContain('30%')
    expect(branches[0]?.textContent).toContain('卖出开空 · BTC')
    expect(branches[1]?.querySelector('.br-wait')?.textContent).toContain('不操作 · 等定价')
    expect(branches[2]?.textContent).toContain('买入开多 · ETH')
    // 两场都查了预案；第二场没有预案，不进轮播、不写「预案未写」。
    expect(queryPlan).toHaveBeenCalledWith(expect.objectContaining({ eventKey: 'bull:e2' }))
    expect(scen?.querySelectorAll('.tabs__tab')).toHaveLength(1)
    expect(scen?.textContent).not.toContain('预案未写')
    expect(scen?.querySelector('.scen-idx')?.textContent).toBe('1 / 1')
    // 全部场次都没有预案时卡片保留页头 0 / 0，不写「预案未写」，也不改网格（情景与队列仍并排）。
    queryPlan.mockResolvedValue({ state: 'empty', asOf, eventKey: 'bull:e1' } as never)
    const domEmpty = remount(() => createElement(DragonWorkbenchPageEntry))
    await flush()
    await flush()
    expect(domEmpty.querySelector<HTMLElement>('#scen')?.hidden).toBe(false)
    expect(domEmpty.querySelector('.dragon-wb')?.classList.contains('is-no-scen')).toBe(false)
    expect(domEmpty.querySelector('#scenIdx')?.textContent).toBe('0 / 0')
    expect(domEmpty.querySelector('#scen')?.textContent).not.toContain('预案未写')
    // 读不到不是「没有」：显示读不到与重试。
    queryPlan.mockResolvedValue({ state: 'unavailable', reason: 'not-wired' } as never)
    const dom2 = remount(() => createElement(DragonWorkbenchPageEntry))
    await flush()
    await flush()
    expect(dom2.querySelector('#scen')?.textContent).toContain('预案读不到（not-wired）')
    expect(dom2.querySelector('#scen .now-empty .go')?.textContent).toBe('再试一次')
  })

  it('现在 · 纸面建议读口为空时是紧凑空态（读不到与空态分开）', async () => {
    const dom = mount()
    await flush()
    expect(dom.querySelectorAll('#now article.rec')).toHaveLength(0)
    expect(dom.querySelector('#now .dw-empty-msg')?.textContent).toBe('现在没有未过期的交易建议')
    vi.spyOn(eventTradeClient, 'queryCurrentTrades').mockResolvedValue({ state: 'unavailable', reason: 'not-wired' })
    const dom2 = remount(() => createElement(DragonWorkbenchPageEntry))
    await flush()
    expect(dom2.querySelector('#now .now-empty')?.textContent).toContain('现在拿不到交易建议（not-wired）')
  })

  it('纸面建议无演示数据：真实读口为空时计数 0 条、不渲染任何卡片', async () => {
    const dom = mount()
    await flush()
    expect(dom.querySelectorAll('#now article.rec')).toHaveLength(0)
    expect(dom.querySelector('#nowCount')?.textContent).toBe('0 条')
    expect(dom.querySelector('#now')?.textContent).not.toContain('演示')
  })

  it('现在 · 纸面建议有数据时按读口渲染卡片，点开是平台 SideDrawer 判断详情', async () => {
    vi.spyOn(eventTradeClient, 'queryCurrentTrades').mockResolvedValue({ state: 'available', asOf, items: [item('zodiac-dragon:e1:btc')] })
    vi.spyOn(eventTradeClient, 'queryDetail').mockResolvedValue({ state: 'available', phase: 'open', revision: revision('zodiac-dragon:e1:btc') })
    const dom = mount()
    await flush()
    const card = dom.querySelector<HTMLElement>('#now article.rec')
    expect(card).not.toBeNull()
    expect(card?.textContent).toContain('买入开多 · BTC 现货')
    expect(card?.textContent).toContain('61%')
    await act(async () => { card!.click(); await Promise.resolve(); await Promise.resolve() })
    const drawer = dom.querySelector<HTMLElement>('[data-side-drawer]')
    expect(drawer).not.toBeNull()
    expect(drawer?.textContent).toContain('判断详情')
    expect(drawer?.textContent).toContain('方向概率')
    expect(drawer?.textContent).toContain('还没到期，到期后核对')
    expect(dom.querySelector('.side-drawer__scrim')).not.toBeNull()
    act(() => { drawer!.querySelector<HTMLButtonElement>('.side-drawer__controls button')!.click() })
    expect(dom.querySelector<HTMLElement>('[data-side-drawer]')).toBeNull()
  })

  it('纸面记录与复盘读口有数据时渲染表格行，点开是复盘详情抽屉', async () => {
    const dom = mount()
    await flush()
    const row = dom.querySelector<HTMLElement>('#records tbody tr')
    expect(row).not.toBeNull()
    expect(row?.textContent).toContain('命中')
    await act(async () => { row!.click(); await Promise.resolve(); await Promise.resolve() })
    const drawer = dom.querySelector<HTMLElement>('[data-side-drawer]')
    expect(drawer).not.toBeNull()
    expect(drawer?.textContent).toContain('复盘详情')
    expect(drawer?.textContent).toContain('方向概率')
    expect(drawer?.textContent).toContain('核对')
    act(() => { drawer!.querySelector<HTMLButtonElement>('.side-drawer__controls button')!.click() })
    expect(dom.querySelector<HTMLElement>('[data-side-drawer]')).toBeNull()
  })

  it('首页结论卡读口最多两条并显式「还有 N 条」；空态与读不到分开；不出现队列/定价/证据/记录/复盘', async () => {
    act(() => { root?.render(createElement(EventTradeConclusionCard)) })
    await flush()
    const dom = container!
    expect(dom.querySelectorAll('.et-home-card__row')).toHaveLength(2)
    expect(dom.querySelector('.et-home-card__more')?.textContent).toContain('还有 1 条')
    for (const forbidden of ['事件队列', '定价背景', '证据', '纸面记录', '复盘']) {
      expect(dom.textContent).not.toContain(forbidden)
    }
    vi.spyOn(eventTradeClient, 'queryHomeConclusionCard').mockResolvedValue({ state: 'empty' })
    const emptyDom = remount(() => createElement(EventTradeConclusionCard))
    await flush()
    expect(emptyDom.querySelector('.et-home-card__more')?.textContent).toBe('现在没有未过期的交易建议')
    vi.spyOn(eventTradeClient, 'queryHomeConclusionCard').mockResolvedValue({ state: 'unavailable', reason: 'not-wired' })
    const unavailableDom = remount(() => createElement(EventTradeConclusionCard))
    await flush()
    expect(unavailableDom.textContent).toContain('现在拿不到交易建议（not-wired）')
  })
})

describe('辰龙隐藏页与首页挂载接线', () => {
  it('product.manifest 隐藏页 capabilityId 是 macro-research（不是 event-trade）', () => {
    const manifest = readFileSync(resolve(process.cwd(), 'products/crypto/product.manifest.ts'), 'utf8')
    const block = manifest.slice(manifest.indexOf("id: 'dragon-workbench'"), manifest.indexOf("module: './desktop/pages/dragon-workbench'"))
    expect(block).toContain('hidden: true')
    expect(block).toContain("capabilityId: 'macro-research'")
    expect(block).not.toContain("capabilityId: 'event-trade'")
    const layout = readFileSync(resolve(process.cwd(), 'products/crypto/desktop/pages/intelligence/MarketAnalysisDashboardLayout.tsx'), 'utf8')
    expect(layout).toContain('EventTradeConclusionCard')
    expect(layout).toContain('conclusionHost')
  })

  it('静态示例数据只落在占位数据模块，不进入契约/读口文件', () => {
    const dir = join(process.cwd(), 'capabilities/event-trade/ui/workbench')
    const details = readFileSync(join(dir, 'dragonWorkbenchStaticDetails.ts'), 'utf8')
    expect(details).toContain('静态排版占位数据')
    expect(readFileSync(join(dir, 'dragonWorkbenchStaticHtml.ts'), 'utf8')).toContain('辰龙 · 事件驱动策略师')
  })
})
