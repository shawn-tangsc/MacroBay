import { describe, expect, it, vi } from 'vitest'
import { performance } from 'node:perf_hooks'

import { createCapitalConditionsCurrentStateStore, createInMemoryCapitalConditionsStateStorage } from './stablecoinCapitalCurrentStateStore'
import {
  capitalConditionsSafeQueryPolicy,
  createCapitalConditionsSnapshotQueryService as createCapitalConditionsSnapshotQueryServiceWithDeps
} from './capitalConditionsSnapshotQuery'

import { buildEtfCurrentStateWindow, type EtfDailyFlow } from '../etf/etfCurrentStateWindow'
import { createEtfCurrentStateRefreshService } from '../etf/etfCurrentStateRefreshService'
import { createEtfCurrentStateStore, createInMemoryEtfCurrentStateStorage } from '../store/etfCurrentStateStore'

const verifiedAt = '2026-08-17T00:00:00.000Z'

/**
 * ETF 行的陈旧窗口由装配侧注入（契约不留默认值）：用例统一传产品那份常量，
 * 调用点保持原样，少改 22 处。
 */
/** ETF 行的陈旧窗口在本用例里显式给值（服务不再从产品常量取，契约无默认值）。 */
const ETF_STALE_AFTER_MS = 96 * 60 * 60 * 1_000
const createCapitalConditionsSnapshotQueryService = (
  deps: Omit<Parameters<typeof createCapitalConditionsSnapshotQueryServiceWithDeps>[0], 'etfStaleAfterMs'>
) => createCapitalConditionsSnapshotQueryServiceWithDeps({
  etfStaleAfterMs: ETF_STALE_AFTER_MS,
  ...deps
})
const snapshot = {
  coreCurrentUsd: 310,
  change1dUsd: 10,
  change1dPercent: 10 / 300 * 100,
  change7dUsd: 10,
  change7dPercent: 10 / 300 * 100,
  change30dUsd: 30,
  change30dPercent: 30 / 280 * 100
} as const

describe('capital conditions snapshot query', () => {
  it('projects a freshly refreshed BTC/ETH ETF window through the safe public query only', async () => {
    const stablecoinStore = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await stablecoinStore.recordSuccess({ snapshot, verifiedAt })
    const etfStore = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const refresh = createEtfCurrentStateRefreshService({
      isEnabled: async () => true,
      hasCredential: async () => true,
      resolveFactSource: async () => ({ kind: 'resolved' as const, sourceId: 'cryptoetf-etf-flows' }),
      requestWindow: async () => ({ state: 'available' as const, btc: flowRows('BTC'), eth: flowRows('ETH') }),
      store: etfStore,
      now: () => '2026-08-17T01:00:00.000Z'
    })
    const service = createCapitalConditionsSnapshotQueryService({ store: stablecoinStore, etfStore })

    await expect(refresh.refresh()).resolves.toEqual({ state: 'updated' })
    await expect(service.query({ asOf: '2026-08-17T01:00:00.000Z' })).resolves.toMatchObject({
      state: 'available',
      etf: {
        state: 'available', windowEnd: '2026-08-16',
        btc: { asset: 'BTC', rows: expect.arrayContaining([expect.objectContaining({ netFlowUsd: 1 })]) },
        eth: { asset: 'ETH', rows: expect.arrayContaining([expect.objectContaining({ netFlowUsd: -1 })]) }
      }
    })
  })

  it('projects a verified ETF window into a versioned safe DTO without provider metadata', async () => {
    const stablecoinStore = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await stablecoinStore.recordSuccess({ snapshot, verifiedAt })
    const etfStore = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const window = etfWindow()
    await etfStore.replace({ window, verifiedAt })
    const service = createCapitalConditionsSnapshotQueryService({ store: stablecoinStore, etfStore })

    await expect(service.query({ asOf: '2026-08-17T01:00:00.000Z' })).resolves.toMatchObject({
      state: 'available',
      etf: {
        state: 'available', schemaVersion: 1, sourceId: '0xrouter', verifiedAt,
        windowEnd: '2026-08-16',
        btc: { asset: 'BTC', rows: expect.arrayContaining([{ tradingDate: '2026-08-12', netFlowUsd: 1, observedAt: verifiedAt }]) },
        eth: { asset: 'ETH' }
      }
    })
    const result = await service.query({ asOf: '2026-08-17T01:00:00.000Z' })
    expect(JSON.stringify(result)).not.toMatch(/fetchedAt|sourceRevision|provider|url|key|queue|raw/i)
  })

  it('keeps ETF unavailable when the verified snapshot is strictly older than 48 hours', async () => {
    const stablecoinStore = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await stablecoinStore.recordSuccess({ snapshot, verifiedAt })
    const etfStore = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    await etfStore.replace({ window: etfWindow('2026-08-15T00:59:59.999Z'), verifiedAt: '2026-08-15T00:59:59.999Z' })
    const service = createCapitalConditionsSnapshotQueryService({ store: stablecoinStore, etfStore })

    await expect(service.query({ asOf: '2026-08-17T01:00:00.000Z' })).resolves.toMatchObject({ etf: { state: 'unavailable' } })
  })

  it('keeps ETF visible exactly at the product-owned 48-hour boundary', async () => {
    const stablecoinStore = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await stablecoinStore.recordSuccess({ snapshot, verifiedAt: '2026-08-17T00:00:00.000Z' })
    const etfStore = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    await etfStore.replace({ window: etfWindow('2026-08-15T01:00:00.000Z'), verifiedAt: '2026-08-15T01:00:00.000Z' })
    const service = createCapitalConditionsSnapshotQueryService({ store: stablecoinStore, etfStore })
    await expect(service.query({ asOf: '2026-08-17T01:00:00.000Z' })).resolves.toMatchObject({ etf: { state: 'available' } })
  })

  it('keeps the complete legal 30-row BTC/ETH ETF DTO within the named response budget', async () => {
    const stablecoinStore = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await stablecoinStore.recordSuccess({ snapshot, verifiedAt })
    const etfStore = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    await etfStore.replace({ window: etfWindow(verifiedAt, 30), verifiedAt })
    const service = createCapitalConditionsSnapshotQueryService({ store: stablecoinStore, etfStore })

    const result = await service.query({ asOf: '2026-08-17T01:00:00.000Z' })

    await expect(result).toMatchObject({ state: 'available', etf: { state: 'available' } })
    // The analysis snapshot projects only a few rows per asset, but that cap belongs to the
    // projection: the query keeps answering with the whole window, because the panel and the
    // agent tool read this same result. Shrinking it here would empty both of them.
    if (result.state !== 'available' || result.etf.state !== 'available') throw new Error('expected a full ETF window')
    expect(result.etf.btc.rows).toHaveLength(30)
    expect(result.etf.eth.rows).toHaveLength(30)
  })
  it('returns a frozen, redacted current snapshot only at a canonical visible time', async () => {
    const store = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await store.recordSuccess({ snapshot, verifiedAt })
    const service = createCapitalConditionsSnapshotQueryService({ store })

    const result = await service.query({ asOf: '2026-08-17T01:00:00.000Z' })

    expect(result).toEqual({
      state: 'available',
      asOf: '2026-08-17T01:00:00.000Z',
      etf: { state: 'unavailable' },
      coreStablecoins: {
        observedAt: verifiedAt,
        verifiedAt,
        currentUsd: 310,
        change1dUsd: 10,
        change1dPercent: 10 / 300 * 100,
        change7dUsd: 10,
        change7dPercent: 10 / 300 * 100,
        change30dUsd: 30,
        change30dPercent: 30 / 280 * 100
      },
      conclusion: 'partial'
    })
    expect(Object.isFrozen(result)).toBe(true)
    expect(JSON.stringify(result)).not.toMatch(/url|payload|hash|raw|http|proxy|error|path/i)
  })

  it('returns empty before a current snapshot was verified instead of presenting it as historical state', async () => {
    const store = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await store.recordSuccess({ snapshot, verifiedAt })
    const service = createCapitalConditionsSnapshotQueryService({ store })

    // 资金面那半还没到这个时点，但 ETF 投影照样回来：它是另一份数据（2026-12-13 用户口径）。
    await expect(service.query({ asOf: '2026-08-16T23:59:59.999Z' })).resolves.toEqual({
      state: 'empty',
      asOf: '2026-08-16T23:59:59.999Z',
      etf: { state: 'unavailable' }
    })
  })

  it('passes the persisted daily stablecoin history through the safe query DTO', async () => {
    const store = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await store.recordSuccess({ snapshot: { ...snapshot, dailyFlows: ['2026-08-12', '2026-08-13', '2026-08-14', '2026-08-15', '2026-08-16'].map((tradingDate, index) => ({ tradingDate, netFlowUsd: index === 4 ? -1 : 2, totalUsd: 1_000 + index })) }, verifiedAt })
    const service = createCapitalConditionsSnapshotQueryService({ store })
    await expect(service.query({ asOf: '2026-08-17T01:00:00.000Z' })).resolves.toMatchObject({
      state: 'available',
      coreStablecoins: { dailyFlows: expect.arrayContaining([
        { tradingDate: '2026-08-15', netFlowUsd: 2, totalUsd: 1_003 },
        { tradingDate: '2026-08-16', netFlowUsd: -1, totalUsd: 1_004 }
      ]) }
    })
  })

  it('returns empty rather than inventing daily history before the persisted window', async () => {
    const store = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await store.recordSuccess({ snapshot: { ...snapshot, dailyFlows: ['2026-08-12', '2026-08-13', '2026-08-14', '2026-08-15', '2026-08-16'].map((tradingDate, index) => ({ tradingDate, netFlowUsd: index + 1, totalUsd: 1_000 + index })) }, verifiedAt: '2026-08-10T00:00:00.000Z' })
    const service = createCapitalConditionsSnapshotQueryService({ store })
    await expect(service.query({ asOf: '2026-08-11T00:00:00.000Z' })).resolves.toEqual({
      state: 'empty', asOf: '2026-08-11T00:00:00.000Z', etf: { state: 'unavailable' }
    })
  })

  it('answers an 08:00 cutoff from capital history, never from the later current snapshot', async () => {
    // The edition cutoff is 08:00 Beijing (00:00Z); it is generated at 21:00 the same day. The store
    // has a snapshot from the evening before the cutoff and a newer one from after it.
    const cutoff = '2026-10-31T00:00:00.000Z'
    const store = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await store.recordSuccess({ snapshot: { ...snapshot, coreCurrentUsd: 300, change1dPercent: 1 }, verifiedAt: '2026-10-30T23:00:00.000Z' })
    await store.recordSuccess({ snapshot: { ...snapshot, coreCurrentUsd: 900, change1dPercent: 9 }, verifiedAt: '2026-10-31T11:00:00.000Z' })
    const service = createCapitalConditionsSnapshotQueryService({ store })

    await expect(service.query({ asOf: cutoff, allowStale: true })).resolves.toMatchObject({
      state: 'available',
      asOf: cutoff,
      coreStablecoins: {
        currentUsd: 300,
        change1dPercent: 1,
        observedAt: '2026-10-30T23:00:00.000Z',
        verifiedAt: '2026-10-30T23:00:00.000Z'
      }
    })
  })

  it('returns an ETF window whose rows were observed at the cutoff, not the refreshed current window', async () => {
    const cutoff = '2026-10-31T00:00:00.000Z'
    const stablecoinStore = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await stablecoinStore.recordSuccess({ snapshot, verifiedAt: '2026-10-30T23:00:00.000Z' })
    const etfStore = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    // Six trading days, but the provider observed the newest day only at 11:00Z — after the cutoff.
    // The five rows from before the cutoff are the as-of answer; the refreshed row is not.
    const dates = ['2026-10-25', '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30']
    const rows = (asset: 'BTC' | 'ETH') => dates.map((tradingDate, index) => ({
      asset, tradingDate, netFlowUsd: asset === 'BTC' ? index + 1 : -(index + 1),
      observedAt: index === dates.length - 1 ? '2026-10-31T11:00:00.000Z' : '2026-10-30T23:00:00.000Z',
      fetchedAt: '2026-10-31T11:00:00.000Z', source: '0xrouter' as const
    }))
    const built = buildEtfCurrentStateWindow({
      asOf: '2026-10-31T11:00:00.000Z', completeThrough: '2026-10-30', completeDates: dates,
      btc: rows('BTC'), eth: rows('ETH')
    })
    if (built.state !== 'available') throw new Error('test window must be available')
    await etfStore.replace({ window: built.window, verifiedAt: '2026-10-31T11:00:00.000Z' })
    const service = createCapitalConditionsSnapshotQueryService({ store: stablecoinStore, etfStore })

    const result = await service.query({ asOf: cutoff, allowStale: true })
    expect(result).toMatchObject({
      state: 'available',
      etf: {
        state: 'available',
        windowEnd: '2026-10-29',
        verifiedAt: '2026-10-30T23:00:00.000Z',
        btc: { rows: expect.not.arrayContaining([expect.objectContaining({ tradingDate: '2026-10-30' })]) }
      }
    })
    expect(result.state === 'available' && result.etf.state === 'available' ? result.etf.btc.rows.map((row) => row.tradingDate) : [])
      .toEqual(['2026-10-25', '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29'])
  })

  it('reports the ETF gap when every row was observed after the cutoff', async () => {
    const cutoff = '2026-10-31T00:00:00.000Z'
    const stablecoinStore = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await stablecoinStore.recordSuccess({ snapshot, verifiedAt: '2026-10-30T23:00:00.000Z' })
    const etfStore = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const dates = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30']
    const rows = (asset: 'BTC' | 'ETH') => dates.map((tradingDate, index) => ({
      asset, tradingDate, netFlowUsd: index + 1, observedAt: '2026-10-31T11:00:00.000Z',
      fetchedAt: '2026-10-31T11:00:00.000Z', source: '0xrouter' as const
    }))
    const built = buildEtfCurrentStateWindow({
      asOf: '2026-10-31T11:00:00.000Z', completeThrough: '2026-10-30', completeDates: dates,
      btc: rows('BTC'), eth: rows('ETH')
    })
    if (built.state !== 'available') throw new Error('test window must be available')
    await etfStore.replace({ window: built.window, verifiedAt: '2026-10-31T11:00:00.000Z' })
    const service = createCapitalConditionsSnapshotQueryService({ store: stablecoinStore, etfStore })

    await expect(service.query({ asOf: cutoff, allowStale: true })).resolves.toMatchObject({
      state: 'available',
      etf: { state: 'unavailable' }
    })
  })

  it('answers a cutoff from the retained thirty-hour history at the nearest point at or before it', async () => {
    // Ten-minute polling for forty hours: the older span is thinned to hourly points, so the nearest
    // retained point at or before the cutoff is the crossing point of its bucket, never a later one.
    const end = Date.parse('2026-10-31T13:00:00.000Z')
    const store = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    for (let at = end - 40 * 60 * 60 * 1_000; at <= end; at += 10 * 60 * 1_000) {
      await store.recordSuccess({ snapshot: { ...snapshot, coreCurrentUsd: at }, verifiedAt: new Date(at).toISOString() })
    }
    const service = createCapitalConditionsSnapshotQueryService({ store })

    const at = (verifiedAt: string) => ({ verifiedAt, currentUsd: Date.parse(verifiedAt) })
    // The cutoff sits in the 00:00Z bucket, whose latest retained point (00:50Z) is after it, so the
    // newest retained point known at the cutoff is 23:50Z the evening before.
    await expect(service.query({ asOf: '2026-10-31T00:00:00.000Z' })).resolves.toMatchObject({
      state: 'available', asOf: '2026-10-31T00:00:00.000Z',
      coreStablecoins: at('2026-10-30T23:50:00.000Z')
    })
    await expect(service.query({ asOf: '2026-10-31T01:00:00.000Z' })).resolves.toMatchObject({
      state: 'available', coreStablecoins: at('2026-10-31T00:50:00.000Z')
    })
    await expect(service.query({ asOf: '2026-10-30T23:49:00.000Z' })).resolves.toMatchObject({
      state: 'available', coreStablecoins: at('2026-10-30T22:50:00.000Z')
    })
  })

  it('answers the ETF cutoff from the archived window after the current window was observed later', async () => {
    const cutoff = '2026-10-31T00:00:00.000Z'
    const stablecoinStore = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await stablecoinStore.recordSuccess({ snapshot, verifiedAt: '2026-10-30T23:50:00.000Z' })
    const etfStore = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    // Three refreshes, each describing rows it observed at that instant; the newest one is well past
    // the cutoff, so only the archived 00:00Z window can answer what was known at the cutoff.
    for (const [verifiedAt, offset] of [['2026-10-30T23:00:00.000Z', 1], ['2026-10-31T00:00:00.000Z', 2], ['2026-10-31T11:00:00.000Z', 3]] as const) {
      const dates = ['2026-10-25', '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30']
      const rows = (asset: 'BTC' | 'ETH') => dates.map((tradingDate, index) => ({
        asset, tradingDate, netFlowUsd: (asset === 'BTC' ? 1 : -1) * (offset + index),
        observedAt: verifiedAt, fetchedAt: verifiedAt, source: '0xrouter' as const
      }))
      const built = buildEtfCurrentStateWindow({
        asOf: verifiedAt, completeThrough: '2026-10-30', completeDates: dates,
        btc: rows('BTC'), eth: rows('ETH')
      })
      if (built.state !== 'available') throw new Error('test window must be available')
      await etfStore.replace({ window: { ...built.window, revision: { providerCurrentStateId: `revision-${offset}` } }, verifiedAt })
    }
    const service = createCapitalConditionsSnapshotQueryService({ store: stablecoinStore, etfStore })

    const result = await service.query({ asOf: cutoff })
    expect(result).toMatchObject({
      state: 'available',
      etf: { state: 'available', verifiedAt: cutoff, windowEnd: '2026-10-30' }
    })
    const rows = result.state === 'available' && result.etf.state === 'available' ? result.etf.btc.rows : []
    expect(rows.every((row) => row.observedAt === cutoff)).toBe(true)
    expect(rows[0]?.netFlowUsd).toBe(2)
  })

  it('fails closed exactly beyond the six-hour freshness boundary and on unsafe input', async () => {
    const store = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await store.recordSuccess({ snapshot, verifiedAt })
    const service = createCapitalConditionsSnapshotQueryService({ store })

    await expect(service.query({ asOf: '2026-08-17T06:00:00.000Z' })).resolves.toMatchObject({ state: 'available' })
    await expect(service.query({ asOf: '2026-08-17T06:00:00.001Z' })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'capital-conditions-query-unavailable',
      etf: { state: 'unavailable' }
    })
    await expect(service.query({ asOf: '2026-08-17T01:00:00Z' } as never)).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'capital-conditions-query-unavailable'
    })
  })

  it('answers available when the asked instant is twenty seconds before the newest verification', async () => {
    // 2026-12-14 真机：卡片取的 asOf 比最新一次核对早二十秒。这不是「读不到」——那一刻能答的是
    // asOf 之前最近的那份快照，所以这一支必须 available，不许落进「数据比询问时刻新」的坑。
    const store = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await store.recordSuccess({ snapshot: { ...snapshot, coreCurrentUsd: 300 }, verifiedAt: '2026-08-17T00:59:40.000Z' })
    await store.recordSuccess({ snapshot: { ...snapshot, coreCurrentUsd: 310 }, verifiedAt: '2026-08-17T01:00:00.000Z' })
    const service = createCapitalConditionsSnapshotQueryService({ store })

    const result = await service.query({ asOf: '2026-08-17T00:59:59.980Z' })

    expect(result).toMatchObject({ state: 'available', coreStablecoins: { currentUsd: 300 } })
  })

  it('answers the stablecoin half even when the ETF projection throws', async () => {
    // Chief 2026-12-14 的口径：任何一侧出错都不许连坐。ETF 那一侧抛错时，稳定币那半照常回答。
    const store = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await store.recordSuccess({ snapshot, verifiedAt })
    const explodingEtfStore = { readAvailable: async () => { throw new Error('etf-store-boom') } }
    const service = createCapitalConditionsSnapshotQueryService({ store, etfStore: explodingEtfStore as never })

    const result = await service.query({ asOf: '2026-08-17T01:00:00.000Z' })

    expect(result).toMatchObject({ state: 'available', etf: { state: 'unavailable' }, coreStablecoins: { currentUsd: 310 } })
  })

  it('still answers the ETF projection when the stablecoin snapshot aged out of its six-hour gate', async () => {
    // 2026-12-13 用户贴的那张「六行全缺」的形态：稳定币快照过期，ETF 窗口还有效。
    // 稳定币那半是「这次没读到」，ETF 那半是「有」——不许因为前者把后者判没。
    const stablecoinStore = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await stablecoinStore.recordSuccess({ snapshot, verifiedAt: '2026-08-16T17:00:00.000Z' })
    const etfStore = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    await etfStore.replace({ window: etfWindow(), verifiedAt: '2026-08-17T00:00:00.000Z' })
    const service = createCapitalConditionsSnapshotQueryService({ store: stablecoinStore, etfStore })

    const result = await service.query({ asOf: '2026-08-17T01:00:00.000Z' })

    expect(result).toMatchObject({
      state: 'unavailable',
      failureCode: 'capital-conditions-query-unavailable',
      etf: { state: 'available', windowEnd: '2026-08-16' }
    })
  })

  it('returns unavailable before reading current state when the source profile is disabled', async () => {
    // 用真 store + 一个只观察 read 的内存存储：`as never` 会让 `store.read` 在类型上不存在，
    // 于是「没读过」这条断言根本写不出来。
    const read = vi.fn(async () => null)
    const store = createCapitalConditionsCurrentStateStore({
      storage: { ...createInMemoryCapitalConditionsStateStorage(), read }
    })
    const service = createCapitalConditionsSnapshotQueryService({
      store,
      isEnabled: async () => false
    })

    await expect(service.query({ asOf: '2026-08-17T01:00:00.000Z' })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'capital-conditions-query-unavailable',
      etf: { state: 'unavailable' }
    })
    expect(read).not.toHaveBeenCalled()
  })

  it('fails closed instead of projecting a future or inconsistent current snapshot', async () => {
    const store = {
      read: async () => ({
        schemaVersion: 1,
        snapshot: { ...snapshot, observedAt: '2026-08-17T02:00:00.000Z', verifiedAt },
        health: { status: 'healthy', lastAttemptAt: verifiedAt, lastSuccessAt: verifiedAt, consecutiveFailures: 0, snapshotReplaceCount: 1, snapshotNoWriteCount: 0, rejectionCount: 0, responseBodyTooLargeCount: 0 }
      })
    } as never
    const service = createCapitalConditionsSnapshotQueryService({ store })

    await expect(service.query({ asOf: '2026-08-17T03:00:00.000Z' })).resolves.toEqual({
      state: 'unavailable', failureCode: 'capital-conditions-query-unavailable', etf: { state: 'unavailable' }
    })
  })

  it('measures the bounded safe DTO and query p95 within their resource budgets', async () => {
    const store = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
    await store.recordSuccess({ snapshot, verifiedAt })
    const service = createCapitalConditionsSnapshotQueryService({ store })
    const samples: number[] = []
    let result: Awaited<ReturnType<typeof service.query>> | undefined

    for (let index = 0; index < 25; index += 1) {
      const startedAt = performance.now()
      result = await service.query({ asOf: '2026-08-17T01:00:00.000Z' })
      samples.push(performance.now() - startedAt)
    }

    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(capitalConditionsSafeQueryPolicy.maximumDtoBytes)
    expect(p95(samples)).toBeLessThanOrEqual(10)
  })
})

function etfWindow(observedAt = verifiedAt, rowCount = 5) {
  const windowAsOf = verifiedAt
  const dates = Array.from({ length: rowCount }, (_, index) => new Date(Date.parse(rowCount === 5 ? '2026-08-12T00:00:00.000Z' : '2026-07-18T00:00:00.000Z') + index * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10))
  const result = buildEtfCurrentStateWindow({
    asOf: windowAsOf,
    completeThrough: dates.at(-1)!,
    completeDates: dates,
    btc: etfFlows('BTC', observedAt, dates),
    eth: etfFlows('ETH', observedAt, dates)
  })
  if (result.state !== 'available') throw new Error('test ETF window must be available')
  return result.window
}

function etfFlows(asset: 'BTC' | 'ETH', observedAt: string, dates: readonly string[]): readonly EtfDailyFlow[] {
  return dates.map((tradingDate, index) => ({
    asset, tradingDate, netFlowUsd: asset === 'BTC' ? index + 1 : -(index + 1), observedAt, fetchedAt: observedAt, source: '0xrouter'
  }))
}

function flowRows(asset: 'BTC' | 'ETH') {
  return Array.from({ length: 5 }, (_, index) => ({
    date: Date.parse(`2026-08-${String(12 + index).padStart(2, '0')}T00:00:00.000Z`),
    change: index + 1,
    changeUsd: asset === 'BTC' ? index + 1 : -(index + 1),
    list: [{ name: 'example', ticker: asset }]
  }))
}

function p95(samples: readonly number[]): number {
  return [...samples].sort((left, right) => left - right)[Math.ceil(samples.length * 0.95) - 1]!
}
