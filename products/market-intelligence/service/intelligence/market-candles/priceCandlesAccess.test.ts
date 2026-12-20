import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  createPriceCandlesAccess,
  handleGetPriceCandles as capabilityHandler,
  setPriceCandlesToolAccess
} from '@capabilities/market-watch'

/**
 * 端到端：**生产链路真的走到**「按需取一段 K 线」这一条，而不是判据自己成立。
 *
 * 2026-12-10 的教训：能力目录、handler、wiring 三处任何一处没接上，
 * 「判据对、接线没到」在屏幕上就是「这个口没有」。这条用例走的是
 * handler → intelligenceModule.priceCandles → access → service → client 的整条链。
 */
const DAY = 86_400_000
const NOW = Date.parse('2026-12-12T12:00:00Z')
const dirs: string[] = []

afterEach(() => {
  setPriceCandlesToolAccess(undefined)
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

const handleGetPriceCandles = (
  input: unknown,
  deps: { priceCandles: ReturnType<typeof createPriceCandlesAccess> }
) => {
  setPriceCandlesToolAccess(deps.priceCandles)
  return capabilityHandler(input)
}

function barsBody(): unknown {
  const values: Record<string, string>[] = []
  for (let day = 1; day <= 11; day += 1) {
    values.push({
      datetime: `2026-12-${String(day).padStart(2, '0')}`,
      open: '100', high: '102', low: '99', close: '101', volume: '1000'
    })
  }
  // 今天这根未收盘：必须被丢掉，不能算缺口，也不能因此外呼。
  values.push({ datetime: '2026-12-12', open: '101', high: '105', low: '100', close: '104', volume: '500' })
  return { status: 'ok', values }
}

type FetchSeam = (url: string) => Promise<Readonly<{ status: number; body: unknown }>>

function accessWith(options: {
  enabled?: boolean
  apiKey?: string
  nowMs?: () => number
  fetch?: FetchSeam
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mc-access-'))
  dirs.push(dir)
  return createPriceCandlesAccess({
    dataDir: dir,
    now: options.nowMs ?? (() => NOW),
    profileStore: {
      resolveProfile: async () => ({ sourceId: 'twelve-data-market', enabled: options.enabled ?? true, credentialRef: 'twelve-data-market' })
    } as never,
    credentialStore: {
      getByRef: async () => (options.apiKey === undefined ? { apiKey: 'k' } : { apiKey: options.apiKey })
    } as never,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch })
  })
}

const deps = (priceCandles: ReturnType<typeof createPriceCandlesAccess>) => ({ priceCandles }) as never
const RANGE = { symbol: 'QQQ', interval: '1d', from: '2026-11-20T00:00:00.000Z', to: '2026-12-12T23:59:59.000Z' }

describe('get_price_candles：工具面接的是同一条按需取数链', () => {
  it('第一次问取到数据，同区间第二次问不再外呼；今天未收盘那根不出现', async () => {
    let calls = 0
    const access = accessWith({ fetch: async () => { calls += 1; return { status: 200, body: barsBody() } } })
    const first = await handleGetPriceCandles(RANGE, deps(access)) as Record<string, unknown>
    const second = await handleGetPriceCandles(RANGE, deps(access)) as Record<string, unknown>
    expect(first).toMatchObject({ state: 'available', symbol: 'QQQ', interval: '1d' })
    expect(calls).toBe(1)
    const candles = second['candles'] as { date: string; close: number }[]
    expect(candles).toHaveLength(11)
    expect(candles.some((candle) => candle.date === '2026-12-12')).toBe(false)
    expect(candles.at(-1)).toMatchObject({ date: '2026-12-11', close: 101 })
    expect(second['sourceIds']).toEqual(['twelve-data-market'])
    expect(typeof second['fetchedAt']).toBe('string')
  })

  it('源被关掉：一个外呼都不发，回 source-disabled（不许折成「没有数据」）', async () => {
    let calls = 0
    const access = accessWith({ enabled: false, fetch: async () => { calls += 1; return { status: 200, body: barsBody() } } })
    const result = await handleGetPriceCandles(RANGE, deps(access)) as Record<string, unknown>
    expect(result).toMatchObject({ state: 'unavailable', failureCode: 'source-disabled' })
    expect(calls).toBe(0)
  })

  it('凭据没了：回 credential-invalid，同样不外呼', async () => {
    let calls = 0
    const access = accessWith({ apiKey: '', fetch: async () => { calls += 1; return { status: 200, body: barsBody() } } })
    const result = await handleGetPriceCandles(RANGE, deps(access)) as Record<string, unknown>
    expect(result).toMatchObject({ state: 'unavailable', failureCode: 'credential-invalid' })
    expect(calls).toBe(0)
  })

  it('超出回溯上限：回 before-retention，不静默截断、不打第三方', async () => {
    let calls = 0
    const access = accessWith({ fetch: async () => { calls += 1; return { status: 200, body: barsBody() } } })
    const result = await handleGetPriceCandles(
      { ...RANGE, from: new Date(NOW - 500 * DAY).toISOString() },
      deps(access)
    ) as Record<string, unknown>
    expect(result).toMatchObject({ state: 'unavailable', failureCode: 'before-retention' })
    expect(calls).toBe(0)
  })

  it('已有旧段但这次补失败：state=partial，同时带 failureCode 与 fetchedAt', async () => {
    let nowMs = NOW
    let failNext = false
    const access = accessWith({
      nowMs: () => nowMs,
      fetch: async () => {
        if (failNext) return { status: 500, body: undefined }
        return { status: 200, body: barsBody() }
      }
    })
    const first = await handleGetPriceCandles(RANGE, deps(access)) as Record<string, unknown>
    expect(first['state']).toBe('available')
    // 越过 TTL（6 小时）后补取失败：给了旧段，但必须说清「这次没补上」。
    nowMs = NOW + 7 * 60 * 60 * 1000
    failNext = true
    const second = await handleGetPriceCandles(RANGE, deps(access)) as Record<string, unknown>
    expect(second['state']).toBe('partial')
    expect(second['failureCode']).toBe('provider-unavailable')
    expect(typeof second['fetchedAt']).toBe('string')
    expect((second['candles'] as unknown[]).length).toBe(11)
  })

  it('区间倒置：直接拒，不猜调用方想要哪一段', async () => {
    const access = accessWith({ fetch: async () => ({ status: 200, body: barsBody() }) })
    await expect(handleGetPriceCandles({ ...RANGE, from: RANGE.to, to: RANGE.from }, deps(access)))
      .rejects.toThrow('price-candles-invalid-range')
  })
})
