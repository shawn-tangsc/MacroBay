// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  registerSettingsHubHost,
  type SettingsHubOpenRequest
} from '@capabilities/settings-hub/ui'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import type { ExchangeSlotView, RetrospectStateView } from '../../contracts/connectionState'
import type { PortfolioConnectionView, PortfolioOverview, PortfolioSnapshotView } from '../../contracts/portfolioSnapshot'
import { RETROSPECT_READ_METHODS } from '../../contracts/methods'
import { buildPortfolioOverview } from '../../domain/portfolioOverview'
import * as retrospectUi from '../index'
import { PortfolioDrawer } from '../index'

const roots: Root[] = []
const disposers: Array<() => void> = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount())
  for (const dispose of disposers.splice(0)) dispose()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const READ_AT = '2026-12-23T02:00:00.000Z'

function slotOf(overrides: Readonly<Partial<ExchangeSlotView>> & Readonly<{ exchangeId: string }>): ExchangeSlotView {
  const hasCredentials = overrides.hasCredentials ?? false
  const exchangeId = overrides.exchangeId
  return {
    displayName: exchangeId === 'okx'
      ? { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' }
      : { 'zh-CN': '币安', 'en-US': 'Binance' },
    connectionId: hasCredentials ? `${exchangeId}-primary` : null,
    status: hasCredentials ? 'ready' : 'not-configured',
    enabled: false,
    hasCredentials,
    credentialFields: [],
    permissions: [],
    failureCode: null,
    writeFlags: [],
    syncPolicy: null,
    effectivePolicy: 'balanced',
    tradeSyncEnabled: false,
    lastTestAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastSnapshotAt: null,
    lastResyncAt: null, lastTradeSyncAt: null, tradeSyncComplete: null,
    streams: [],
    ...overrides,
    exchangeId
  }
}

function stateOf(slots: readonly ExchangeSlotView[]): RetrospectStateView {
  return { syncDefaults: { policy: 'balanced' }, slots, readAt: READ_AT }
}

function emptyOverview(): PortfolioOverview {
  const total = (caliber: PortfolioOverview['derivativeEquity']['caliber']) => ({
    label: 'total' as const, caliber, unit: 'USDT', total: null,
    availability: 'unavailable' as const, components: [], missingReasons: []
  })
  return {
    derivativeEquity: total('derivative-equity'),
    derivativeUnrealizedPnl: total('derivative-unrealized-pnl'),
    spotCoverage: { coinCount: null, rowCount: null, availability: 'unavailable', missingReasons: [] },
    excludedSources: []
  }
}

function overviewFor(
  state: RetrospectStateView,
  connections: readonly PortfolioConnectionView[]
): PortfolioOverview {
  return buildPortfolioOverview({
    slots: state.slots.map((slot) => ({
      connectionId: slot.connectionId,
      exchangeId: slot.exchangeId,
      displayName: slot.displayName,
      configured: slot.hasCredentials && slot.connectionId !== null,
      enabled: slot.enabled,
      status: slot.status,
      failureCode: slot.failureCode,
      effectivePolicy: slot.effectivePolicy,
      lastErrorCode: slot.lastError?.code ?? null
    })),
    connections
  })
}

function snapshotOfState(state: RetrospectStateView): PortfolioSnapshotView {
  const connections: PortfolioConnectionView[] = state.slots
    .filter((slot) => slot.hasCredentials && slot.connectionId !== null)
    .map((slot) => ({
      connectionId: slot.connectionId!,
      exchangeId: slot.exchangeId,
      displayName: slot.displayName,
      observedAt: null,
      fetchedAt: null,
      freshness: 'unknown',
      availability: 'never-synced',
      snapshotStatus: null,
      accounts: [],
      missingReasons: ['not-yet-synced'],
      lastErrorCode: null,
      historical: false
    }))
  return { readAt: state.readAt, connections, coinGroups: [], unmapped: [], unsupported: [], overview: emptyOverview() }
}

function stubGetState(
  state: RetrospectStateView | (() => Promise<RetrospectStateView>),
  snapshot?: PortfolioSnapshotView | (() => Promise<PortfolioSnapshotView>)
): { calls: string[] } {
  const calls: string[] = []
  const fallback = typeof state === 'function'
    ? { readAt: READ_AT, connections: [], coinGroups: [], unmapped: [], unsupported: [] }
    : snapshotOfState(state)
  vi.stubGlobal('platform', {
    products: {
      invoke: vi.fn(async (_productId: string, method: string) => {
        calls.push(method)
        if (method === RETROSPECT_READ_METHODS.getState) return typeof state === 'function' ? state() : state
        if (method === RETROSPECT_READ_METHODS.getPortfolioSnapshot) {
          if (snapshot === undefined) return fallback
          return typeof snapshot === 'function' ? snapshot() : snapshot
        }
        if (method === RETROSPECT_READ_METHODS.listTrades) {
          return { readAt: READ_AT, trades: [], unassignedIncome: [], historyCoverage: [], baseAssets: [] }
        }
        if (method === RETROSPECT_READ_METHODS.getTradeDetail) {
          return { readAt: READ_AT, trade: null, baseAsset: null, versions: [], executionLinks: [], incomeLinks: [], executions: [], unassignedIncome: [], historyCoverage: [] }
        }
        throw new Error(`unexpected method ${method}`)
      })
    }
  })
  return { calls }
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

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timeout')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  }
}

async function mount(element: React.ReactElement): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(
      <ShellLanguageProvider language="zh-CN">
        <ShellTimeZoneProvider timeZone="Asia/Shanghai">
          {element}
        </ShellTimeZoneProvider>
      </ShellLanguageProvider>
    )
  })
  return host
}

function buttonByText(host: ParentNode, text: string): HTMLButtonElement {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')]
    .find((candidate) => candidate.textContent?.trim() === text)
  if (button === undefined) throw new Error(`button not found: ${text}`)
  return button
}

describe('午马驾驶舱抽屉（首页节点 / 殿里 / 顶部按钮同一只）', () => {
  it('无连接：抽屉显示首次空态，不自动跳设置；CTA 走 N2 helper 定位首个未配置连接；可见标题为 h2', async () => {
    const state = stateOf([slotOf({ exchangeId: 'binance' }), slotOf({ exchangeId: 'okx' })])
    stubGetState(state)
    const requests = captureSettings()
    const host = await mount(<PortfolioDrawer onClose={() => undefined} />)
    await waitFor(() => host.textContent?.includes('还没有连接交易所账户。') ?? false)
    expect(requests).toHaveLength(0)
    expect(host.querySelector('h2')?.textContent).toBe('午马 · 持仓复盘')
    expect(host.querySelector('h1')).toBeNull()
    expect(host.querySelector('[data-side-drawer]')).not.toBeNull()
    // B2-20：驾驶舱抽屉在内容区内从右向左滑入；宽度不传 widthPx，由平台默认 520 与 100% clamp 决定。
    const drawer = host.querySelector<HTMLElement>('[data-side-drawer]')!
    expect(drawer.getAttribute('data-placement')).toBe('right')
    expect(drawer.style.getPropertyValue('--side-drawer-width')).toBe('')
    expect(host.querySelector('[aria-label="关闭抽屉"]')).not.toBeNull()
    expect(host.textContent).toContain('只读账户 · 未连接')
    expect(host.textContent).toContain('连接后，这里会显示你的持仓、交易和复盘。')
    expect(host.textContent).toContain('只读连接 · 不会下单、撤单或转账')
    expect(host.textContent).not.toContain('当前没有持仓。')
    expect(host.textContent).not.toContain('BTC')
    expect(host.textContent).not.toContain('0.00')
    await act(async () => buttonByText(host, '连接交易所账户').click())
    expect(requests).toEqual([{ entry: 'module:retrospect', settingId: 'exchange-connections', focusTarget: 'binance' }])
  })

  it('已配置未同步：显示未同步态，不写 0/示例；齿轮按钮去设置面并定位已配置连接', async () => {
    const state = stateOf([
      slotOf({ exchangeId: 'binance' }),
      slotOf({ exchangeId: 'okx', hasCredentials: true, status: 'ready', enabled: true })
    ])
    stubGetState(state)
    const requests = captureSettings()
    const host = await mount(<PortfolioDrawer onClose={() => undefined} />)
    await waitFor(() => host.textContent?.includes('还没有成功同步') ?? false)
    expect(host.textContent).toContain('只读账户 · OKX（欧易）')
    expect(host.textContent).toContain('配置好连接并启用后，同步一次账户数据，这里会显示持仓。')
    expect(host.textContent).not.toContain('当前没有持仓。')
    expect(host.textContent).not.toContain('BTC')
    expect(host.textContent).not.toContain('0.00')
    const gear = host.querySelector<HTMLButtonElement>('button[aria-label="交易所账户与同步"]')!
    await act(async () => gear.click())
    expect(requests).toEqual([{
      entry: 'module:retrospect',
      settingId: 'exchange-connections',
      focusTarget: 'okx-primary'
    }])
  })

  it('关闭回调生效；隐藏页已退役：ui 入口不再导出 PortfolioPage，抽屉是唯一外壳', async () => {
    expect('PortfolioPage' in retrospectUi).toBe(false)
    expect('PortfolioDrawer' in retrospectUi).toBe(true)
    expect('PortfolioContent' in retrospectUi).toBe(true)
    const state = stateOf([slotOf({ exchangeId: 'binance' })])
    stubGetState(state)
    const requests = captureSettings()
    const onClose = vi.fn()
    const host = await mount(<PortfolioDrawer onClose={onClose} />)
    await waitFor(() => host.textContent?.includes('还没有连接交易所账户。') ?? false)
    expect(host.querySelector('.retrospect-portfolio__content')).not.toBeNull()
    expect(requests).toHaveLength(0)
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="关闭抽屉"]')!.click())
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('读取连接状态失败：错误态可重试，不画成无连接空态', async () => {
    let attempts = 0
    const state = stateOf([slotOf({ exchangeId: 'binance' }), slotOf({ exchangeId: 'okx' })])
    stubGetState(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('state unreadable')
      return state
    })
    const host = await mount(<PortfolioDrawer onClose={() => undefined} />)
    await waitFor(() => host.querySelector('[data-state="error"]') !== null)
    expect(host.textContent).not.toContain('还没有连接交易所账户。')
    await act(async () => buttonByText(host, '重试').click())
    await flush()
    await waitFor(() => host.textContent?.includes('还没有连接交易所账户。') ?? false)
    expect(attempts).toBe(2)
  })

  it('按交易所视图：摘要指标、现货行、OKX 两钱包合计、合约行与不支持/未映射分桶都来自快照', async () => {
    const state = stateOf([
      slotOf({ exchangeId: 'binance', hasCredentials: true, status: 'ready', enabled: true, connectionId: 'binance-primary' }),
      slotOf({ exchangeId: 'okx', hasCredentials: true, status: 'ready', enabled: true, connectionId: 'okx-primary' })
    ])
    const snapshot: PortfolioSnapshotView = {
      readAt: READ_AT,
      overview: emptyOverview(),
      connections: [
        {
          connectionId: 'binance-primary', exchangeId: 'binance', displayName: { 'zh-CN': '币安', 'en-US': 'Binance' },
          observedAt: READ_AT, fetchedAt: READ_AT, freshness: 'fresh', availability: 'fresh', snapshotStatus: 'complete',
          missingReasons: [], lastErrorCode: null, historical: false,
          accounts: [
            {
              accountScope: 'spot', kind: 'balances', status: 'ok', missingReasons: [],
              balances: [{ asset: 'BTC', nativeInstrumentId: 'BTCUSDT', free: '0.2', locked: '0', total: '0.2', valuation: null, valuationAvailability: 'unavailable' }]
            },
            {
              accountScope: 'derivative', kind: 'positions', status: 'ok', missingReasons: [],
              summary: { equity: '6284.73', equityAsset: 'USDT', unrealizedPnl: '58.87' },
              positions: [{
                instrumentId: 'ETHUSDT', nativeInstrumentId: 'ETHUSDT', positionSide: 'long', quantity: '1.5', quantityUnit: 'base',
                nativeQuantity: '1.5', nativeQuantityUnit: 'base', baseAsset: 'ETH', quoteAsset: 'USDT', settlementAsset: 'USDT',
                contractSize: '1', entryPrice: '3000', markPrice: '3100', liquidationPrice: '2500', notional: '4650',
                initialMargin: '310', unrealizedPnl: '150', leverage: '10', marginAsset: 'USDT',
                availability: 'available', missingReasons: []
              }]
            }
          ]
        },
        {
          connectionId: 'okx-primary', exchangeId: 'okx', displayName: { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' },
          observedAt: READ_AT, fetchedAt: READ_AT, freshness: 'fresh', availability: 'fresh', snapshotStatus: 'complete',
          missingReasons: [], lastErrorCode: null, historical: false,
          accounts: [
            {
              accountScope: 'spot', wallet: 'trading', kind: 'balances', status: 'ok', missingReasons: [],
              balances: [{ asset: 'BTC', nativeInstrumentId: 'BTC-USDT', free: '0.1432', locked: '0', total: '0.1432', valuation: null, valuationAvailability: 'unavailable' }]
            },
            {
              accountScope: 'spot', wallet: 'funding', kind: 'balances', status: 'ok', missingReasons: [],
              balances: [{ asset: 'BTC', nativeInstrumentId: 'BTC-USDT', free: '0.04', locked: '0', total: '0.04', valuation: null, valuationAvailability: 'unavailable' }]
            }
          ]
        }
      ],
      coinGroups: [],
      unmapped: [],
      unsupported: [{
        exchangeId: 'binance', connectionId: 'binance-primary', nativeInstrumentId: 'BTCUSD_PERP', accountScope: 'coin-m',
        side: 'long', nativeQuantity: '2', nativeQuantityUnit: 'contract', markPrice: '60000', unrealizedPnl: '10', missingReasons: ['unsupported-market']
      }]
    }
    stubGetState(state, snapshot)
    const host = await mount(<PortfolioDrawer onClose={() => undefined} />)
    await waitFor(() => host.textContent?.includes('合约权益（USDT）') ?? false)
    expect(host.querySelectorAll('.retrospect-pos-ex-head [data-card-status-light]')).toHaveLength(2)
    expect(host.textContent).toContain('6,284.73')
    expect(host.textContent).toContain('58.87 USDT')
    expect(host.textContent).toContain('BTCUSDT')
    expect(host.textContent).toContain('0.2 BTC')
    expect(host.textContent).toContain('交易账户')
    expect(host.textContent).toContain('资金账户')
    expect(host.textContent).toContain('两钱包合计')
    expect(host.textContent).toContain('0.1832 BTC')
    expect(host.textContent).toContain('ETHUSDT')
    expect(host.textContent).toContain('U 本位合约')
    expect(host.textContent).toContain('强平价 2,500')
    expect(host.textContent).toContain('不支持的市场')
    expect(host.textContent).toContain('BTCUSD_PERP')
    expect(host.textContent).not.toContain('当前没有持仓。')
    expect(host.textContent).not.toContain('部分数据不可用')
    expect(host.textContent).not.toContain('暂时拿不到合计')
  })

  it('按币种视图：组内小节与合计、OKX 两钱包组成、未接入六家不进未计入；抽屉有持仓/交易两个页签', async () => {
    const state = stateOf([
      slotOf({ exchangeId: 'binance', hasCredentials: true, status: 'ready', enabled: true, connectionId: 'binance-primary' }),
      slotOf({ exchangeId: 'okx', hasCredentials: true, status: 'ready', enabled: true, connectionId: 'okx-primary' })
    ])
    const snapshot: PortfolioSnapshotView = {
      readAt: READ_AT,
      overview: emptyOverview(),
      connections: [
        {
          connectionId: 'binance-primary', exchangeId: 'binance', displayName: { 'zh-CN': '币安', 'en-US': 'Binance' },
          observedAt: READ_AT, fetchedAt: READ_AT, freshness: 'fresh', availability: 'fresh', snapshotStatus: 'complete',
          missingReasons: [], lastErrorCode: null, historical: false, accounts: []
        },
        {
          connectionId: 'okx-primary', exchangeId: 'okx', displayName: { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' },
          observedAt: READ_AT, fetchedAt: READ_AT, freshness: 'fresh', availability: 'fresh', snapshotStatus: 'complete',
          missingReasons: [], lastErrorCode: null, historical: false, accounts: []
        }
      ],
      coinGroups: [{
        asset: 'BTC',
        spotSources: [
          { exchangeId: 'binance', connectionId: 'binance-primary', nativeInstrumentId: 'BTCUSDT', accountScope: 'spot', quantity: '0.2', availability: 'available', freshness: 'fresh', historical: false, missingReasons: [] },
          { exchangeId: 'okx', connectionId: 'okx-primary', nativeInstrumentId: 'BTC-USDT', accountScope: 'spot', wallet: 'trading', quantity: '0.1432', availability: 'available', freshness: 'fresh', historical: false, missingReasons: [] },
          { exchangeId: 'okx', connectionId: 'okx-primary', nativeInstrumentId: 'BTC-USDT', accountScope: 'spot', wallet: 'funding', quantity: '0.04', availability: 'available', freshness: 'fresh', historical: false, missingReasons: [] }
        ],
        longSources: [],
        shortSources: [],
        spotTotal: {
          label: 'total', caliber: 'spot-quantity', unit: 'base-asset', total: '0.3832', availability: 'complete',
          components: [
            { exchangeId: 'binance', connectionId: 'binance-primary', nativeInstrumentId: 'BTCUSDT', accountScope: 'spot', value: '0.2', availability: 'available', freshness: 'fresh' },
            { exchangeId: 'okx', connectionId: 'okx-primary', nativeInstrumentId: 'BTC-USDT', accountScope: 'spot', wallet: 'trading', value: '0.1432', availability: 'available', freshness: 'fresh' },
            { exchangeId: 'okx', connectionId: 'okx-primary', nativeInstrumentId: 'BTC-USDT', accountScope: 'spot', wallet: 'funding', value: '0.04', availability: 'available', freshness: 'fresh' }
          ],
          excludedSources: [],
          missingReasons: []
        },
        longNotionalTotal: null,
        shortNotionalTotal: null
      }],
      unmapped: [],
      unsupported: []
    }
    stubGetState(state, snapshot)
    const host = await mount(<PortfolioDrawer onClose={() => undefined} />)
    await waitFor(() => host.textContent?.includes('按币种') ?? false)
    // 抽屉恢复「持仓」「交易」两个页签
    expect(host.querySelector('[role="tab"]')?.textContent).toBe('持仓')
    expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(['持仓', '交易'])
    await act(async () => buttonByText(host, '按币种').click())
    await flush()
    expect(host.textContent).toContain('BTC')
    expect(host.textContent).toContain('现货数量')
    expect(host.textContent).toContain('0.3832 base-asset')
    expect(host.textContent).toContain('交易账户 0.1432 + 资金账户 0.04')
    expect(host.textContent).not.toContain('交易页签')
  })

  it('顶部总览：跨所合计与各所组成、现货覆盖（未估值）、未计入；数据齐全时不出现具名缺失横幅', async () => {
    const state = stateOf([
      slotOf({ exchangeId: 'binance', hasCredentials: true, status: 'ready', enabled: true, connectionId: 'binance-primary' }),
      slotOf({ exchangeId: 'okx', hasCredentials: true, status: 'ready', enabled: true, connectionId: 'okx-primary' })
    ])
    const connections: PortfolioConnectionView[] = [
      {
        connectionId: 'binance-primary', exchangeId: 'binance', displayName: { 'zh-CN': '币安', 'en-US': 'Binance' },
        observedAt: READ_AT, fetchedAt: READ_AT, freshness: 'fresh', availability: 'fresh', snapshotStatus: 'complete',
        missingReasons: [], lastErrorCode: null, historical: false,
        accounts: [
          { accountScope: 'spot', kind: 'balances', status: 'ok', missingReasons: [], balances: [
            { asset: 'BTC', nativeInstrumentId: 'BTCUSDT', free: '0.2', locked: '0', total: '0.2', valuation: null, valuationAvailability: 'unavailable' }
          ] },
          { accountScope: 'derivative', kind: 'positions', status: 'ok', missingReasons: [], summary: { equity: '6284.73', equityAsset: 'USDT', unrealizedPnl: '58.87' }, positions: [] }
        ]
      },
      {
        connectionId: 'okx-primary', exchangeId: 'okx', displayName: { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' },
        observedAt: READ_AT, fetchedAt: READ_AT, freshness: 'fresh', availability: 'fresh', snapshotStatus: 'complete',
        missingReasons: [], lastErrorCode: null, historical: false,
        accounts: [
          { accountScope: 'spot', kind: 'balances', wallet: 'trading', status: 'ok', missingReasons: [], balances: [
            { asset: 'BTC', nativeInstrumentId: 'BTC-USDT', free: '0.1', locked: '0', total: '0.1', valuation: null, valuationAvailability: 'unavailable' }
          ] },
          { accountScope: 'spot', kind: 'balances', wallet: 'funding', status: 'ok', missingReasons: [], balances: [] },
          { accountScope: 'derivative', kind: 'summary', status: 'ok', missingReasons: [], summary: { equity: '3284.17', equityAsset: 'USDT', unrealizedPnl: '24.97' } }
        ]
      }
    ]
    const snapshot: PortfolioSnapshotView = {
      readAt: READ_AT,
      connections,
      coinGroups: [],
      unmapped: [],
      unsupported: [],
      overview: overviewFor(state, connections)
    }
    stubGetState(state, snapshot)
    const host = await mount(<PortfolioDrawer onClose={() => undefined} />)
    await waitFor(() => host.textContent?.includes('总览') ?? false)
    expect(host.querySelector('[data-portfolio-overview]')).not.toBeNull()
    expect(host.querySelectorAll('[data-portfolio-overview] [data-card-status-light]')).toHaveLength(4)
    expect(host.textContent).toContain('合约权益合计')
    expect(host.textContent).toContain('合约未实现盈亏合计')
    expect(host.textContent).toContain('9,568.90 USDT')
    expect(host.textContent).toContain('83.84 USDT')
    expect(host.textContent).toContain('币安 6,284.73 USDT')
    expect(host.textContent).toContain('OKX（欧易） 3,284.17 USDT')
    expect(host.textContent).toContain('现货 1 个币种（未估值）')
    expect(host.textContent).not.toContain('待接入')
    expect(host.textContent).not.toContain('未计入')
    expect(host.textContent).not.toContain('部分数据不可用')
    expect(host.textContent).not.toContain('暂时拿不到合计')
    expect(host.textContent).not.toContain('总资产')
  })

  it('顶部总览：一个启用连接未同步时标部分、仍给可用合计，并用具名句说明是谁为什么', async () => {
    const state = stateOf([
      slotOf({ exchangeId: 'binance', hasCredentials: true, status: 'ready', enabled: true, connectionId: 'binance-primary' }),
      slotOf({ exchangeId: 'okx', hasCredentials: true, status: 'ready', enabled: true, connectionId: 'okx-primary' })
    ])
    const connections: PortfolioConnectionView[] = [
      {
        connectionId: 'binance-primary', exchangeId: 'binance', displayName: { 'zh-CN': '币安', 'en-US': 'Binance' },
        observedAt: READ_AT, fetchedAt: READ_AT, freshness: 'fresh', availability: 'fresh', snapshotStatus: 'complete',
        missingReasons: [], lastErrorCode: null, historical: false,
        accounts: [
          { accountScope: 'spot', kind: 'balances', status: 'ok', missingReasons: [], balances: [] },
          { accountScope: 'derivative', kind: 'positions', status: 'ok', missingReasons: [], summary: { equity: '6284.73', equityAsset: 'USDT', unrealizedPnl: '58.87' }, positions: [] }
        ]
      },
      {
        connectionId: 'okx-primary', exchangeId: 'okx', displayName: { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' },
        observedAt: null, fetchedAt: null, freshness: 'unknown', availability: 'never-synced', snapshotStatus: null,
        missingReasons: ['not-yet-synced'], lastErrorCode: null, historical: false, accounts: []
      }
    ]
    const snapshot: PortfolioSnapshotView = {
      readAt: READ_AT,
      connections,
      coinGroups: [],
      unmapped: [],
      unsupported: [],
      overview: overviewFor(state, connections)
    }
    stubGetState(state, snapshot)
    const host = await mount(<PortfolioDrawer onClose={() => undefined} />)
    await waitFor(() => host.textContent?.includes('部分数据不可用：') ?? false)
    expect(host.textContent).toContain('部分数据不可用：')
    expect(host.textContent).toContain('OKX（欧易）：尚未同步')
    expect(host.textContent).toContain('6,284.73 USDT')
    expect(host.textContent).toContain('不可用（尚未同步）')
  })

  it('具名「部分数据不可用」：缺标的规格/标记价时写出哪部分为什么；缺失项写不可用，不印内部码', async () => {
    const state = stateOf([
      slotOf({ exchangeId: 'binance', hasCredentials: true, status: 'ready', enabled: true, connectionId: 'binance-primary' })
    ])
    const connections: PortfolioConnectionView[] = [{
      connectionId: 'binance-primary', exchangeId: 'binance', displayName: { 'zh-CN': '币安', 'en-US': 'Binance' },
      observedAt: READ_AT, fetchedAt: READ_AT, freshness: 'fresh', availability: 'partial', snapshotStatus: 'partial',
      missingReasons: ['instrument-metadata-unavailable'], lastErrorCode: null, historical: false,
      accounts: [
        { accountScope: 'spot', kind: 'balances', status: 'ok', missingReasons: [], balances: [] },
        {
          accountScope: 'derivative', kind: 'positions', status: 'ok', missingReasons: ['missing-field'],
          summary: { equity: '6284.73', equityAsset: 'USDT', unrealizedPnl: '58.87' },
          positions: [{
            instrumentId: 'ETHUSDT', nativeInstrumentId: 'ETHUSDT', positionSide: 'long', quantity: '1.5', quantityUnit: 'base',
            nativeQuantity: '1.5', nativeQuantityUnit: 'base', baseAsset: 'ETH', quoteAsset: 'USDT', settlementAsset: 'USDT',
            contractSize: '1', entryPrice: '3000', markPrice: null, liquidationPrice: null, notional: '4650',
            initialMargin: '310', unrealizedPnl: '150', leverage: '10', marginAsset: 'USDT',
            availability: 'missing', missingReasons: ['missing-field']
          }]
        }
      ]
    }]
    const snapshot: PortfolioSnapshotView = {
      readAt: READ_AT, connections, coinGroups: [], unmapped: [], unsupported: [],
      overview: overviewFor(state, connections)
    }
    stubGetState(state, snapshot)
    const host = await mount(<PortfolioDrawer onClose={() => undefined} />)
    await waitFor(() => host.textContent?.includes('部分数据不可用：') ?? false)
    expect(host.textContent).toContain('部分数据不可用：标的规格未取到。其余仍可查看。')
    expect(host.textContent).toContain('暂不可用：标记价、强平价')
    expect(host.textContent).toContain('标记价 不可用')
    expect(host.textContent).toContain('强平价 不可用')
    expect(host.textContent).not.toContain('instrument-metadata-unavailable')
  })

  it('总览组成单位非 USDT（如 BUSD）按数量规则格式化，不套用 USDT 金额规则', async () => {
    const state = stateOf([
      slotOf({ exchangeId: 'binance', hasCredentials: true, status: 'ready', enabled: true, connectionId: 'binance-primary' })
    ])
    const connections: PortfolioConnectionView[] = [{
      connectionId: 'binance-primary', exchangeId: 'binance', displayName: { 'zh-CN': '币安', 'en-US': 'Binance' },
      observedAt: READ_AT, fetchedAt: READ_AT, freshness: 'fresh', availability: 'fresh', snapshotStatus: 'complete',
      missingReasons: [], lastErrorCode: null, historical: false, accounts: []
    }]
    const base = emptyOverview()
    const overview: PortfolioOverview = {
      ...base,
      derivativeEquity: {
        ...base.derivativeEquity,
        unit: 'BUSD',
        total: '0.012345',
        availability: 'complete',
        components: [{
          exchangeId: 'binance', connectionId: 'binance-primary', value: '0.012345',
          unit: 'BUSD', availability: 'available', freshness: 'fresh', missingReasons: []
        }]
      }
    }
    stubGetState(state, {
      readAt: READ_AT, connections, coinGroups: [], unmapped: [], unsupported: [], overview
    })
    const host = await mount(<PortfolioDrawer onClose={() => undefined} />)
    await waitFor(() => host.textContent?.includes('总览') ?? false)
    expect(host.textContent).toContain('0.01235 BUSD')
    expect(host.textContent).not.toContain('0.012345')
  })
})
