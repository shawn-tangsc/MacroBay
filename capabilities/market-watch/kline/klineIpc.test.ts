import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  MARKET_KLINE_SOURCE_ID,
  configureMarketWatchRuntime,
  createMarketCandlesStore,
  createMarketKlineRuntime
} from '@capabilities/market-watch'

vi.mock('electron', () => ({ net: { fetch: () => Promise.reject(new Error('offline-in-test')) } }))

const AS_OF = '2026-12-26T12:35:30.000Z'
const NOW = Date.parse(AS_OF)
const dirs: string[] = []
afterEach(() => {
  configureMarketWatchRuntime(undefined)
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function configureWithIpc(dataDir: string): Map<string, (payload: unknown) => unknown | Promise<unknown>> {
  const handlers = new Map<string, (payload: unknown) => unknown | Promise<unknown>>()
  const jobRuntime = new Proxy(
    { listSchedules: () => [], listRuns: () => [] },
    { get: (target, key) => (target as Record<string, unknown>)[key as string] ?? vi.fn(async () => undefined) }
  )
  configureMarketWatchRuntime({
    productId: 'market-intelligence',
    dataDir,
    now: () => AS_OF,
    newId: () => 'fixed-id',
    jobRuntime,
    platformFetch: async () => { throw new Error('offline-in-test') },
    getNetworkSettings: async () => ({}),
    getTimeZone: () => 'UTC',
    ipc: {
      register: (productId: string, method: string, handler: (payload: unknown) => unknown | Promise<unknown>) => {
        expect(productId).toBe('market-intelligence')
        handlers.set(method, handler)
      }
    },
    notifications: { submit: async () => ({ accepted: true }) },
    readPorts: {
      get: (capabilityId: string) => {
        if (capabilityId === 'data-sources') {
          return {
            crossAssetProfiles: {
              getProfile: async () => undefined,
              resolveProfile: async (sourceId: string) => ({
                sourceId, enabled: sourceId === MARKET_KLINE_SOURCE_ID, credentialRef: null
              })
            },
            sourceCredentials: { getByRef: async () => null },
            requestGovernanceQueue: { enqueue: async (request: { run: () => Promise<unknown> }) => request.run(), close: () => undefined }
          }
        }
        if (capabilityId === 'event-watch') return { queryMarketCalendarMonth: () => ({ state: 'unavailable', failureCode: 'query-unavailable' }) }
        if (capabilityId === 'briefing') return { installBriefBackfill: () => undefined }
        return undefined
      }
    },
    analysisRepository: {
      getEventGroup: () => undefined,
      listRuns: () => [],
      listEventGroups: () => [],
      appendEventGroup: () => undefined,
      latestQueuedReadingScenarioIndex: () => undefined
    }
  } as never)
  return handlers
}

describe('K 线两条 IPC：query 与 drawings', () => {
  it('注册两条方法；query 读本地六档并带 quote；drawings 走独立库 CRUD', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mw-kline-ipc-'))
    dirs.push(dataDir)
    const store = createMarketCandlesStore(join(dataDir, 'market-candles.sqlite'))
    const openMs = Date.parse('2026-12-26T12:30:00Z')
    store.appendClosed([{
      symbol: 'BTCUSDT', interval: '5m', openMs, sourceId: MARKET_KLINE_SOURCE_ID,
      open: 100, high: 101, low: 99, close: 100.5, volume: 10, observedAtMs: NOW - 1000
    }], NOW)
    store.close()

    const handlers = configureWithIpc(dataDir)
    expect(handlers.has('intelligence.kline.query')).toBe(true)
    expect(handlers.has('intelligence.kline.drawings')).toBe(true)

    const query = await handlers.get('intelligence.kline.query')!({
      symbol: 'BTCUSDT', interval: '5m',
      fromMs: Date.parse('2026-12-26T12:00:00Z'), toMs: NOW
    }) as Record<string, unknown>
    expect(query).toMatchObject({ state: 'available', symbol: 'BTCUSDT', interval: '5m' })
    expect((query['bars'] as unknown[]).length).toBe(1)
    // platformFetch 离线：quote 失败只影响 quote 自己
    expect(query['quote']).toMatchObject({ state: 'unavailable', sourceId: MARKET_KLINE_SOURCE_ID, failureCode: 'provider-unavailable' })

    const invalid = await handlers.get('intelligence.kline.query')!({ symbol: 'NOPE' }) as Record<string, unknown>
    expect(invalid).toMatchObject({ state: 'unavailable', failureCode: 'invalid-request' })

    const drawings = handlers.get('intelligence.kline.drawings')!
    const empty = await drawings({ action: 'list', symbol: 'BTCUSDT' }) as Record<string, unknown>
    expect(empty).toMatchObject({ state: 'available', drawings: [], aiLines: { state: 'not-integrated' } })
    const saved = await drawings({
      action: 'save',
      drawing: { symbol: 'BTCUSDT', kind: 'horizontal', anchors: [{ timeMs: 1000, price: '100.5' }] }
    }) as Record<string, unknown>
    expect(saved['state']).toBe('available')
    const savedList = saved['drawings'] as { id: string }[]
    expect(savedList).toHaveLength(1)
    const listed = await drawings({ action: 'list', symbol: 'BTCUSDT' }) as Record<string, unknown>
    expect((listed['drawings'] as unknown[]).length).toBe(1)
    const deleted = await drawings({ action: 'delete', id: savedList[0]!.id }) as Record<string, unknown>
    expect(deleted['state']).toBe('available')
    expect((deleted['drawings'] as unknown[]).length).toBe(0)
    // 插件 kind：2 点 fib 与 3 点 parallel-channel 都能存；旧 horizontal 仍可读
    const fib = await drawings({
      action: 'save',
      drawing: {
        symbol: 'BTCUSDT', kind: 'fib-retracement',
        anchors: [{ timeMs: 1, price: '50000' }, { timeMs: 2, price: '51000' }]
      }
    }) as Record<string, unknown>
    expect(fib['saved']).toMatchObject({ kind: 'fib-retracement' })
    expect((fib['saved'] as { anchors: unknown[] }).anchors).toHaveLength(2)
    const channel = await drawings({
      action: 'save',
      drawing: {
        symbol: 'ETHUSDT', kind: 'parallel-channel',
        anchors: [
          { timeMs: 1, price: '3000' }, { timeMs: 2, price: '3100' }, { timeMs: 3, price: '3200' }
        ]
      }
    }) as Record<string, unknown>
    expect(channel['saved']).toMatchObject({ kind: 'parallel-channel' })
    expect((channel['saved'] as { anchors: unknown[] }).anchors).toHaveLength(3)
    const listedEth = await drawings({ action: 'list', symbol: 'ETHUSDT' }) as Record<string, unknown>
    expect((listedEth['drawings'] as unknown[]).length).toBe(1)
    // AI 来源不能从用户库写入
    const ai = await drawings({
      action: 'save',
      drawing: { origin: 'ai', symbol: 'BTCUSDT', kind: 'horizontal', anchors: [{ timeMs: 1, price: '1' }] }
    }) as Record<string, unknown>
    expect(ai).toMatchObject({ state: 'unavailable', failureCode: 'invalid-drawing' })
    // 非法 action 具名失败
    const bad = await drawings({ action: 'purge-all' }) as Record<string, unknown>
    expect(bad).toMatchObject({ state: 'unavailable', failureCode: 'invalid-request' })
  })

  it('运行时 wiring：forming 与 quote 同源返回；源关掉时零外呼、closed bars 仍可读', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mw-kline-runtime-'))
    dirs.push(dataDir)
    const store = createMarketCandlesStore(join(dataDir, 'market-candles.sqlite'))
    const openMs = Date.parse('2026-12-26T12:30:00Z')
    store.appendClosed([{
      symbol: 'BTCUSDT', interval: '5m', openMs, sourceId: MARKET_KLINE_SOURCE_ID,
      open: 100, high: 101, low: 99, close: 100.5, volume: 10, observedAtMs: NOW - 1000
    }], NOW)
    store.close()
    const payload = { symbol: 'BTCUSDT', interval: '5m', fromMs: Date.parse('2026-12-26T12:00:00Z'), toMs: NOW }
    const formingOpen = Date.parse('2026-12-26T12:35:00Z')
    const fetchImpl: typeof fetch = async (raw) => {
      const url = new URL(String(raw))
      if (url.pathname.endsWith('/ticker/price')) {
        return new Response(JSON.stringify({ symbol: 'BTCUSDT', price: '100.7', time: NOW - 1000 }), { status: 200 })
      }
      const intervalMs = 300_000
      const closeTime = formingOpen + intervalMs - 1
      return new Response(JSON.stringify([[formingOpen, '100.5', '101', '100', '100.7', '5', closeTime]]), { status: 200 })
    }
    const enabled = createMarketKlineRuntime({
      dataDir: () => dataDir,
      resolveProfile: async () => ({ enabled: true }),
      fetch: fetchImpl,
      now: () => NOW
    })
    const result = await enabled.query(payload)
    expect(result.state).toBe('available')
    expect(result.forming).toMatchObject({
      openMs: formingOpen, closeMs: formingOpen + 300_000, close: 100.7,
      sourceId: MARKET_KLINE_SOURCE_ID, observedAtMs: NOW
    })
    expect(result.bars.map(bar => bar.openMs)).toEqual([openMs])
    expect(result.quote).toMatchObject({ state: 'available', price: 100.7, atMs: NOW - 1000 })
    enabled.dispose()

    let calls = 0
    const disabled = createMarketKlineRuntime({
      dataDir: () => dataDir,
      resolveProfile: async () => ({ enabled: false }),
      fetch: async () => { calls += 1; return new Response('[]', { status: 200 }) },
      now: () => NOW
    })
    const blocked = await disabled.query(payload)
    expect(calls).toBe(0)
    expect(blocked.state).toBe('available')
    expect(blocked.bars).toHaveLength(1)
    expect(blocked.forming).toBeUndefined()
    expect(blocked.quote).toMatchObject({ state: 'unavailable', failureCode: 'source-disabled' })
    disabled.dispose()
  })
})
