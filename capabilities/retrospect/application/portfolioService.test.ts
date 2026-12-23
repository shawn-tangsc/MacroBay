import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { SecretMetadata, SecretOwnerScope, SecretRef, SecretVault } from '@platform/secrets/secretVaultTypes'

import { createRetrospectService } from './connectionService'
import { createPortfolioService } from './portfolioService'
import { createInstrumentMetadataStore } from './instrumentMetadataStore'
import { INSTRUMENT_METADATA_TTL_MS, loadExchangeInstruments } from './instrumentMetadataService'
import { okxExchangeDefinition } from '../sources/exchanges/okx'

const OKX_FIELDS = { apiKey: 'okx-key-secret', apiSecret: 'okx-secret-value', passphrase: 'okx-pass-value' }
const BINANCE_FIELDS = { apiKey: 'binance-key', apiSecret: 'binance-secret' }
const START = '2026-12-23T02:00:00.000Z'
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'retrospect-pf-'))
  dirs.push(dir)
  return dir
}

type Stored = { value: string; revision: number; createdAt: string; updatedAt: string }
function memoryVault(): SecretVault {
  const entries = new Map<string, Stored>()
  const keyOf = (owner: SecretOwnerScope, ref: SecretRef): string => `${owner.ownerId}:${owner.namespace}:${ref}`
  const meta = (entry: Stored, ref: string): SecretMetadata => ({
    ref, owner: { ownerType: 'platform', ownerId: 'retrospect', namespace: 'exchange-credentials' },
    revision: entry.revision, hasSecret: true, preview: 'secret-set', createdAt: entry.createdAt, updatedAt: entry.updatedAt
  })
  return {
    async put({ owner, ref, value }) {
      const target = ref ?? 'auto'
      const now = new Date().toISOString()
      entries.set(keyOf(owner, target), { value, revision: 1, createdAt: now, updatedAt: now })
      return meta(entries.get(keyOf(owner, target))!, target)
    },
    async get(ref, owner) { return entries.get(keyOf(owner, ref))?.value ?? null },
    async rotate(ref, owner, value) {
      const key = keyOf(owner, ref)
      const existing = entries.get(key)
      if (existing === undefined) throw new Error('missing')
      const updated = { ...existing, value, revision: existing.revision + 1, updatedAt: new Date().toISOString() }
      entries.set(key, updated)
      return meta(updated, ref)
    },
    async delete(ref, owner) { entries.delete(keyOf(owner, ref)) },
    async exists(ref, owner) { return entries.has(keyOf(owner, ref)) },
    async has(ref, owner) { return entries.has(keyOf(owner, ref)) },
    async inspect(ref, owner) {
      const entry = entries.get(keyOf(owner, ref))
      return entry === undefined ? null : meta(entry, ref)
    }
  }
}

function fakeResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) } as unknown as Response
}

type Mock = { failAccounts: boolean; instrumentCalls: number; balanceCalls: number }

function okxFetch(mock: Mock): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
    if (url.pathname === '/api/v5/account/config') return fakeResponse({ code: '0', data: [{ perm: 'read_only' }] })
    if (url.pathname === '/api/v5/public/instruments') {
      mock.instrumentCalls += 1
      const instType = url.searchParams.get('instType')
      return instType === 'SPOT'
        ? fakeResponse({ code: '0', data: [{ instId: 'BTC-USDT', baseCcy: 'BTC', quoteCcy: 'USDT' }] })
        : fakeResponse({ code: '0', data: [{ instId: 'ETH-USDT-SWAP', ctVal: '0.1', ctMult: '1', ctValCcy: 'ETH', settleCcy: 'USDT', baseCcy: '', quoteCcy: '' }] })
    }
    if (url.pathname === '/api/v5/account/balance') {
      mock.balanceCalls += 1
      if (mock.failAccounts) return fakeResponse({ code: '50001', msg: 'system error' }, 503)
      return fakeResponse({
        code: '0',
        data: [{
          totalEq: '3284.17',
          details: [
            { ccy: 'BTC', cashBal: '0.1432', availBal: '0.1432', frozenBal: '0', eq: '0.1432' },
            { ccy: 'USDT', cashBal: '3284.17', availBal: '3200', frozenBal: '84.17', eq: '3284.17', upl: '24.97' }
          ]
        }]
      })
    }
    if (url.pathname === '/api/v5/asset/balances') {
      if (mock.failAccounts) return fakeResponse({ code: '50001', msg: 'system error' }, 503)
      return fakeResponse({ code: '0', data: [{ ccy: 'BTC', bal: '0.04', availBal: '0.04', frozenBal: '0' }] })
    }
    if (url.pathname === '/api/v5/account/positions') {
      if (mock.failAccounts) return fakeResponse({ code: '50001', msg: 'system error' }, 503)
      return fakeResponse({
        code: '0',
        data: [{ instId: 'ETH-USDT-SWAP', pos: '15', posSide: 'long', markPx: '3100', notionalUsd: '4650', upl: '150', imr: '310', lever: '10' }]
      })
    }
    return fakeResponse({ code: '0', data: [] })
  }) as typeof fetch
}

function binanceRoutes(): Readonly<Record<string, () => Response>> {
  return {
    '/sapi/v1/account/apiRestrictions': () => fakeResponse({ enableReading: true }),
    '/api/v3/exchangeInfo': () => fakeResponse({ symbols: [{ symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT', status: 'TRADING' }] }),
    '/fapi/v1/exchangeInfo': () => fakeResponse({ symbols: [{ symbol: 'ETHUSDT', baseAsset: 'ETH', quoteAsset: 'USDT', marginAsset: 'USDT', contractSize: '1', status: 'TRADING' }] }),
    '/api/v3/account': () => fakeResponse({ balances: [{ asset: 'BTC', free: '0.2', locked: '0' }] }),
    '/fapi/v2/account': () => fakeResponse({ totalMarginBalance: '100', totalUnrealizedProfit: '1', positions: [] }),
    '/fapi/v3/positionRisk': () => fakeResponse([]),
    '/dapi/v1/positionRisk': () => fakeResponse([]),
    '/api/v3/myTrades': () => fakeResponse([]),
    '/fapi/v1/userTrades': () => fakeResponse([]),
    '/fapi/v1/income': () => fakeResponse([])
  }
}

function combinedFetch(mock: Mock): typeof fetch {
  const okx = okxFetch(mock)
  const binance = binanceRoutes()
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
    const route = binance[url.pathname]
    if (route !== undefined) return route()
    return okx(input as never, init)
  }) as typeof fetch
}

async function enabledOkxService(mock: Mock, clock: { value: string }) {
  const service = createRetrospectService({
    dataDir: tmpDir(),
    secretVault: memoryVault(),
    fetch: okxFetch(mock),
    now: () => clock.value,
    portfolioServiceFactory: createPortfolioService
  })
  await service.saveConnection({ exchangeId: 'okx' })
  await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
  await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
  await service.setConnectionEnabled({ connectionId: 'okx-primary', enabled: true })
  return service
}

describe('getPortfolioSnapshot 读口与真实快照刷新（B2-3）', () => {
  it('未同步返回 never-synced；刷新后落快照，读口给两钱包/合约折算/按币种与合计；可按单连接过滤', async () => {
    const mock: Mock = { failAccounts: false, instrumentCalls: 0, balanceCalls: 0 }
    const clock = { value: START }
    const service = await enabledOkxService(mock, clock)
    mock.instrumentCalls = 0
    mock.balanceCalls = 0

    const before = await service.getPortfolioSnapshot()
    expect(before.readAt).toBe(START)
    expect(before.connections.find((view) => view.exchangeId === 'okx')).toMatchObject({
      availability: 'never-synced', historical: false, snapshotStatus: null
    })
    expect(before.coinGroups).toEqual([])
    expect(before.overview.derivativeEquity).toMatchObject({
      total: null, availability: 'unavailable', missingReasons: ['not-yet-synced']
    })
    expect(before.overview.spotCoverage).toMatchObject({ coinCount: null, rowCount: null, availability: 'unavailable' })

    const refreshed = await service.refreshSnapshot({ connectionId: 'okx-primary' })
    expect(refreshed.ok).toBe(true)
    expect(mock.instrumentCalls).toBe(2)
    expect(mock.balanceCalls).toBe(1)

    const after = await service.getPortfolioSnapshot()
    expect(after.connections.find((view) => view.exchangeId === 'okx')).toMatchObject({
      availability: 'fresh', snapshotStatus: 'complete', historical: false, missingReasons: []
    })
    const btc = after.coinGroups.find((group) => group.asset === 'BTC')!
    expect(btc.spotSources.map((source) => [source.wallet ?? null, source.quantity]))
      .toEqual([['trading', '0.1432'], ['funding', '0.04']])
    expect(btc.spotTotal).toMatchObject({ total: '0.1832', availability: 'complete', unit: 'base-asset' })
    const eth = after.coinGroups.find((group) => group.asset === 'ETH')!
    expect(eth.longSources[0]).toMatchObject({
      nativeInstrumentId: 'ETH-USDT-SWAP', quantity: '1.5', nativeQuantity: '15', notional: '4650'
    })
    expect(eth.longNotionalTotal).toMatchObject({ total: '4650', availability: 'complete', unit: 'USDT' })
    const okxSummary = after.connections.find((view) => view.exchangeId === 'okx')!
      .accounts.find((account) => account.summary !== null && account.summary !== undefined)!.summary!
    expect(after.overview.derivativeEquity).toMatchObject({
      total: okxSummary.equity, availability: 'complete', unit: 'USDT', missingReasons: []
    })
    expect(after.overview.derivativeEquity.components).toMatchObject([{
      exchangeId: 'okx', connectionId: 'okx-primary', value: okxSummary.equity, unit: 'USDT',
      availability: 'available', freshness: 'fresh', missingReasons: []
    }])
    expect(after.overview.derivativeUnrealizedPnl.total).toBe(okxSummary.unrealizedPnl)
    expect(after.overview.spotCoverage).toMatchObject({
      coinCount: 2, rowCount: 3, availability: 'complete', missingReasons: []
    })

    const single = await service.getPortfolioSnapshot({ connectionId: 'okx-primary' })
    expect(single.connections.map((view) => view.exchangeId)).toEqual(['okx'])
    expect(single.coinGroups.map((group) => group.asset)).toEqual(['BTC', 'USDT', 'ETH'])
    expect(single.overview.derivativeEquity.components.map((item) => item.connectionId)).toEqual(['okx-primary'])
    expect(single.overview.excludedSources).toEqual([])
    const unknown = await service.getPortfolioSnapshot({ connectionId: 'binance-primary' })
    expect(unknown.connections).toEqual([])
    expect(unknown.coinGroups).toEqual([])
    expect(unknown.overview.derivativeEquity).toMatchObject({ total: null, availability: 'unavailable', components: [] })
    expect(unknown.overview.excludedSources).toEqual([])
  })

  it('元数据缓存 TTL 24h 内不重复取；刷新失败保留上次成功快照并标 stale；从未成功不落空快照', async () => {
    const mock: Mock = { failAccounts: false, instrumentCalls: 0, balanceCalls: 0 }
    const clock = { value: START }
    const service = await enabledOkxService(mock, clock)
    mock.instrumentCalls = 0
    await expect(service.refreshSnapshot({ connectionId: 'okx-primary' })).resolves.toMatchObject({ ok: true })
    expect(mock.instrumentCalls).toBe(2)
    await expect(service.refreshSnapshot({ connectionId: 'okx-primary' })).resolves.toMatchObject({ ok: true })
    expect(mock.instrumentCalls).toBe(2)

    mock.failAccounts = true
    const failed = await service.refreshSnapshot({ connectionId: 'okx-primary' })
    expect(failed).toMatchObject({ ok: false, errorCode: 'exchange-unavailable' })
    const afterFail = await service.getPortfolioSnapshot()
    const okxView = afterFail.connections.find((view) => view.exchangeId === 'okx')!
    expect(okxView.availability).toBe('stale')
    expect(okxView.lastErrorCode).toBe('exchange-unavailable')
    expect(afterFail.coinGroups.find((group) => group.asset === 'BTC')?.spotSources.map((source) => source.quantity))
      .toEqual(['0.1432', '0.04'])
    expect(afterFail.coinGroups.find((group) => group.asset === 'BTC')?.spotTotal?.availability).toBe('partial')

    mock.failAccounts = false
    clock.value = new Date(Date.parse(START) + INSTRUMENT_METADATA_TTL_MS + 60_000).toISOString()
    mock.instrumentCalls = 0
    await expect(service.refreshSnapshot({ connectionId: 'okx-primary' })).resolves.toMatchObject({ ok: true })
    expect(mock.instrumentCalls).toBe(2)
  })

  it('从未成功且快照取数失败：读口报 unavailable 并带原因，不伪造空持仓', async () => {
    const mock: Mock = { failAccounts: false, instrumentCalls: 0, balanceCalls: 0 }
    const clock = { value: START }
    const service = await enabledOkxService(mock, clock)
    mock.failAccounts = true
    const failed = await service.refreshSnapshot({ connectionId: 'okx-primary' })
    expect(failed).toMatchObject({ ok: false, errorCode: 'exchange-unavailable' })
    const view = await service.getPortfolioSnapshot()
    expect(view.connections.find((item) => item.exchangeId === 'okx')).toMatchObject({
      availability: 'unavailable', snapshotStatus: null, lastErrorCode: 'exchange-unavailable'
    })
    expect(view.coinGroups).toEqual([])
  })

  it('停用连接刷新被拒绝且零账户请求', async () => {
    const mock: Mock = { failAccounts: false, instrumentCalls: 0, balanceCalls: 0 }
    const clock = { value: START }
    const service = await enabledOkxService(mock, clock)
    await service.setConnectionEnabled({ connectionId: 'okx-primary', enabled: false })
    mock.instrumentCalls = 0
    mock.balanceCalls = 0
    await expect(service.refreshSnapshot({ connectionId: 'okx-primary' }))
      .resolves.toEqual({ ok: false, errorCode: 'not-enabled' })
    expect(mock.instrumentCalls).toBe(0)
    expect(mock.balanceCalls).toBe(0)
  })
})

describe('标的元数据 TTL 缓存（B2-3）', () => {
  it('TTL 内读缓存；过期刷新失败沿用旧缓存并标 stale；不删别的交易所的行', async () => {
    const dir = tmpDir()
    const store = createInstrumentMetadataStore(join(dir, 'retrospect.sqlite'))
    const clock = { value: START }
    let fail = false
    const fetchImpl = (async () => {
      if (fail) return fakeResponse({ code: '50001' }, 503)
      return fakeResponse({ code: '0', data: [{ instId: 'BTC-USDT', baseCcy: 'BTC', quoteCcy: 'USDT' }] })
    }) as typeof fetch
    const first = await loadExchangeInstruments({
      definition: okxExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's', passphrase: 'p' },
      fetchImpl,
      now: () => clock.value,
      store
    })
    expect(first.stale).toBe(false)
    expect(first.instruments.some((item) => item.nativeInstrumentId === 'BTC-USDT')).toBe(true)
    store.replace('binance', [{
      exchangeId: 'binance', nativeInstrumentId: 'BTCUSDT', marketKind: 'spot', baseAsset: 'BTC',
      quoteAsset: 'USDT', settlementAsset: null, contractSize: null
    }], START)
    fail = true
    clock.value = new Date(Date.parse(START) + INSTRUMENT_METADATA_TTL_MS + 1_000).toISOString()
    const stale = await loadExchangeInstruments({
      definition: okxExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's', passphrase: 'p' },
      fetchImpl,
      now: () => clock.value,
      store
    })
    expect(stale.stale).toBe(true)
    const sortInstruments = (items: readonly { nativeInstrumentId: string; marketKind: string }[]) =>
      [...items].sort((left, right) =>
        `${left.nativeInstrumentId}:${left.marketKind}`.localeCompare(`${right.nativeInstrumentId}:${right.marketKind}`))
    expect(sortInstruments(stale.instruments)).toEqual(sortInstruments(first.instruments))
    expect(store.read('binance').instruments).toHaveLength(1)
    store.close()
  })
})

describe('健康状态串行写（B2-3 阻断 1）', () => {
  it('两条连接同时刷新后，两条健康记录都在，不互相覆盖 lastSnapshotAt', async () => {
    const mock: Mock = { failAccounts: false, instrumentCalls: 0, balanceCalls: 0 }
    const clock = { value: START }
    const service = createRetrospectService({
      dataDir: tmpDir(),
      secretVault: memoryVault(),
      fetch: combinedFetch(mock),
      now: () => clock.value,
      portfolioServiceFactory: createPortfolioService
    })
    await service.saveConnection({ exchangeId: 'binance' })
    await service.testConnection({ exchangeId: 'binance', fields: BINANCE_FIELDS })
    await service.setCredentials({ connectionId: 'binance-primary', fields: BINANCE_FIELDS })
    await service.setConnectionEnabled({ connectionId: 'binance-primary', enabled: true })
    await service.saveConnection({ exchangeId: 'okx' })
    await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
    await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
    await service.setConnectionEnabled({ connectionId: 'okx-primary', enabled: true })

    const [binanceResult, okxResult] = await Promise.all([
      service.refreshSnapshot({ connectionId: 'binance-primary' }),
      service.refreshSnapshot({ connectionId: 'okx-primary' })
    ])
    expect(binanceResult.ok).toBe(true)
    expect(okxResult.ok).toBe(true)
    const state = await service.getState()
    const binance = state.slots.find((slot) => slot.exchangeId === 'binance')!
    const okx = state.slots.find((slot) => slot.exchangeId === 'okx')!
    expect(binance.lastSnapshotAt).toBe(START)
    expect(okx.lastSnapshotAt).toBe(START)
    expect(binance.lastError).toBeNull()
    expect(okx.lastError).toBeNull()
  })
})
