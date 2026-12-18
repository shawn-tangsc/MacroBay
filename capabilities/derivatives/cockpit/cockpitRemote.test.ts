import { describe, expect, it } from 'vitest'

import { cockpitRemotePolicy, createCockpitRemote, cockpitWindow } from './cockpitRemote'

/**
 * 九段取数（2026-12-08）。三件必查，每件对着一次真机：
 * - 路径带上 `/futures`（少了它就是 400 `Endpoint group 'hyperliquid' is not allowed`）；
 * - 多币种响应**一次请求服务两个币**（否则一次打开两只卡就多花两次额度）；
 * - 读不到回 `undefined`，不拿空数组冒充「确实没有」。
 *
 * 夹具按真实响应形状写：net-position 是 `[秒, 净多, 净空]`，鲸鱼 `size` 负数是空头，
 * max-pain 一档一行且带 `symbol`。
 */
const KEY = 'test-token'

function remoteWith(handler: (url: string) => Readonly<{ status: number; body: string }>) {
  const urls: string[] = []
  const remote = createCockpitRemote({
    getApiKey: async () => KEY,
    request: async ({ url }) => {
      urls.push(url)
      const result = handler(url)
      return result.status === 200
        ? { ok: true as const, body: result.body }
        : { ok: false as const, reason: `http-${result.status}` }
    },
    now: () => 1_000
  })
  return { remote, urls }
}

describe('驾驶舱远端取数', () => {
  it('净头寸：走 v2 端点、1h 整点窗口、按秒传参', async () => {
    const { remote, urls } = remoteWith(() => ({
      status: 200,
      body: JSON.stringify({ code: 200, data: [[1796680800, -156.211, 205.9635]] })
    }))
    const read = await remote.netPosition({ asset: 'btc', asOf: '2026-12-08T06:30:00.000Z' })
    expect(read).toEqual([{ bucketMs: 1796680800000, netLongBase: -156.211, netShortBase: 205.9635 }])
    expect(urls[0]).toContain('/cexdata/futures/v2/net-position/history')
    expect(urls[0]).toContain('pair=BTCUSDT')
    expect(urls[0]).toContain('interval=1h')
    expect(cockpitWindow('2026-12-08T06:30:00.000Z')).toEqual({
      // 末点对齐 06:00Z，起点往前推 24 根。
      startTime: Math.floor((Date.parse('2026-12-08T06:00:00.000Z') - 24 * 3_600_000) / 1_000),
      endTime: Math.floor(Date.parse('2026-12-08T06:00:00.000Z') / 1_000)
    })
  })

  it('鲸鱼：一份全币种响应服务两个币，只发一次请求', async () => {
    const { remote, urls } = whaleRemote()
    const btc = await remote.whale({ asset: 'btc', asOf: '2026-12-08T06:30:00.000Z' })
    const eth = await remote.whale({ asset: 'eth', asOf: '2026-12-08T06:30:00.000Z' })
    expect(btc?.map((row) => row.coin)).toEqual(['BTC', 'BTC'])
    expect(eth?.map((row) => row.coin)).toEqual(['ETH'])
    expect(urls.filter((url) => url.includes('/hyperliquid/whale-position'))).toHaveLength(1)
    expect(urls[0]).toContain('/cexdata/futures/hyperliquid/whale-position')
  })

  it('最大痛点：多币种一档一行，按 symbol 取本币', async () => {
    const { remote } = remoteWith(() => ({
      status: 200,
      body: JSON.stringify({
        code: 200,
        data: [
          { symbol: 'ETH', maxLongLiquidationLevel: 10, maxLongLiquidationPrice: 1500, maxShortLiquidationLevel: 10, maxShortLiquidationPrice: 1400, longRisk: 1, shortRisk: 1 },
          { symbol: 'BTC', maxLongLiquidationLevel: 41665420, maxLongLiquidationPrice: 49008.74, maxShortLiquidationLevel: 41879175, maxShortLiquidationPrice: 46676.48, longRisk: 1, shortRisk: 1 }
        ]
      })
    }))
    const btc = await remote.maxPain({ asset: 'btc', asOf: '2026-12-08T06:30:00.000Z' })
    expect(btc?.maxLongPrice).toBe(49008.74)
    expect(btc?.maxShortPrice).toBe(46676.48)
  })

  it('429 只回 undefined 并记原因码，不编数', async () => {
    const entries: string[] = []
    const remote = createCockpitRemote({
      getApiKey: async () => KEY,
      request: async () => ({ ok: false as const, reason: 'http-429' }),
      log: (entry) => { entries.push(`${entry.endpoint}:${entry.reasonCode}`) }
    })
    expect(await remote.liquidationBuckets({ asset: 'btc', asOf: '2026-12-08T06:30:00.000Z' })).toBeUndefined()
    expect(entries).toEqual(['liquidation-buckets:http-429'])
    expect(remote.lastFailure()?.reasonCode).toBe('http-429')
  })

  it('没配密钥：一次请求都不发', async () => {
    let calls = 0
    const remote = createCockpitRemote({
      getApiKey: async () => '',
      request: async () => { calls += 1; return { ok: true as const, body: '{}' } }
    })
    expect(await remote.arbitrage({ asset: 'btc', asOf: '2026-12-08T06:30:00.000Z' })).toBeUndefined()
    expect(calls).toBe(0)
  })

  it('跨所费率：同所只取一条，venues 是小数费率', async () => {
    const { remote } = remoteWith((url) => url.includes('/funding-rate/arbitrage')
      ? {
          status: 200,
          body: JSON.stringify({
            code: 200,
            data: [
              { symbol: 'BTCUSDT', exchangeName: 'Binance', fundingRate: 0.0001, threeDayFundingRate: 0.0001 },
              { symbol: 'BTCUSDT', exchangeName: 'Binance', fundingRate: 0.0009, threeDayFundingRate: 0.0009 },
              { symbol: 'BTCUSDT', exchangeName: 'OKX', fundingRate: 0.0002, threeDayFundingRate: 0.0002 },
              { symbol: 'ETHUSDT', exchangeName: 'OKX', fundingRate: 0.0003, threeDayFundingRate: 0.0003 }
            ]
          })
        }
      : { status: 200, body: '{}' })
    const read = await remote.arbitrage({ asset: 'btc', asOf: '2026-12-08T06:30:00.000Z' })
    expect(read?.venues).toEqual({ Binance: 0.0001, OKX: 0.0002 })
  })

  it('基差不带凭据：币安公开接口，末条三字段', async () => {
    const { remote, urls } = remoteWith(() => ({
      status: 200,
      body: JSON.stringify([{
        indexPrice: '90100.5', futuresPrice: '90146.0', basis: '45.5', basisRate: '0.0005',
        timestamp: 1796680800000
      }])
    }))
    const read = await remote.basis({ asset: 'btc', asOf: '2026-12-08T06:30:00.000Z' })
    expect(read).toEqual({ basisRate: 0.0005, futuresPrice: 90146, indexPrice: 90100.5 })
    expect(urls[0]).toContain(cockpitRemotePolicy.binance.basis)
  })
})

function whaleRemote() {
  const rows = [
    { coin: 'BTC', userId: 'u1', entryPrice: 90000, leverage: 10, liquidationPrice: 81000, size: 2, positionUsd: 180000, margin: 18000 },
    { coin: 'BTC', userId: 'u2', entryPrice: 91000, leverage: 20, liquidationPrice: 87000, size: -1, positionUsd: 91000, margin: 4550 },
    { coin: 'ETH', userId: 'u3', entryPrice: 1500, leverage: 5, liquidationPrice: 1200, size: 100, positionUsd: 150000, margin: 30000 }
  ]
  return remoteWith(() => ({ status: 200, body: JSON.stringify({ code: 200, data: rows }) }))
}
