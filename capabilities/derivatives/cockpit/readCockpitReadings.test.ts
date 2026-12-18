import { describe, expect, it, vi } from 'vitest'

import { registerSentimentBucketPolicy } from '../contracts/sentimentBucketPort'
import { readCockpitReadings, type CockpitReadDeps } from './readCockpitReadings'

registerSentimentBucketPolicy({
  minimum: 0,
  maximum: 100,
  buckets: [
    { maximum: 24, key: 'extreme-fear', tone: 'down' },
    { maximum: 49, key: 'fear', tone: 'down' },
    { maximum: 50, key: 'neutral', tone: 'flat' },
    { maximum: 74, key: 'greed', tone: 'up' },
    { maximum: 100, key: 'extreme-greed', tone: 'up' }
  ]
})

/**
 * 读口装配（技术文档第二版 §2）。五条必测，全部用**请求计数**断言，不用「两次结果相等」：
 * 1. 库命中 → 零请求；
 * 2. 库里从未有数据 → 现取一次；
 * 3. 429 → 读口只给码，退避归页面（页面状态下 60 秒内不再调读口）；
 * 4. 缺列/坏库 → unavailable，不折成 empty；
 * 5. asset 不符 → 丢弃（这里由「只认本页资产的鲸鱼行」与调用方 asset 校验共同保证）；
 * 另加一条：旧数必须带自己的时刻（`asOf` 不是请求时刻）。
 */
const hour = 3_600_000
const asOf = '2026-12-08T08:30:00.000Z'
const asOfMs = Date.parse(asOf)
const bucketMs = Math.floor(asOfMs / hour) * hour - hour
const windowMs = 24 * hour

const emptyStore = (): Record<string, ReturnType<typeof vi.fn>> => ({
  readNetPositionSeries: vi.fn(async () => ({ state: 'empty' as const })),
  readLiquidationBuckets: vi.fn(async () => ({ state: 'empty' as const })),
  readMaxPain: vi.fn(async () => ({ state: 'empty' as const })),
  readWhaleAgg: vi.fn(async () => ({ state: 'empty' as const })),
  readWhaleTop: vi.fn(async () => ({ state: 'empty' as const }))
})

function remoteSpy(overrides: Partial<CockpitReadDeps['remote']> = {}) {
  return {
    netPosition: vi.fn(async () => [{ bucketMs, netLongBase: -156.2, netShortBase: 205.9 }]),
    liquidationBuckets: vi.fn(async () => Array.from({ length: 24 }, (_, index) => ({
      bucketMs: bucketMs - (23 - index) * hour, longUsd: 100, shortUsd: 50
    }))),
    maxPain: vi.fn(async () => ({ maxLongPrice: 49_008, maxShortPrice: 46_676, range: '24h' })),
    whale: vi.fn(async () => [{
      coin: 'BTC', direction: 'short' as const, entryPrice: 47_328, leverage: 13,
      liquidationPrice: 57_291, sizeBase: 1_891, positionUsd: 89_656_224, marginUsd: 6_896_632
    }]),
    basis: vi.fn(async () => ({ basisRate: -0.0006, futuresPrice: 47_297, indexPrice: 47_325 })),
    arbitrage: vi.fn(async () => ({ venues: { binance: 0.0001, bybit: 0.0002, okx: 0.0003 } })),
    markPrice: vi.fn(async () => 47_455),
    binanceFundingPercent8h: vi.fn(async () => 0.0009),
    // 既有采集的 15 分钟收盘价（97 根 → 出 96 个收益）。
    closes15m: vi.fn(async () => {
      let price = 100
      return Array.from({ length: 97 }, () => { price *= 1.001; return price })
    }),
    sentiment: vi.fn(async () => ({ score: 55, asOf: new Date(bucketMs).toISOString() })),
    // 清算地图档位：现价 47,455 下方一条带、上方一条带。
    liquidationLevels: vi.fn(async () => [
      { price: 45_000, notionalUsd: 8.0e8 },
      { price: 49_500, notionalUsd: 4.0e8 }
    ]),
    // 持仓名义额：24 小时前 3.00B → 现在 3.09B（+3%）。
    openInterest: vi.fn(async () => ({ notionalUsd: 3.09e9, ago24hUsd: 3.0e9 })),
    ...overrides
  }
}

function deps(overrides: Readonly<{ store?: Record<string, ReturnType<typeof vi.fn>>; remote?: ReturnType<typeof remoteSpy>; failureCode?: string }> = {}): CockpitReadDeps {
  const store = overrides.store ?? emptyStore()
  const remote = overrides.remote ?? remoteSpy()
  return {
    store: store as unknown as CockpitReadDeps['store'],
    // 三条序列、末点同一个桶（不同桶的话读口判「判不出」，那也是对的）。
    ratioSeries: async () => ({
      state: 'available' as const,
      points: {
        topPositions: [{ observedAt: new Date(bucketMs).toISOString(), ratio: 1.65 }],
        topAccounts: [{ observedAt: new Date(bucketMs).toISOString(), ratio: 1.94 }],
        allAccounts: [{ observedAt: new Date(bucketMs).toISOString(), ratio: 1.62 }]
      }
    }),
    remote,
    ...(overrides.failureCode === undefined ? {} : { failureCode: overrides.failureCode })
  }
}

describe('readCockpitReadings', () => {
  it('库命中：净头寸/爆仓/痛点/鲸鱼一次远程请求都不发', async () => {
    const store = emptyStore()
    store.readNetPositionSeries = vi.fn(async () => ({ state: 'available' as const, value: [{ bucketMs, netLongBase: -1, netShortBase: 2 }] })) as never
    store.readLiquidationBuckets = vi.fn(async () => ({ state: 'available' as const, value: [{ bucketMs, longUsd: 10, shortUsd: 20 }] })) as never
    store.readMaxPain = vi.fn(async () => ({ state: 'available' as const, value: [{ bucketMs, range: '24h', maxLongPrice: 1, maxShortPrice: 2, maxLongLevelUsd: 3, maxShortLevelUsd: 4, longRisk: 0.5, shortRisk: 0.5 }] })) as never
    store.readWhaleAgg = vi.fn(async () => ({ state: 'available' as const, value: [1] as never })) as never
    store.readWhaleTop = vi.fn(async () => ({ state: 'available' as const, value: [1] as never })) as never
    const remote = remoteSpy()
    const read = await readCockpitReadings({ asset: 'btc', asOf }, deps({ store, remote }))
    expect(read.netPosition.state).toBe('ready')
    expect(remote.netPosition).toHaveBeenCalledTimes(0)
    expect(remote.liquidationBuckets).toHaveBeenCalledTimes(0)
    expect(remote.maxPain).toHaveBeenCalledTimes(0)
    expect(remote.whale).toHaveBeenCalledTimes(0)
    // 没库的两段照旧现取一次（那是打开时取，不是库命中）。
    expect(remote.basis).toHaveBeenCalledTimes(1)
  })

  it('库里从未有数据：各现取一次，并把覆盖小时数与多空额汇总出来', async () => {
    const remote = remoteSpy()
    const read = await readCockpitReadings({ asset: 'btc', asOf }, deps({ remote }))
    expect(remote.netPosition).toHaveBeenCalledTimes(1)
    expect(remote.liquidationBuckets).toHaveBeenCalledTimes(1)
    expect(read.netPosition.state).toBe('ready')
    expect(read.liquidation.state).toBe('ready')
    if (read.liquidation.state !== 'ready') return
    expect(read.liquidation.value.coverageHours).toBe(24)
    expect(read.liquidation.value.longUsd24h).toBe(2_400)
    expect(read.liquidation.value.shortUsd24h).toBe(1_200)
  })

  it('429：读口只回失败码，退避归页面（页面在冷却期内不再调它）', async () => {
    const read = await readCockpitReadings({ asset: 'btc', asOf }, deps({
      failureCode: 'oxrouter-429',
      remote: remoteSpy({ netPosition: vi.fn(async () => undefined) })
    }))
    expect(read.netPosition).toMatchObject({ state: 'unavailable', failureCode: 'oxrouter-429' })
    // DTO 不带任何「limit/backoff」字段：那是页面状态。
    expect(Object.keys(read)).not.toContain('rateLimited')
  })

  it('坏库/缺列：unavailable，不折成 empty', async () => {
    const store = emptyStore()
    store.readNetPositionSeries = vi.fn(async () => ({ state: 'unavailable' as const })) as never
    const remote = remoteSpy({ netPosition: vi.fn(async () => undefined) })
    const read = await readCockpitReadings({ asset: 'btc', asOf }, deps({ store, remote }))
    expect(read.netPosition).toMatchObject({ state: 'unavailable' })
  })

  it('asset 不符：鲸鱼段只认本页资产，别的币的行一律丢掉', async () => {
    const remote = remoteSpy({
      whale: vi.fn(async () => [
        { coin: 'BTC', direction: 'long' as const, entryPrice: 47_328, leverage: 13, liquidationPrice: 57_291, sizeBase: 1, positionUsd: 100, marginUsd: 10 },
        { coin: 'ETH', direction: 'short' as const, entryPrice: 1_453, leverage: 8, liquidationPrice: 1_200, sizeBase: 1, positionUsd: 200, marginUsd: 20 }
      ])
    })
    const read = await readCockpitReadings({ asset: 'btc', asOf }, deps({ remote }))
    expect(read.whale.state).toBe('ready')
    if (read.whale.state !== 'ready') return
    expect(read.whale.value.longPositions).toBe(1)
    expect(read.whale.value.shortPositions).toBe(0)

    // 鲸鱼中位价偏离现价 >20% → 整段 unavailable + 具名码（不是画出来再补一句）。
    const farWhale = remoteSpy({
      whale: vi.fn(async () => [
        { coin: 'BTC', direction: 'long' as const, entryPrice: 30_000, leverage: 3, liquidationPrice: 20_000, sizeBase: 1, positionUsd: 100, marginUsd: 10 }
      ])
    })
    const far = await readCockpitReadings({ asset: 'btc', asOf }, deps({ remote: farWhale }))
    expect(far.whale).toMatchObject({ state: 'unavailable', failureCode: 'whale-price-mismatch' })
  })

  it('旧数带自己的时刻：asOf 不是请求时刻', async () => {
    const store = emptyStore()
    const olderBucket = bucketMs - 2 * hour
    store.readNetPositionSeries = vi.fn(async () => ({ state: 'available' as const, value: [{ bucketMs: olderBucket, netLongBase: 1, netShortBase: 2 }] })) as never
    const read = await readCockpitReadings({ asset: 'btc', asOf }, deps({ store }))
    if (read.netPosition.state !== 'ready') throw new Error('应当 ready')
    expect(read.netPosition.asOf).toBe(new Date(olderBucket).toISOString())
    expect(read.netPosition.asOf).not.toBe(asOf)
    expect(read.netPosition.stale).toBe(false)
  })

  it('波动率四态：正常出数、不足 90 根带 coverage-incomplete、读不到 unavailable、坏形状 shape-rejected', async () => {
    const ok = await readCockpitReadings({ asset: 'btc', asOf }, deps({}))
    expect(ok.volatility.state).toBe('ready')
    if (ok.volatility.state === 'ready') {
      expect(ok.volatility.value.expectedBars).toBe(96)
      expect(ok.volatility.value.bars).toBe(97)
    }

    const short = await readCockpitReadings({ asset: 'btc', asOf }, deps({
      remote: remoteSpy({ closes15m: vi.fn(async () => Array.from({ length: 60 }, (_, index) => 100 + index)) })
    }))
    expect(short.volatility).toMatchObject({ state: 'unavailable', failureCode: 'coverage-incomplete' })

    const unreadable = await readCockpitReadings({ asset: 'btc', asOf }, deps({
      remote: remoteSpy({ closes15m: vi.fn(async () => undefined) })
    }))
    expect(unreadable.volatility.state).toBe('unavailable')

    const broken = await readCockpitReadings({ asset: 'btc', asOf }, deps({
      remote: remoteSpy({ closes15m: vi.fn(async () => Array.from({ length: 97 }, (_, index) => (index === 5 ? 0 : 100 + index))) })
    }))
    expect(broken.volatility).toMatchObject({ state: 'unavailable', failureCode: 'shape-rejected' })
  })

  it('情绪四态：正常落档、越界判不出、读不到 unavailable、旧数带自己的时刻', async () => {
    const ok = await readCockpitReadings({ asset: 'btc', asOf }, deps({}))
    expect(ok.sentiment.state).toBe('ready')
    if (ok.sentiment.state === 'ready') expect(ok.sentiment.value).toMatchObject({ score: 55, bucket: 'greed' })

    const outOfRange = await readCockpitReadings({ asset: 'btc', asOf }, deps({
      remote: remoteSpy({ sentiment: vi.fn(async () => ({ score: 101, asOf })) })
    }))
    expect(outOfRange.sentiment.state).toBe('unavailable')

    const missing = await readCockpitReadings({ asset: 'btc', asOf }, deps({
      remote: remoteSpy({ sentiment: vi.fn(async () => undefined) })
    }))
    expect(missing.sentiment.state).toBe('unavailable')

    // 日频：数据时刻可以老到 30 小时仍不算过期（36h 一档），且 asOf 用数据自己的时刻。
    const olderAsOf = new Date(asOfMs - 30 * hour).toISOString()
    const stale = await readCockpitReadings({ asset: 'btc', asOf }, deps({
      remote: remoteSpy({ sentiment: vi.fn(async () => ({ score: 55, asOf: olderAsOf })) })
    }))
    expect(stale.sentiment.state).toBe('ready')
    if (stale.sentiment.state === 'ready') {
      expect(stale.sentiment.asOf).toBe(olderAsOf)
      expect(stale.sentiment.stale).toBe(false)
    }
  })
})
