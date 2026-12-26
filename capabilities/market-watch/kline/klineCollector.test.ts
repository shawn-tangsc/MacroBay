import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  MARKET_KLINE_COLLECT_JOB_ID,
  MARKET_KLINE_INTERVAL_MS,
  MARKET_KLINE_RETENTION_JOB_ID,
  MARKET_KLINE_SOURCE_ID,
  createFapiKlineClient,
  createMarketCandlesStore,
  createMarketKlineCollector,
  sourceOwnedJobDefinitions,
  syncSourceOwnedJobSchedules
} from '@capabilities/market-watch'

const NOW = Date.parse('2026-12-26T12:35:30Z')
const dirs: string[] = []
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

function row(openMs: number, intervalMs: number, close: string): unknown[] {
  return [openMs, close, close, close, close, '10', openMs + intervalMs - 1, '100', 10, '5', '50', '0']
}

function fakeFapi(input: { clock: () => number }) {
  const urls: string[] = []
  const fetchImpl: typeof fetch = async (raw) => {
    const url = new URL(String(raw))
    urls.push(url.toString())
    if (url.pathname.endsWith('/ticker/price')) {
      return jsonResponse({ symbol: url.searchParams.get('symbol'), price: '50123.45', time: input.clock() - 1000 })
    }
    const symbol = url.searchParams.get('symbol') ?? ''
    const interval = url.searchParams.get('interval') ?? ''
    const intervalMs = MARKET_KLINE_INTERVAL_MS[interval as keyof typeof MARKET_KLINE_INTERVAL_MS]
    const now = input.clock()
    const lastClosed = Math.floor(now / intervalMs) * intervalMs - intervalMs
    const limit = Number(url.searchParams.get('limit') ?? '100')
    if (limit === 1) {
      // forming：当前未收盘那根（closeTime 还在未来）
      return jsonResponse([row(lastClosed + intervalMs, intervalMs, '999')])
    }
    return jsonResponse([
      row(lastClosed, intervalMs, '100.5'),
      // 当前未收盘这一根：collector 必须丢掉
      row(lastClosed + intervalMs, intervalMs, '999')
    ])
  }
  return { fetchImpl, urls }
}

function storeAt() {
  const dir = mkdtempSync(join(tmpdir(), 'mw-kline-collector-'))
  dirs.push(dir)
  return createMarketCandlesStore(join(dir, 'market-candles.sqlite'))
}

describe('BTC/ETH fapi 六档采集：只写已收盘、增量按收盘时刻', () => {
  it('首跑取六档×两品种只落已收盘 bar；同一时刻重跑不外呼；过一根只取该收的档', async () => {
    const store = storeAt()
    let clock = NOW
    const fapi = fakeFapi({ clock: () => clock })
    const client = createFapiKlineClient({ fetch: fapi.fetchImpl, now: () => clock })
    const collector = createMarketKlineCollector({
      store,
      client,
      now: () => clock,
      resolveProfile: async () => ({ enabled: true })
    })
    const first = await collector.run()
    expect(first.state).not.toBe('disabled')
    expect(fapi.urls).toHaveLength(12)
    expect(fapi.urls.every(url => url.startsWith('https://fapi.binance.com/fapi/v1/klines'))).toBe(true)
    for (const symbol of ['BTCUSDT', 'ETHUSDT']) {
      for (const interval of ['1m', '5m', '15m', '1h', '4h', '1d']) {
        const intervalMs = MARKET_KLINE_INTERVAL_MS[interval as keyof typeof MARKET_KLINE_INTERVAL_MS]
        const lastClosed = Math.floor(NOW / intervalMs) * intervalMs - intervalMs
        const rows = store.readRange(symbol, interval, 0, NOW + intervalMs).candles
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({ openMs: lastClosed, close: 100.5, sourceId: MARKET_KLINE_SOURCE_ID })
      }
    }

    const second = await collector.run()
    expect(second).toMatchObject({ state: 'unchanged', requests: 0 })
    expect(fapi.urls).toHaveLength(12)

    clock = Date.parse('2026-12-26T12:40:30Z')
    const third = await collector.run()
    expect(third.state).not.toBe('disabled')
    const newUrls = fapi.urls.slice(12)
    expect(newUrls).toHaveLength(4)
    expect(newUrls.every(url => url.includes('interval=1m') || url.includes('interval=5m'))).toBe(true)
    expect(store.readRange('BTCUSDT', '5m', Date.parse('2026-12-26T12:35:00Z'), Date.parse('2026-12-26T12:35:00Z')).candles).toHaveLength(1)
    store.close()
  })

  it('源关掉一个请求都不发；作业挂在 binance-futures-klines 源下并在关掉时移除排期', async () => {
    const store = storeAt()
    const fapi = fakeFapi({ clock: () => NOW })
    const client = createFapiKlineClient({ fetch: fapi.fetchImpl, now: () => NOW })
    const disabled = createMarketKlineCollector({
      store, client, now: () => NOW, resolveProfile: async () => ({ enabled: false })
    })
    const result = await disabled.run()
    expect(result.state).toBe('disabled')
    expect(fapi.urls).toHaveLength(0)

    const owned = sourceOwnedJobDefinitions[MARKET_KLINE_SOURCE_ID] ?? []
    expect(owned.map(definition => definition.id)).toEqual(
      expect.arrayContaining([MARKET_KLINE_COLLECT_JOB_ID, MARKET_KLINE_RETENTION_JOB_ID])
    )
    const scheduled = new Map<string, unknown>()
    const runtime = {
      setSchedule: (definition: { id: string }) => { scheduled.set(definition.id, definition) },
      removeSchedule: (id: string) => { scheduled.delete(id) }
    } as never
    syncSourceOwnedJobSchedules({ jobRuntime: runtime, sourceId: MARKET_KLINE_SOURCE_ID, enabled: true })
    expect(scheduled.has(MARKET_KLINE_COLLECT_JOB_ID)).toBe(true)
    expect(scheduled.has(MARKET_KLINE_RETENTION_JOB_ID)).toBe(true)
    syncSourceOwnedJobSchedules({ jobRuntime: runtime, sourceId: MARKET_KLINE_SOURCE_ID, enabled: false })
    expect(scheduled.size).toBe(0)
    store.close()
  })

  it('请求治理用本线源 id，不挤进 cross-asset 的 binance-futures-positioning 配额窗口', async () => {
    const enqueued: { sourceId: string; providerId: string }[] = []
    const governanceQueue = {
      enqueue: async (request: { sourceId: string; policy: { providerId: string }; run: () => Promise<unknown> }) => {
        enqueued.push({ sourceId: request.sourceId, providerId: request.policy.providerId })
        return request.run()
      }
    }
    const fapi = fakeFapi({ clock: () => NOW })
    const client = createFapiKlineClient({
      fetch: fapi.fetchImpl,
      now: () => NOW,
      governanceQueue: governanceQueue as never
    })
    const bars = await client.fetchClosedBars({ symbol: 'BTCUSDT', interval: '5m', limit: 5 })
    expect(bars.ok).toBe(true)
    expect(enqueued).toEqual([{ sourceId: MARKET_KLINE_SOURCE_ID, providerId: 'binance' }])
  })

  it('同源最新价读口：fapi ticker price，不拿现货价；失败返回原因码', async () => {
    const fapi = fakeFapi({ clock: () => NOW })
    const client = createFapiKlineClient({ fetch: fapi.fetchImpl, now: () => NOW })
    const quote = await client.fetchQuote('BTCUSDT')
    expect(quote).toMatchObject({ ok: true, price: 50123.45, atMs: NOW - 1000 })
    expect(fapi.urls[0]).toContain('https://fapi.binance.com/fapi/v1/ticker/price')
    expect(fapi.urls[0]).toContain('symbol=BTCUSDT')

    const failed = createFapiKlineClient({
      fetch: async () => jsonResponse({ code: -1003 }, 429, { 'retry-after': '5' }),
      now: () => NOW
    })
    expect(await failed.fetchQuote('BTCUSDT')).toMatchObject({ ok: false, code: 'provider-rate-limited' })
  })

  it('forming 读口：只有 closeTime > now 的未收盘 bar 才返回；已收盘不冒充 forming', async () => {
    const fapi = fakeFapi({ clock: () => NOW })
    const client = createFapiKlineClient({ fetch: fapi.fetchImpl, now: () => NOW })
    const outcome = await client.fetchFormingBar({ symbol: 'BTCUSDT', interval: '5m' })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    const openMs = Date.parse('2026-12-26T12:35:00Z')
    expect(outcome.forming).toMatchObject({
      openMs,
      closeMs: openMs + MARKET_KLINE_INTERVAL_MS['5m'],
      close: 999,
      sourceId: MARKET_KLINE_SOURCE_ID,
      observedAtMs: NOW
    })
    expect(fapi.urls[0]).toContain('/fapi/v1/klines')
    expect(fapi.urls[0]).toContain('limit=1')

    // closeTime 已过：ok 但省略 forming
    const closed = createFapiKlineClient({
      fetch: async () => jsonResponse([row(Date.parse('2026-12-26T12:30:00Z'), 300_000, '100')]),
      now: () => NOW
    })
    expect(await closed.fetchFormingBar({ symbol: 'BTCUSDT', interval: '5m' })).toEqual({ ok: true })

    const limited = createFapiKlineClient({
      fetch: async () => jsonResponse({ code: -1003 }, 429),
      now: () => NOW
    })
    expect(await limited.fetchFormingBar({ symbol: 'BTCUSDT', interval: '5m' }))
      .toMatchObject({ ok: false, code: 'provider-rate-limited' })
  })
})
