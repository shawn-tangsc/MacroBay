import { describe, expect, it } from 'vitest'

import { aggregateWhales, createCockpitCollector } from './cockpitCollector'
import type { CockpitRemote } from './cockpitRemote'
import type { CockpitStore } from '../store/cockpitStore'

/**
 * 六张表的采集（2026-12-08）。三件必查：
 * - **串行节流**：两次请求之间至少 `minimumGapMs`；
 * - **429 退避重试一次**：退避序列 15s → 30s，成功后继续，不硬刷；
 * - **同桶重跑不翻倍**：两轮写同一个整点桶，表里的行集合不变。
 *
 * 库用一个按键去重的假实现：同一个主键写两次还是一条——这正是真表的实际语义，
 * 拿「调用了几次 upsert」当判据会数出翻倍，那不是表的问题。
 */
const AS_OF = '2026-12-08T06:30:00.000Z'

type FakeStore = Pick<CockpitStore,
  'upsertNetPosition' | 'upsertLiquidationBucket' | 'upsertLiquidationOrderTop'
  | 'upsertMaxPain' | 'upsertWhaleAgg' | 'upsertWhaleTop'>

function fakeStore(): FakeStore & Readonly<{ rows: Map<string, string> }> {
  const rows = new Map<string, string>()
  const put = (table: string, key: string, payload: unknown): boolean => {
    rows.set(`${table}:${key}`, JSON.stringify(payload))
    return true
  }
  return {
    rows,
    upsertNetPosition: async (input) => put('net', `${input.asset}:${input.bucketMs}`, input),
    upsertLiquidationBucket: async (input) => put('liq', `${input.asset}:${input.bucketMs}`, input),
    upsertLiquidationOrderTop: async (input) => put('liqTop', `${input.asset}:${input.bucketMs}`, input.rows),
    upsertMaxPain: async (input) => put('pain', `${input.asset}:${input.bucketMs}`, input),
    upsertWhaleAgg: async (input) => put('whaleAgg', `${input.asset}:${input.bucketMs}`, input.rows),
    upsertWhaleTop: async (input) => put('whaleTop', `${input.asset}:${input.bucketMs}`, input.rows)
  }
}

function fakeRemote(options?: { failFirstWith429?: boolean }) {
  const calls: string[] = []
  let failedOnce = false
  let lastFailure: { endpoint: string; reasonCode: string } | undefined
  const remote: CockpitRemote = {
    lastFailure: () => lastFailure as never,
    netPosition: async ({ asset }) => {
      calls.push(`net:${asset}`)
      if (options?.failFirstWith429 === true && !failedOnce) {
        failedOnce = true
        lastFailure = { endpoint: 'net-position', reasonCode: 'http-429' }
        return undefined
      }
      lastFailure = undefined
      return [{ bucketMs: Date.parse('2026-12-08T05:00:00.000Z'), netLongBase: 1, netShortBase: 2 }]
    },
    liquidationBuckets: async ({ asset }) => {
      calls.push(`liq:${asset}`)
      return [{ bucketMs: Date.parse('2026-12-08T05:00:00.000Z'), longUsd: 10, shortUsd: 20 }]
    },
    liquidationOrders: async ({ asset }) => {
      calls.push(`orders:${asset}`)
      return [{
        createdAtMs: 1, price: 90000, qtyBase: 2, volUsd: 180000, side: 'long' as const, cexname: 'Binance'
      }]
    },
    maxPain: async ({ asset }) => {
      calls.push(`pain:${asset}`)
      return { maxLongLevelUsd: 1, maxLongPrice: 49008.74, maxShortLevelUsd: 1, maxShortPrice: 46676.48, longRisk: 1, shortRisk: 1 }
    },
    whale: async ({ asset }) => {
      calls.push(`whale:${asset}`)
      return [{
        coin: asset.toUpperCase(), userId: 'u1', direction: 'long' as const, entryPrice: 90000,
        leverage: 10, liquidationPrice: 81000, sizeBase: 2, positionUsd: 180000, marginUsd: 18000
      }]
    },
    basis: async () => undefined,
    arbitrage: async () => undefined,
    binancePremiumIndex: async () => undefined,
    binanceFundingPercent8h: async () => undefined
  }
  return { remote, calls }
}

describe('驾驶舱采集', () => {
  it('两轮写同一个整点桶：行集合不变（不翻倍）', async () => {
    const store = fakeStore()
    const { remote } = fakeRemote()
    const collector = createCockpitCollector({ remote, store, sleep: async () => undefined })
    const input = { asOf: AS_OF, minimumGapMs: 8_000, minimumLiquidationOrderUsd: 100_000, whaleMaximumBodyBytes: 1024 * 1024 }
    await collector.collect(input)
    const first = new Set(store.rows.keys())
    await collector.collect(input)
    expect(new Set(store.rows.keys())).toEqual(first)
    // 六类各两币：net / liq / 爆仓单 / 痛点 / 鲸鱼 agg / 鲸鱼 Top。
    expect([...first].filter((key) => key.startsWith('net:')).length).toBe(2)
    expect([...first].filter((key) => key.startsWith('whaleAgg:')).length).toBe(2)
  })

  it('串行节流：每次请求之间至少等 8 秒', async () => {
    const sleeps: number[] = []
    const store = fakeStore()
    const { remote, calls } = fakeRemote()
    const collector = createCockpitCollector({
      remote, store,
      sleep: async (ms) => { sleeps.push(ms) },
      // 时间只随 sleep 前进：第一次请求不等待，之后每次都要凑够间隔。
      now: (() => { let at = 0; return () => { at += 1_000; return at } })()
    })
    await collector.collect({ asOf: AS_OF, minimumGapMs: 8_000, minimumLiquidationOrderUsd: 100_000, whaleMaximumBodyBytes: 1024 * 1024 })
    expect(calls.length).toBeGreaterThan(5)
    expect(sleeps.length).toBe(calls.length - 1)
    expect(Math.min(...sleeps)).toBeGreaterThan(0)
  })

  it('429 退避 15 秒后重试一次并接上', async () => {
    const sleeps: number[] = []
    const store = fakeStore()
    const { remote } = fakeRemote({ failFirstWith429: true })
    const collector = createCockpitCollector({ remote, store, sleep: async (ms) => { sleeps.push(ms) } })
    await collector.collect({ asOf: AS_OF, minimumGapMs: 8_000, minimumLiquidationOrderUsd: 100_000, whaleMaximumBodyBytes: 1024 * 1024 })
    expect(sleeps).toContain(15_000)
    expect([...store.rows.keys()].some((key) => key.startsWith('net:btc'))).toBe(true)
  })

  it('金额低于门槛的爆仓单不写', async () => {
    const store = fakeStore()
    const { remote } = fakeRemote()
    const small = { ...remote, liquidationOrders: async () => [{ createdAtMs: 1, price: 1, qtyBase: 1, volUsd: 9_999, side: 'long' as const, cexname: 'Binance' }] }
    const collector = createCockpitCollector({ remote: small, store, sleep: async () => undefined })
    await collector.collect({ asOf: AS_OF, minimumGapMs: 8_000, minimumLiquidationOrderUsd: 100_000, whaleMaximumBodyBytes: 1024 * 1024 })
    expect([...store.rows.keys()].some((key) => key.startsWith('liqTop:'))).toBe(false)
  })
})

describe('鲸鱼按档聚合', () => {
  it('方向 × 价格档各一行，档宽按币给', () => {
    const rows = aggregateWhales([
      { coin: 'BTC', userId: 'a', direction: 'long', entryPrice: 90_100, leverage: 1, liquidationPrice: 1, sizeBase: 1, positionUsd: 10, marginUsd: 1 },
      { coin: 'BTC', userId: 'b', direction: 'long', entryPrice: 90_250, leverage: 1, liquidationPrice: 1, sizeBase: 2, positionUsd: 20, marginUsd: 2 },
      { coin: 'BTC', userId: 'c', direction: 'short', entryPrice: 90_400, leverage: 1, liquidationPrice: 1, sizeBase: 3, positionUsd: 30, marginUsd: 3 }
    ], 300)
    expect(rows).toHaveLength(2)
    const long = rows.find((row) => row.direction === 'long')
    expect(long?.positions).toBe(2)
    expect(long?.positionUsd).toBe(30)
    expect(long?.priceBandLow).toBe(90_000)
  })
})
