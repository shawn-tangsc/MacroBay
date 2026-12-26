// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  registerSettingsHubHost, type SettingsHubOpenRequest
} from '@capabilities/settings-hub/ui'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import type { ExchangeSlotView, RetrospectStateView } from '../../contracts/connectionState'
import type { ExecutionRecord, Trade, TradeHistoryCoverage, UnassignedIncomeEntry } from '../../contracts/tradeLedger'
import type { TradeDetailView, TradeListView } from '../../contracts/tradeRead'
import { RETROSPECT_READ_METHODS } from '../../contracts/methods'
import { PortfolioTrades } from './PortfolioTrades'

const roots: Root[] = []
const disposers: Array<() => void> = []
const READ_AT = '2026-12-23T12:00:00.000Z'

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount())
  for (const dispose of disposers.splice(0)) dispose()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function slotOf(overrides: Partial<ExchangeSlotView> & { exchangeId: string }): ExchangeSlotView {
  const exchangeId = overrides.exchangeId
  const display = exchangeId === 'okx'
    ? { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' }
    : { 'zh-CN': '币安', 'en-US': 'Binance' }
  return {
    displayName: display, connectionId: `${exchangeId}-primary`, status: 'ready', enabled: true,
    hasCredentials: true, credentialFields: [], permissions: [], failureCode: null, writeFlags: [],
    syncPolicy: null, effectivePolicy: 'balanced', tradeSyncEnabled: true, lastTestAt: null,
    lastSuccessAt: null, lastError: null, lastSnapshotAt: null, lastResyncAt: null, lastTradeSyncAt: null, tradeSyncComplete: null, streams: [],
    ...overrides, exchangeId
  }
}

function stateOf(slots: readonly ExchangeSlotView[]): RetrospectStateView {
  return { syncDefaults: { policy: 'balanced' }, slots, readAt: READ_AT }
}

function trade(overrides: Partial<Trade> = {}): Trade {
  const marketKind = overrides.marketKind ?? 'derivative'
  return {
    tradeId: 't1', connectionId: 'binance-primary', exchangeId: 'binance', marketKind,
    accountScope: marketKind === 'spot' ? 'spot' : 'derivative',
    instrumentId: 'binance:BTCUSDT', nativeInstrumentId: 'BTCUSDT', positionSide: 'long',
    direction: 'long', status: 'closed', openedAt: '2026-12-01T00:00:00.000Z',
    closedAt: '2026-12-02T00:00:00.000Z', firstExecutionAt: '2026-12-01T00:00:00.000Z',
    lastExecutionAt: '2026-12-02T00:00:00.000Z',
    quantities: { opened: '1', closed: '1', remaining: '0' }, entryPrice: '100', exitPrice: '110',
    realizedPnl: {
      asset: 'USDT', gross: '10', fees: '0.2', funding: '-0.1', otherIncome: '0', net: '9.7',
      availability: 'available', source: 'reconstructed'
    },
    unrealizedPnl: {
      asset: 'USDT', amount: null, markPrice: null, observedAt: null,
      availability: 'not-applicable', source: null
    },
    reliability: 'confirmed', reconstructionStatus: 'ok', reasonCodes: [], version: 1, latestVersionId: 'v1',
    ...overrides
  }
}

function execution(overrides: Partial<ExecutionRecord> = {}): ExecutionRecord {
  return {
    executionId: 'binance-primary:binance:execution:e1', connectionId: 'binance-primary', exchangeId: 'binance',
    exchangeRecordId: 'e1', rawRecordKey: 'e1', accountScope: 'derivative', marketKind: 'derivative',
    nativeInstrumentId: 'BTCUSDT', instrumentId: 'binance:BTCUSDT', quoteAsset: 'USDT', side: 'buy',
    positionSide: 'long', baseQuantity: '1', nativeQuantity: null, nativeQuantityUnit: null,
    contractSize: null, price: '100', quoteQuantity: null, fee: '0.2', feeAsset: 'USDT', feeType: 'taker',
    realizedPnl: null, realizedPnlAsset: null, occurredAt: '2026-12-01T00:00:00.000Z',
    source: 'rest-backfill', ...overrides
  }
}

function income(overrides: Partial<UnassignedIncomeEntry> = {}): UnassignedIncomeEntry {
  return {
    id: 'binance-primary:binance:income:i1', connectionId: 'binance-primary', exchangeId: 'binance',
    accountScope: 'derivative', marketKind: 'derivative', entryType: 'funding', amount: '-0.5',
    asset: 'USDT', occurredAt: '2026-12-01T03:00:00.000Z', instrumentId: 'binance:BTCUSDT',
    nativeInstrumentId: 'BTCUSDT', reasonCode: 'no-matching-trade', availability: 'available', ...overrides
  }
}

const COVERAGE: TradeHistoryCoverage = {
  connectionId: 'binance-primary', exchangeId: 'binance', marketKind: 'spot',
  earliestAvailableAt: '2026-10-08T00:00:00.000Z', documentedFloorAt: null,
  boundaryKind: 'earliest-returned', olderHistoryUnavailable: false, missingReasons: []
}

function emptyDetail(tradeValue: Trade | null): TradeDetailView {
  return {
    readAt: READ_AT, trade: tradeValue, baseAsset: 'BTC', versions: [], executionLinks: [], incomeLinks: [],
    executions: [], unassignedIncome: [], historyCoverage: [COVERAGE]
  }
}

type ListFixture = Omit<TradeListView, 'baseAssets'> & { baseAssets?: TradeListView['baseAssets'] }

function stub(list: ListFixture, detail?: (tradeId: string) => TradeDetailView): ReturnType<typeof vi.fn> {
  const fullList: TradeListView = { ...list, baseAssets: list.baseAssets ?? [] }
  const invoke = vi.fn(async (_productId: string, method: string, payload?: { tradeId?: string }) => {
    if (method === RETROSPECT_READ_METHODS.listTrades) return fullList
    if (method === RETROSPECT_READ_METHODS.getTradeDetail) {
      return detail === undefined ? emptyDetail(null) : detail(payload?.tradeId ?? '')
    }
    throw new Error(`unexpected method ${method}`)
  })
  vi.stubGlobal('platform', { products: { invoke } })
  return invoke
}

function captureSettings(): SettingsHubOpenRequest[] {
  const requests: SettingsHubOpenRequest[] = []
  const dispose = registerSettingsHubHost((request) => {
    requests.push(request)
    return true
  })
  disposers.push(dispose)
  return requests
}

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function mount(state: RetrospectStateView): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(
      <ShellLanguageProvider language="zh-CN">
        <ShellTimeZoneProvider timeZone="Asia/Shanghai">
          <PortfolioTrades state={state} />
        </ShellTimeZoneProvider>
      </ShellLanguageProvider>
    )
  })
  await flush()
  return host
}

function buttonByText(host: ParentNode, text: string): HTMLButtonElement {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')]
    .find((candidate) => candidate.textContent?.trim() === text)
  if (button === undefined) throw new Error(`button not found: ${text}`)
  return button
}

function selectByLabel(host: ParentNode, label: string): HTMLSelectElement {
  const select = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)
  if (select === null) throw new Error(`select not found: ${label}`)
  return select
}

describe('交易页签（B3-4）', () => {
  it('默认进行中且长期持有现货照常显示、未实现未估值；切到已平仓才按现货/合约分组带条数', async () => {
    const closedSpot = trade({
      tradeId: 'spot-closed', marketKind: 'spot', accountScope: 'spot', status: 'closed',
      openedAt: '2026-10-08T00:00:00.000Z', closedAt: '2026-12-20T00:00:00.000Z'
    })
    const oldClosedSpot = trade({
      tradeId: 'spot-old', marketKind: 'spot', accountScope: 'spot', status: 'closed',
      openedAt: '2026-05-01T00:00:00.000Z', closedAt: '2026-06-01T00:00:00.000Z'
    })
    const closedDerivative = trade({ tradeId: 'deriv-closed', nativeInstrumentId: 'ETHUSDT' })
    const openSpot = trade({
      tradeId: 'spot-open', marketKind: 'spot', accountScope: 'spot', status: 'open',
      openedAt: '2026-10-08T00:00:00.000Z', closedAt: null, lastExecutionAt: '2026-10-08T00:00:00.000Z',
      quantities: { opened: '1', closed: '0', remaining: '1' }, realizedPnl: {
        asset: 'USDT', gross: '0', fees: '0.1', funding: null, otherIncome: '0', net: '-0.1',
        availability: 'available', source: 'reconstructed'
      }
    })
    stub({
      readAt: READ_AT, trades: [closedSpot, oldClosedSpot, closedDerivative, openSpot], unassignedIncome: [],
      historyCoverage: [COVERAGE]
    })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance' })]))
    await flush()
    expect(host.textContent).toContain('合约最近 30 天 · 现货尽量回溯（以交易所可取回为准）')
    // 默认进行中：第一眼就能看到进行中的交易；长期持有现货照常显示、未实现未估值
    expect(host.textContent).toContain('现货1')
    expect(host.textContent).toContain('未估值')
    expect(host.querySelector('.retrospect-trade-row')?.textContent).not.toContain('需核对')
    // 已平仓需读者主动切换
    await act(async () => buttonByText(host, '已平仓').click())
    await flush()
    const groups = [...host.querySelectorAll<HTMLElement>('.retrospect-trade-group')]
    expect(groups.map((group) => group.getAttribute('data-market'))).toEqual(['spot', 'derivative'])
    expect(groups[0]?.querySelector('.retrospect-trade-group__head')?.textContent).toBe('现货2')
    expect(groups[1]?.querySelector('.retrospect-trade-group__head')?.textContent).toBe('合约1')
    // 说明句不再占正文，收进现货分组标题旁的 ⓘ 浮层
    expect(groups[0]?.querySelector('.retrospect-trade-group__note')).toBeNull()
    const noteTrigger = groups[0]?.querySelector<HTMLButtonElement>('.retrospect-trade-group__head button')
    expect(noteTrigger?.getAttribute('aria-label')).toBe('说明')
    await act(async () => noteTrigger!.click())
    await flush()
    expect(document.body.textContent).toContain('现货尽量回溯到交易所可取回的最早记录')
    // 默认全部时间：半年前平仓的长期现货照常列出；主动选 7 天才被过滤
    expect(host.textContent).toContain('2026-06-01')
    const time = selectByLabel(host, '时间范围')
    await act(async () => {
      time.value = '7d'
      time.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await flush()
    expect(host.querySelector('[data-market="spot"] .retrospect-trade-group__head')?.textContent).toBe('现货1')
    await act(async () => {
      time.value = 'all'
      time.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await flush()

  })

  it('需核对：现货早期不可取回与合约窗口跨越各有具名原因、不给盈亏结论；市场筛选分组', async () => {
    const spotGap = trade({
      tradeId: 'spot-gap', marketKind: 'spot', accountScope: 'spot', status: 'needs-review',
      reconstructionStatus: 'needs-review', reliability: 'needs-review', reasonCodes: ['history-window-truncated']
    })
    const windowTrade = trade({
      tradeId: 'window', status: 'needs-review', reconstructionStatus: 'needs-review',
      reliability: 'needs-review', reasonCodes: ['history-window-truncated']
    })
    stub({
      readAt: READ_AT, trades: [spotGap, windowTrade], unassignedIncome: [],
      historyCoverage: [COVERAGE]
    })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance' })]))
    await flush()
    await act(async () => buttonByText(host, '需核对').click())
    await flush()
    expect(host.textContent).toContain('更早的成交无法从交易所取回，这笔交易的历史不完整')
    expect(host.textContent).toContain('交易开始于同步窗口之前，历史不完整')
    expect([...host.querySelectorAll('.retrospect-trade-row')].every((row) =>
      row.textContent?.includes('需核对，暂不显示') ?? false)).toBe(true)
    const market = selectByLabel(host, '市场')
    await act(async () => {
      market.value = 'spot'
      market.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await flush()
    expect([...host.querySelectorAll('.retrospect-trade-group')].map((group) => group.getAttribute('data-market')))
      .toEqual(['spot'])
  })

  it('详情：执行时间线与 OKX 原始张数折算、手续费、归属收入时间；早期缺口说明与只列可取回成交；返回焦点回行', async () => {
    const spotGap = trade({
      tradeId: 'spot-gap', connectionId: 'okx-primary', exchangeId: 'okx',
      marketKind: 'spot', accountScope: 'spot', status: 'needs-review',
      reconstructionStatus: 'needs-review', reliability: 'needs-review', reasonCodes: ['history-window-truncated']
    })
    const executionNear = execution({
      executionId: 'okx-primary:okx:execution:e2', connectionId: 'okx-primary', exchangeId: 'okx',
      side: 'sell', positionSide: 'long', baseQuantity: '0.5', nativeQuantity: '5',
      nativeQuantityUnit: 'contract', contractSize: '0.1', price: '110', fee: '0.1', feeAsset: 'USDT',
      realizedPnl: '1', realizedPnlAsset: 'USDT', occurredAt: '2026-12-02T00:00:00.000Z'
    })
    stub({
      readAt: READ_AT, trades: [spotGap], unassignedIncome: [], historyCoverage: [COVERAGE]
    }, () => ({
      ...emptyDetail({ ...spotGap, exchangeId: 'okx', connectionId: 'okx-primary' }),
      baseAsset: 'ETH',
      executions: [executionNear],
      executionLinks: [{
        tradeId: spotGap.tradeId, executionId: executionNear.executionId, role: 'close',
        baseQuantity: '0.5', price: '110', occurredAt: '2026-12-02T00:00:00.000Z'
      }],
      incomeLinks: [{
        tradeId: spotGap.tradeId, incomeId: 'i1', entryType: 'funding', amount: '0.2',
        asset: 'USDT', occurredAt: '2026-12-02T01:00:00.000Z'
      }],
      unassignedIncome: [income({ connectionId: 'okx-primary', exchangeId: 'okx', id: 'okx-income-1' })]
    } as TradeDetailView))
    const state = stateOf([
      slotOf({
        exchangeId: 'okx', displayName: { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' },
        lastSnapshotAt: '2026-12-22T08:00:00.000Z', lastTradeSyncAt: '2026-12-22T09:00:00.000Z',
        tradeSyncComplete: true
      })
    ])
    const host = await mount(state)
    await flush()
    await act(async () => buttonByText(host, '需核对').click())
    await flush()
    const row = host.querySelector<HTMLButtonElement>('.retrospect-trade-row')!
    await act(async () => row.click())
    await flush()
    expect(host.textContent).toContain('数据截至 2026-12-22 16:00 GMT+8 · 金额单位 USDT')
    expect(host.textContent).not.toContain('数据截至 2026-12-23 20:00')
    expect(host.textContent).toContain('开仓数量1 ETH')
    expect(host.textContent).toContain('数量 0.5 ETH')
    expect(host.textContent).toContain('原始 5 张 × 0.1 ETH/张 = 0.5 ETH')
    expect(host.textContent).toContain('更早的成交无法从交易所取回；这笔交易的成本与盈亏无法完整计算，不给盈亏结论。当前持仓数量仍以「持仓」页为准。')
    expect(host.textContent).toContain('手续费 0.10 USDT')
    expect(host.textContent).toContain('归属到这笔交易的资金费与收入')
    expect(host.textContent).toContain('资金费')
    expect(host.textContent).toContain('需核对，暂不显示')
    // 连接级未归属收入不再出现在单笔详情
    expect(host.textContent).not.toContain('未归属收入')
    expect(document.activeElement?.classList.contains('retrospect-trade-back')).toBe(true)
    expect(host.textContent).not.toContain('+9.7')
    expect(host.textContent).not.toContain('9.7 USDT')
    await act(async () => buttonByText(host, '交易列表').click())
    await flush()
    expect(host.textContent).toContain('现货1')
    const restored = host.querySelector<HTMLButtonElement>('.retrospect-trade-row[data-trade-id="spot-gap"]')
    expect(restored).not.toBeNull()
    expect(document.activeElement).toBe(restored)
  })

  it('一家可用一家交易同步未开启：提示具名原因且只列可用所；全部不可用给状态与去开启聚焦 trade-sync', async () => {
    const binanceTrade = trade({ tradeId: 'b1', status: 'open', closedAt: null })
    const okxTrade = trade({
      tradeId: 'o1', connectionId: 'okx-primary', exchangeId: 'okx', status: 'open', closedAt: null
    })
    stub({
      readAt: READ_AT, trades: [binanceTrade, okxTrade], unassignedIncome: [], historyCoverage: []
    })
    const host = await mount(stateOf([
      slotOf({ exchangeId: 'binance' }),
      slotOf({ exchangeId: 'okx', tradeSyncEnabled: false })
    ]))
    await flush()
    expect(host.textContent).toContain('OKX（欧易）：交易同步未开启。')
    expect([...host.querySelectorAll('.retrospect-trade-row')]).toHaveLength(1)

    const requests = captureSettings()
    const offHost = await mount(stateOf([
      slotOf({ exchangeId: 'binance', tradeSyncEnabled: false })
    ]))
    await flush()
    expect(offHost.textContent).toContain('交易同步未开启')
    expect(offHost.textContent).not.toContain('还没有已平仓的交易')
    await act(async () => buttonByText(offHost, '去开启').click())
    await flush()
    expect(requests.at(-1)).toMatchObject({
      entry: 'module:retrospect', settingId: 'exchange-connections', focusTarget: 'binance-primary:trade-sync'
    })
  })

  it('从未同步：不画成「还没有已平仓的交易」，给未同步态', async () => {
    stub({
      readAt: READ_AT, trades: [], unassignedIncome: [],
      historyCoverage: [{ ...COVERAGE, boundaryKind: 'none', olderHistoryUnavailable: true, missingReasons: ['not-yet-synced'] }]
    })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance' })]))
    await flush()
    expect(host.textContent).toContain('还没有同步交易')
    expect(host.textContent).not.toContain('还没有已平仓的交易。')
  })

  it('未归属收入始终可达：条数、说明、类型/金额/时间/原因；空态不当作读失败', async () => {
    const entry = income()
    stub({
      readAt: READ_AT, trades: [], unassignedIncome: [entry], historyCoverage: []
    })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance', tradeSyncComplete: true })]))
    await flush()
    await act(async () => buttonByText(host, '未归属收入 1').click())
    await flush()
    expect(host.textContent).toContain('1 条')
    expect(host.textContent).not.toContain('已列 1 条')
    expect(host.textContent).not.toContain('交易同步完成前，这里只列已确认的未归属收入')
    expect(host.textContent).toContain('这些收入无法确定只属于哪一笔交易，因此没有计入任何一笔交易的盈亏。')
    expect(host.textContent).toContain('资金费')
    expect(host.textContent).toContain('-0.50 USDT')
    expect(host.textContent).toContain('找不到对应的持仓周期')
    expect(host.textContent).toContain('BTCUSDT')

    stub({
      readAt: READ_AT, trades: [], unassignedIncome: [], historyCoverage: []
    })
    const emptyHost = await mount(stateOf([slotOf({ exchangeId: 'binance', tradeSyncComplete: true })]))
    await flush()
    await act(async () => {
      const buttons = [...emptyHost.querySelectorAll<HTMLButtonElement>('button')]
      buttons.find((button) => button.textContent?.trim() === '未归属收入')?.click()
    })
    await flush()
    expect(emptyHost.textContent).toContain('没有未归属收入。')
  })

  it('回补中未归属收入：顶部入口不带条数；面板列已确认记录并说明之后可能增加', async () => {
    const entry = income()
    stub({ readAt: READ_AT, trades: [], unassignedIncome: [entry], historyCoverage: [] })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance', tradeSyncComplete: false })]))
    await flush()
    expect(host.querySelector('.retrospect-trades__unassigned')?.textContent?.trim()).toBe('未归属收入')
    await act(async () => buttonByText(host, '未归属收入').click())
    await flush()
    expect(host.textContent).toContain('已列 1 条')
    expect(host.textContent).toContain('交易同步完成前，这里只列已确认的未归属收入；之后可能还会增加。')
    expect(host.querySelectorAll('.retrospect-unassigned-row')).toHaveLength(1)
  })

  it('回补中无未归属记录：给同步未完成空态，不显示「没有未归属收入」结论', async () => {
    stub({ readAt: READ_AT, trades: [], unassignedIncome: [], historyCoverage: [] })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance', tradeSyncComplete: false })]))
    await flush()
    await act(async () => buttonByText(host, '未归属收入').click())
    await flush()
    expect(host.textContent).toContain('交易同步还没有完成')
    expect(host.textContent).toContain('交易同步完成后，这里会显示完整的未归属收入。')
    expect(host.textContent).not.toContain('没有未归属收入。')
    expect(host.textContent).not.toContain('这些收入没有归属到任何一笔交易。')
  })

  it('两连接一完成一回补中：入口仍按回补中不带条数', async () => {
    stub({ readAt: READ_AT, trades: [], unassignedIncome: [income()], historyCoverage: [] })
    const host = await mount(stateOf([
      slotOf({ exchangeId: 'binance', tradeSyncComplete: true }),
      slotOf({ exchangeId: 'okx', tradeSyncComplete: false })
    ]))
    await flush()
    expect(host.querySelector('.retrospect-trades__unassigned')?.textContent?.trim()).toBe('未归属收入')
    await act(async () => buttonByText(host, '未归属收入').click())
    await flush()
    expect(host.textContent).toContain('已列 1 条')
    expect(host.textContent).toContain('交易同步完成前，这里只列已确认的未归属收入；之后可能还会增加。')
  })
})
