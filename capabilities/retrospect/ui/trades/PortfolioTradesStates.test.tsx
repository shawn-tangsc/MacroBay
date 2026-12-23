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
import type { Trade, TradeHistoryCoverage, UnassignedIncomeEntry } from '../../contracts/tradeLedger'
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
  const wipe = overrides.hasCredentials ?? true
  return {
    displayName: exchangeId === 'okx'
      ? { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' }
      : { 'zh-CN': '币安', 'en-US': 'Binance' },
    connectionId: wipe ? `${exchangeId}-primary` : null,
    status: 'ready', enabled: true, hasCredentials: true, credentialFields: [], permissions: [],
    failureCode: null, writeFlags: [], syncPolicy: null, effectivePolicy: 'balanced',
    tradeSyncEnabled: true, lastTestAt: null, lastSuccessAt: null, lastError: null,
    lastSnapshotAt: null, lastResyncAt: null, lastTradeSyncAt: null, tradeSyncComplete: null,
    streams: [], ...overrides, exchangeId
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
    reliability: 'confirmed', reconstructionStatus: 'ok', reasonCodes: [], version: 1,
    latestVersionId: 'v1', ...overrides
  }
}

function emptyDetail(tradeValue: Trade | null): TradeDetailView {
  return {
    readAt: READ_AT, trade: tradeValue, baseAsset: 'BTC', versions: [], executionLinks: [],
    incomeLinks: [], executions: [], unassignedIncome: [], historyCoverage: []
  }
}

function listOf(overrides: Partial<TradeListView> = {}): TradeListView {
  return { readAt: READ_AT, trades: [], unassignedIncome: [], historyCoverage: [], baseAssets: [], ...overrides }
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function stubInvoke(handler: (method: string, payload?: unknown) => unknown): ReturnType<typeof vi.fn> {
  const invoke = vi.fn(async (_productId: string, method: string, payload?: unknown) => handler(method, payload))
  vi.stubGlobal('platform', { products: { invoke } })
  return invoke
}

function captureSettings(): SettingsHubOpenRequest[] {
  const requests: SettingsHubOpenRequest[] = []
  const dispose = registerSettingsHubHost((request) => { requests.push(request); return true })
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

const BASE_ASSETS: TradeListView['baseAssets'] = [{
  connectionId: 'binance-primary', exchangeId: 'binance', marketKind: 'spot',
  nativeInstrumentId: 'BTCUSDT', baseAsset: 'BTC'
}]

describe('交易页签状态与修复判据（B3-4）', () => {
  it('列表读失败给错误态并可重试成功', async () => {
    let fail = true
    stubInvoke((method) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) {
        if (fail) { fail = false; throw new Error('boom') }
        return listOf({ trades: [trade({ status: 'open', closedAt: null })] })
      }
      throw new Error(`unexpected ${method}`)
    })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance', tradeSyncComplete: true })]))
    await flush()
    expect(host.textContent).toContain('读取失败')
    await act(async () => buttonByText(host, '重试').click())
    await flush()
    expect(host.querySelectorAll('.retrospect-trade-row')).toHaveLength(1)
  })

  it('详情读失败给错误态，可返回列表也可重试成功', async () => {
    let fail = true
    const item = trade({ tradeId: 'a1', status: 'open', closedAt: null })
    stubInvoke((method) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) return listOf({ trades: [item] })
      if (method === RETROSPECT_READ_METHODS.getTradeDetail) {
        if (fail) { fail = false; throw new Error('detail failed') }
        return emptyDetail(item)
      }
      throw new Error(`unexpected ${method}`)
    })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance', tradeSyncComplete: true })]))
    await flush()
    await act(async () => host.querySelector<HTMLButtonElement>('.retrospect-trade-row')!.click())
    await flush()
    expect(host.textContent).toContain('读取失败')
    expect(host.querySelector('.retrospect-trade-back')).not.toBeNull()
    await act(async () => buttonByText(host, '重试').click())
    await flush()
    expect(host.querySelector('.retrospect-trade-detail__head h3')?.textContent).toBe('BTCUSDT')
    await act(async () => buttonByText(host, '交易列表').click())
    await flush()
    expect(host.querySelectorAll('.retrospect-trade-row')).toHaveLength(1)
  })

  it('全部不可用按交易所分块，失败/权限不足/停用/清除的「去配置」按 N2-4 指向连接而非 trade-sync', async () => {
    const requests = captureSettings()
    const states = [
      {
        slot: slotOf({ exchangeId: 'binance', status: 'failed', failureCode: 'permission-insufficient' }),
        title: '只读权限不足'
      },
      {
        slot: slotOf({ exchangeId: 'binance', enabled: false }),
        title: '连接已停用'
      },
      {
        slot: slotOf({
          exchangeId: 'binance', connectionId: 'binance-primary', hasCredentials: false,
          enabled: false, status: 'disabled'
        }),
        title: '凭证已清除'
      }
    ]
    for (const item of states) {
      stubInvoke((method) => {
        if (method === RETROSPECT_READ_METHODS.listTrades) return listOf()
        throw new Error(`unexpected ${method}`)
      })
      const host = await mount(stateOf([item.slot]))
      await flush()
      expect(host.textContent).toContain(item.title)
      await act(async () => buttonByText(host, '去配置').click())
      await flush()
      expect(requests.at(-1)).toMatchObject({ focusTarget: 'binance-primary' })
      expect(requests.at(-1)?.focusTarget).not.toContain(':trade-sync')
    }
    stubInvoke((method) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) return listOf()
      throw new Error(`unexpected ${method}`)
    })
    const host = await mount(stateOf([
      slotOf({ exchangeId: 'binance', status: 'failed', failureCode: 'permission-insufficient' }),
      slotOf({ exchangeId: 'okx', enabled: false })
    ]))
    await flush()
    expect(host.querySelectorAll('.retrospect-trade-slot')).toHaveLength(2)
  })

  it('列表「更新于」用 lastTradeSyncAt（不是只在手动重同步更新的 lastResyncAt）', async () => {
    stubInvoke((method) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) return listOf({ trades: [trade()] })
      throw new Error(`unexpected ${method}`)
    })
    const host = await mount(stateOf([slotOf({
      exchangeId: 'binance', lastTradeSyncAt: '2026-12-22T09:00:00.000Z',
      lastResyncAt: '2026-12-20T09:00:00.000Z', tradeSyncComplete: true
    })]))
    await flush()
    expect(host.textContent).toContain('币安 更新于 2026-12-22 17:00 GMT+8')
    expect(host.textContent).not.toContain('2026-12-20')
  })

  it('详情慢请求失效：A 未回→返回并打开 B→B 先回、A 后回→只显示 B', async () => {
    const tradeA = trade({ tradeId: 'a', nativeInstrumentId: 'AAA', status: 'open', closedAt: null })
    const tradeB = trade({ tradeId: 'b', nativeInstrumentId: 'BBB', status: 'open', closedAt: null })
    const pending = new Map<string, ReturnType<typeof deferred<TradeDetailView>>>()
    stubInvoke((method, payload) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) return listOf({ trades: [tradeA, tradeB] })
      if (method === RETROSPECT_READ_METHODS.getTradeDetail) {
        const id = (payload as { tradeId: string }).tradeId
        const entry = deferred<TradeDetailView>()
        pending.set(id, entry)
        return entry.promise
      }
      throw new Error(`unexpected ${method}`)
    })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance', tradeSyncComplete: true })]))
    await flush()
    await act(async () => host.querySelector<HTMLButtonElement>('[data-trade-id="a"]')!.click())
    await flush()
    await act(async () => buttonByText(host, '交易列表').click())
    await flush()
    await act(async () => host.querySelector<HTMLButtonElement>('[data-trade-id="b"]')!.click())
    await flush()
    await act(async () => { pending.get('b')!.resolve(emptyDetail(tradeB)) })
    await flush()
    expect(host.querySelector('.retrospect-trade-detail__head h3')?.textContent).toBe('BBB')
    await act(async () => { pending.get('a')!.resolve(emptyDetail(tradeA)) })
    await flush()
    expect(host.querySelector('.retrospect-trade-detail__head h3')?.textContent).toBe('BBB')
  })

  it('同步未完成且无任何交易时不显示状态空态；全部完成才允许状态空态', async () => {
    stubInvoke((method) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) return listOf()
      throw new Error(`unexpected ${method}`)
    })
    const incomplete = await mount(stateOf([slotOf({
      exchangeId: 'binance', lastTradeSyncAt: '2026-12-22T09:00:00.000Z', tradeSyncComplete: false
    })]))
    await flush()
    expect(incomplete.textContent).toContain('交易同步还没有完成')
    expect(incomplete.textContent).not.toContain('当前没有进行中的交易。')

    const complete = await mount(stateOf([slotOf({
      exchangeId: 'binance', lastTradeSyncAt: '2026-12-22T09:00:00.000Z', tradeSyncComplete: true
    })]))
    await flush()
    expect(complete.textContent).toContain('当前没有进行中的交易。')
    expect(complete.textContent).toContain('当前同步范围内没有交易记录。')
    expect(complete.textContent).not.toContain('交易同步还没有完成')
  })

  it('状态空态说明其他状态还有交易（含笔数）；所有状态都为 0 时说明同步范围内没有记录', async () => {
    const closed = trade({ tradeId: 'c1', status: 'closed' })
    const closed2 = trade({ tradeId: 'c2', status: 'closed' })
    const review = trade({
      tradeId: 'r1', status: 'needs-review', reconstructionStatus: 'needs-review', reliability: 'needs-review',
      reasonCodes: ['history-window-truncated']
    })
    stubInvoke((method) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) return listOf({ trades: [closed, closed2, review] })
      throw new Error(`unexpected ${method}`)
    })
    const other = await mount(stateOf([slotOf({
      exchangeId: 'binance', lastTradeSyncAt: '2026-12-22T09:00:00.000Z', tradeSyncComplete: true
    })]))
    await flush()
    expect(other.textContent).toContain('当前没有进行中的交易。')
    expect(other.textContent).toContain('其他状态还有交易：已平仓 2 笔、需核对 1 笔。可切换上方状态查看。')
    expect(other.textContent).not.toContain('当前筛选下没有可显示的记录。')
    expect(other.textContent).not.toContain('当前同步范围内没有交易记录。')
    // 切到已平仓能看到记录；状态分段按钮本身不带条数
    expect(buttonByText(other, '已平仓').textContent?.trim()).toBe('已平仓')
    await act(async () => buttonByText(other, '已平仓').click())
    await flush()
    expect(other.querySelectorAll('.retrospect-trade-row')).toHaveLength(2)
  })

  it('有交易但被市场筛选掉且同步未完成时，显示筛选空态 + 清除筛选，不显示同步未完成', async () => {
    const item = trade({
      tradeId: 'hidden-by-market', status: 'open', closedAt: null, marketKind: 'derivative'
    })
    stubInvoke((method) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) return listOf({ trades: [item] })
      throw new Error(`unexpected ${method}`)
    })
    const host = await mount(stateOf([slotOf({
      exchangeId: 'binance', lastTradeSyncAt: '2026-12-22T09:00:00.000Z', tradeSyncComplete: false
    })]))
    await flush()
    expect(host.querySelectorAll('.retrospect-trade-row')).toHaveLength(1)
    const market = host.querySelector<HTMLSelectElement>('select[aria-label="市场"]')!
    await act(async () => {
      market.value = 'spot'
      market.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await flush()
    expect(host.textContent).toContain('没有符合筛选的交易。')
    expect(host.textContent).not.toContain('交易同步还没有完成')
    expect([...host.querySelectorAll('button')].some((button) => button.textContent?.trim() === '清除筛选')).toBe(true)
  })

  it('交易所筛选只在两家可用且各有交易时出现；仅一方有交易不显示', async () => {
    const binanceTrade = trade({ tradeId: 'b1', status: 'open', closedAt: null })
    const okxTrade = trade({
      tradeId: 'o1', connectionId: 'okx-primary', exchangeId: 'okx', status: 'open', closedAt: null
    })
    const slots = [
      slotOf({ exchangeId: 'binance', tradeSyncComplete: true }),
      slotOf({ exchangeId: 'okx', tradeSyncComplete: true })
    ]
    stubInvoke((method) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) return listOf({ trades: [binanceTrade, okxTrade] })
      throw new Error(`unexpected ${method}`)
    })
    const both = await mount(stateOf(slots))
    await flush()
    expect(both.querySelector('select[aria-label="交易所"]')).not.toBeNull()

    stubInvoke((method) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) return listOf({ trades: [binanceTrade] })
      throw new Error(`unexpected ${method}`)
    })
    const one = await mount(stateOf(slots))
    await flush()
    expect(one.querySelector('select[aria-label="交易所"]')).toBeNull()
  })

  it('缺失字段统一显示「不可用」和原因，不再出现「未知」；行上剩余数量带币种单位', async () => {
    const missing = trade({
      tradeId: 'm1', marketKind: 'spot', accountScope: 'spot', status: 'open', openedAt: '2026-12-01T00:00:00.000Z',
      closedAt: null, direction: 'unknown', entryPrice: null, exitPrice: null,
      quantities: { opened: '1', closed: '0', remaining: '1' },
      realizedPnl: {
        asset: null, gross: null, fees: null, funding: null, otherIncome: null, net: null,
        availability: 'unavailable', source: null
      },
      reasonCodes: ['missing-field']
    })
    const openTrade = trade({
      tradeId: 'u1', marketKind: 'spot', accountScope: 'spot', status: 'open', openedAt: '2026-12-01T00:00:00.000Z',
      closedAt: null, quantities: { opened: '1', closed: '0', remaining: '1' }
    })
    stubInvoke((method, payload) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) {
        return listOf({ trades: [missing, openTrade], baseAssets: BASE_ASSETS })
      }
      if (method === RETROSPECT_READ_METHODS.getTradeDetail) {
        return {
          ...emptyDetail(missing), baseAsset: null,
          executions: [{
            executionId: 'binance-primary:binance:execution:e1', connectionId: 'binance-primary',
            exchangeId: 'binance', exchangeRecordId: 'e1', rawRecordKey: 'e1', accountScope: 'spot',
            marketKind: 'spot', nativeInstrumentId: 'BTCUSDT', instrumentId: 'binance:BTCUSDT',
            quoteAsset: 'USDT', side: 'unknown', positionSide: 'long', baseQuantity: null,
            nativeQuantity: null, nativeQuantityUnit: null, contractSize: null, price: null,
            quoteQuantity: null, fee: null, feeAsset: null, feeType: 'unknown', realizedPnl: null,
            realizedPnlAsset: null, occurredAt: '2026-12-01T00:00:00.000Z', source: 'rest-backfill'
          }]
        }
      }
      throw new Error(`unexpected ${method}`)
    })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance', tradeSyncComplete: true })]))
    await flush()
    await act(async () => buttonByText(host, '进行中').click())
    await flush()
    const rows = [...host.querySelectorAll('.retrospect-trade-row')]
    const missingRow = rows.find((row) => row.getAttribute('data-trade-id') === 'm1')!
    const unitRow = rows.find((row) => row.getAttribute('data-trade-id') === 'u1')!
    expect(missingRow.textContent).toContain('不可用')
    expect(missingRow.textContent).toContain('部分字段缺失')
    expect(missingRow.textContent).not.toContain('未知')
    expect(unitRow.textContent).toContain('剩余 1 BTC')
    expect(host.textContent).not.toContain('未知')

    await act(async () => host.querySelector<HTMLButtonElement>('[data-trade-id="m1"]')!.click())
    await flush()
    expect(host.textContent).toContain('不可用')
    expect(host.textContent).toContain('部分字段缺失')
    expect(host.textContent).not.toContain('未知')
    expect(host.textContent).not.toContain('方向未知')
  })

  it('列表行「已实现」显示毛额（10）而不是净额（9.7），费用/资金费分项照旧；详情显示净额', async () => {
    const item = trade({
      tradeId: 'gross', status: 'open', closedAt: null, realizedPnl: {
        asset: 'USDT', gross: '10', fees: '0.2', funding: '-0.1', otherIncome: '0',
        net: '9.7', availability: 'available', source: 'reconstructed'
      }
    })
    stubInvoke((method) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) return listOf({ trades: [item] })
      if (method === RETROSPECT_READ_METHODS.getTradeDetail) return emptyDetail(item)
      throw new Error(`unexpected ${method}`)
    })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance', tradeSyncComplete: true })]))
    await flush()
    const row = host.querySelector('.retrospect-trade-row')!
    expect(row.textContent).toContain('+10.00 USDT')
    expect(row.textContent).not.toContain('9.7')
    expect(row.textContent).toContain('手续费 0.20')
    expect(row.textContent).toContain('资金费 -0.10')
    await act(async () => host.querySelector<HTMLButtonElement>('.retrospect-trade-row')!.click())
    await flush()
    expect(host.textContent).toContain('已实现净额')
    expect(host.textContent).toContain('+9.70 USDT')
  })

  it('进行中详情不渲染平仓/持仓时长/平仓数量/平均平仓价（不适用非缺失）；已平仓缺失才显示不可用+原因', async () => {
    const openTrade = trade({
      tradeId: 'open-detail', status: 'open', closedAt: null, exitPrice: null,
      quantities: { opened: '1', closed: null, remaining: '1' },
      unrealizedPnl: { asset: 'USDT', amount: '1', markPrice: '101', observedAt: '2026-12-23T00:00:00.000Z', availability: 'available', source: 'computed-from-mark' }
    })
    const closedMissing = trade({
      tradeId: 'closed-missing', exitPrice: null, reasonCodes: ['missing-field'],
      quantities: { opened: '1', closed: null, remaining: '0' }
    })
    stubInvoke((method, payload) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) {
        return listOf({ trades: [openTrade, closedMissing] })
      }
      if (method === RETROSPECT_READ_METHODS.getTradeDetail) {
        const id = (payload as { tradeId: string }).tradeId
        return emptyDetail(id === 'open-detail' ? openTrade : closedMissing)
      }
      throw new Error(`unexpected ${method}`)
    })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance', tradeSyncComplete: true })]))
    await flush()
    await act(async () => buttonByText(host, '进行中').click())
    await flush()
    await act(async () => host.querySelector<HTMLButtonElement>('[data-trade-id="open-detail"]')!.click())
    await flush()
    expect(host.textContent).not.toContain('平仓数量')
    expect(host.textContent).not.toContain('平均平仓价')
    expect(host.textContent).not.toContain('持仓时长')
    expect(host.textContent).not.toContain('平仓2026')
    await act(async () => buttonByText(host, '交易列表').click())
    await flush()
    await act(async () => buttonByText(host, '已平仓').click())
    await flush()
    await act(async () => host.querySelector<HTMLButtonElement>('[data-trade-id="closed-missing"]')!.click())
    await flush()
    expect(host.textContent).toContain('平仓数量')
    expect(host.textContent).toContain('平均平仓价')
    expect(host.textContent).toContain('部分字段缺失')
    expect(host.textContent).toContain('不可用')
  })

  it('详情 trade=null 用 StateView 错误态与产品文案，不用普通段落', async () => {
    const item = trade({ tradeId: 'gone', status: 'open', closedAt: null })
    stubInvoke((method) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) return listOf({ trades: [item] })
      if (method === RETROSPECT_READ_METHODS.getTradeDetail) return emptyDetail(null)
      throw new Error(`unexpected ${method}`)
    })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance', tradeSyncComplete: true })]))
    await flush()
    await act(async () => host.querySelector<HTMLButtonElement>('.retrospect-trade-row')!.click())
    await flush()
    expect(host.textContent).toContain('交易不存在或暂不可用')
    expect(host.querySelector('[data-reason-source]')).not.toBeNull()
    expect(host.querySelector('.retrospect-trade-back')).not.toBeNull()
  })

  it('进入未归属收入焦点移入返回按钮，返回后焦点回未归属收入入口', async () => {
    const entry: UnassignedIncomeEntry = {
      id: 'i1', connectionId: 'binance-primary', exchangeId: 'binance', accountScope: 'derivative',
      marketKind: 'derivative', entryType: 'funding', amount: '-0.5', asset: 'USDT',
      occurredAt: '2026-12-01T03:00:00.000Z', instrumentId: null, nativeInstrumentId: null,
      reasonCode: 'no-matching-trade', availability: 'available'
    }
    stubInvoke((method) => {
      if (method === RETROSPECT_READ_METHODS.listTrades) return listOf({ unassignedIncome: [entry] })
      throw new Error(`unexpected ${method}`)
    })
    const host = await mount(stateOf([slotOf({ exchangeId: 'binance', tradeSyncComplete: true })]))
    await flush()
    await act(async () => buttonByText(host, '未归属收入 1').click())
    await flush()
    expect(document.activeElement?.classList.contains('retrospect-trade-back')).toBe(true)
    await act(async () => buttonByText(host, '交易列表').click())
    await flush()
    expect(document.activeElement?.classList.contains('retrospect-trades__unassigned')).toBe(true)
  })
})
