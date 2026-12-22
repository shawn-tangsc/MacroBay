import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { createMarketCandlesStore } from '@capabilities/market-watch'
import { createMarketCandlesRateLimiter } from '@capabilities/market-watch'
import { createPriceCandlesService } from '@capabilities/market-watch'
import { createTwelveDataCandlesClient } from '@capabilities/market-watch'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-12T12:00:00Z')
const dirs: string[] = []

function storeAt(): ReturnType<typeof createMarketCandlesStore> {
  const dir = mkdtempSync(join(tmpdir(), 'mc-'))
  dirs.push(dir)
  return createMarketCandlesStore(join(dir, 'market-candles.sqlite'))
}

afterEach(() => { while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true }) })

/** 造一段「已收盘」的日线：从 12-01 到 12-11，共 11 根。 */
function barsBody(): unknown {
  const values = [] as Record<string, string>[]
  for (let day = 1; day <= 11; day += 1) {
    const date = `2026-12-${String(day).padStart(2, '0')}`
    values.push({ datetime: date, open: '100', high: '102', low: '99', close: '101', volume: '1000' })
  }
  // 今天这根未收盘：必须被丢掉，不算缺口。
  values.push({ datetime: '2026-12-12', open: '101', high: '105', low: '100', close: '104', volume: '500' })
  return { status: 'ok', values }
}

describe('price candles: 按需取数', () => {
  it('同一区间第二次提问不打第三方（外呼计数为 1）', async () => {
    const store = storeAt()
    let calls = 0
    const client = createTwelveDataCandlesClient({
      now: () => NOW,
      fetch: async () => { calls += 1; return { status: 200, body: barsBody() } },
    })
    const service = createPriceCandlesService({
      store, client, now: () => NOW, credential: () => 'k',
      limiter: createMarketCandlesRateLimiter({ store, now: () => NOW }),
    })
    const range = { symbol: 'QQQ', interval: '1d', fromMs: NOW - 20 * DAY, toMs: NOW }
    const first = await service.get(range)
    const second = await service.get(range)
    expect(first.state).toBe('available')
    expect(second.state).toBe('available')
    expect(calls).toBe(1)
    // 今天那根未收盘的没有进表：11 根，不是 12 根。
    expect(second.candles).toHaveLength(11)
    store.close()
  })

  it('限流器：第 9 次必被挡住（分钟窗口 8 次）', () => {
    const store = storeAt()
    const limiter = createMarketCandlesRateLimiter({ store, now: () => NOW })
    const verdicts = Array.from({ length: 9 }, () => limiter.take('twelve-data-market'))
    expect(verdicts.slice(0, 8).every(verdict => verdict.ok)).toBe(true)
    expect(verdicts[8]!.ok).toBe(false)
    if (!verdicts[8]!.ok) expect(verdicts[8]!.reason).toBe('per-minute')
    store.close()
  })

  it('日额度落库：跨进程（同一库）继续计数', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mc-'))
    dirs.push(dir)
    const path = join(dir, 'market-candles.sqlite')
    const first = createMarketCandlesStore(path)
    const limiterA = createMarketCandlesRateLimiter({ store: first, now: () => NOW })
    for (let index = 0; index < 8; index += 1) limiterA.take('twelve-data-market')
    first.close()

    const second = createMarketCandlesStore(path)
    const limiterB = createMarketCandlesRateLimiter({ store: second, now: () => NOW })
    expect(limiterB.take('twelve-data-market').ok).toBe(false)
    second.close()
  })

  it('补失败时给旧段、但带失败码（不写成 available）', async () => {
    const store = storeAt()
    let attempt = 0
    const client = createTwelveDataCandlesClient({
      now: () => NOW,
      fetch: async () => { attempt += 1; return attempt === 1 ? { status: 200, body: barsBody() } : { status: 500, body: {} } },
    })
    let clock = NOW
    const service = createPriceCandlesService({
      store, client, now: () => clock, credential: () => 'k',
      limiter: createMarketCandlesRateLimiter({ store, now: () => clock }),
    })
    const range = { symbol: 'QQQ', interval: '1d', fromMs: NOW - 20 * DAY, toMs: NOW }
    await service.get(range)
    clock = NOW + 7 * 60 * 60 * 1000 // 越过 TTL
    const second = await service.get(range)
    expect(second.state).toBe('partial')
    expect(second.failureCode).toBe('provider-unavailable')
    expect(second.candles.length).toBeGreaterThan(0)
    store.close()
  })

  it('品种不在闭集或粒度不支持：不发请求', async () => {
    const store = storeAt()
    let calls = 0
    const client = createTwelveDataCandlesClient({ now: () => NOW, fetch: async () => { calls += 1; return { status: 200, body: barsBody() } } })
    const service = createPriceCandlesService({
      store, client, now: () => NOW, credential: () => 'k',
      limiter: createMarketCandlesRateLimiter({ store, now: () => NOW }),
    })
    const bad = await service.get({ symbol: 'AAPL', interval: '1d', fromMs: NOW - DAY, toMs: NOW })
    const badInterval = await service.get({ symbol: 'QQQ', interval: '5min', fromMs: NOW - DAY, toMs: NOW })
    expect(bad.failureCode).toBe('instrument-unsupported')
    expect(badInterval.failureCode).toBe('interval-unsupported')
    expect(calls).toBe(0)
    store.close()
  })
})
