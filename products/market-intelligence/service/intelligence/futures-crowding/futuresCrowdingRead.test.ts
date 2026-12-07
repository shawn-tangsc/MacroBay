import { describe, expect, it, vi } from 'vitest'

import { createFuturesCrowdingRead, futuresCrowdingRequestCount, futuresCrowdingWindow } from './futuresCrowdingRead'

const asOf = '2026-12-07T05:20:00.000Z'
const hour = 3_600_000
const asOfMs = Date.parse(asOf)

/** 一条端点回 500 条 1 小时 K 线，形状照 2026-12-07 的实测（`time` 毫秒、比值是字符串）。 */
function series(count = 200, base = 1.2) {
  return {
    code: 200,
    msg: 'success',
    data: Array.from({ length: count }, (_, index) => ({
      time: asOfMs - (count - 1 - index) * hour,
      open: '1.1', high: '1.3', low: '1.0', close: String(base)
    }))
  }
}

const mapPayload = {
  code: 200,
  msg: 'success',
  data: {
    lastPrice: 47_767, rangeHigh: 53_012, rangeLow: 40_705,
    data: [
      { instrument: { symbol: 'BTC', CexName: 'Binance' },
        liqMap_Lv2: { '45479': [[45_479, 23_745_794.9, null, null]], '44301': [[44_301, 10_512_500, null, null]] } },
      { instrument: { symbol: 'BTC', CexName: 'OKX' }, liqMap_Lv2: { '45479': [[45_479, 1, null, null]] } }
    ]
  }
}

function build(respond: (url: string) => unknown) {
  const urls: string[] = []
  const request = vi.fn(async ({ url }: { url: string; apiKey: string }) => {
    urls.push(url)
    const payload = respond(url)
    if (payload === undefined) return { ok: false as const, reason: 'request-failed' }
    return { ok: true as const, body: JSON.stringify(payload) }
  })
  const read = createFuturesCrowdingRead({ request, getApiKey: async () => 'test-key' })
  return { read, urls, request }
}

describe('合约拥挤度两条端点的采集', () => {
  it('窗口按 endTime 倒推、对齐整小时、正好 168 根', () => {
    const window = futuresCrowdingWindow(asOf)!
    // 源上 startTime 不生效，所以边界只能自己算；跨度 7 天 = 168 根 × 1 小时，不触发它的 300 根校验。
    expect(window.endTime * 1_000).toBe(Math.floor(asOfMs / hour) * hour)
    expect((window.endTime - window.startTime) * 1_000).toBe(7 * 24 * hour)
  })

  it('多空比打三个端点、带单所与交易对，合一份 DTO', async () => {
    const { read, urls } = build(() => series())
    const result = await read.ratios({ asOf, asset: 'btc' })
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.asset).toBe('btc')
    expect(Object.keys(result.points).sort()).toEqual(['allAccounts', 'topAccounts', 'topPositions'])
    expect(futuresCrowdingRequestCount.ratios).toBe(3)
    expect(urls).toHaveLength(3)
    for (const url of urls) {
      // 单所：`cexname` 只接受一个交易所，逗号多值会被源在请求处理前拒掉。
      expect(url).toContain('cexname=Binance')
      expect(url).not.toContain('cexname=Binance%2C')
      expect(url).toContain('pair=BTCUSDT')
      expect(url).toContain('interval=1h')
    }
    expect(urls.some(url => url.includes('top-long-short-position-ratio'))).toBe(true)
    expect(urls.some(url => url.includes('global-long-short-account-ratio'))).toBe(true)
  })

  it('ETH 换交易对，不换端点', async () => {
    const { read, urls } = build(() => series())
    await read.ratios({ asOf, asset: 'eth' })
    expect(urls.every(url => url.includes('pair=ETHUSDT'))).toBe(true)
  })

  it('三条里任一条失败就整份读不到，不拿另两条顶', async () => {
    let call = 0
    const { read } = build(() => (++call === 2 ? undefined : series()))
    const result = await read.ratios({ asOf, asset: 'btc' })
    expect(result.state).toBe('unavailable')
  })

  it('清算地图只打一次、只认 7d 与 Binance 那一项', async () => {
    const { read, urls } = build(() => mapPayload)
    const result = await read.liquidationMap({ asOf, asset: 'btc' })
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.levels).toHaveLength(2)
    expect(result.lastPrice).toBe(47_767)
    expect(urls).toHaveLength(1)
    expect(urls[0]).toContain('range=7d')
    // 聚合口径不可信：这里只取 Binance 那一项，OKX 的 1 不进结果。
    expect(result.levels[1]!.notionalUsd).toBe(23_745_794.9)
  })

  it('拿不到密钥或网络失败都归到读不到，不抛到采集路径', async () => {
    const read = createFuturesCrowdingRead({
      request: async () => { throw new Error('network down') },
      getApiKey: async () => 'k'
    })
    // 传输层抛异常也算读不到：不把它放进采集路径。
    await expect(read.ratios({ asOf, asset: 'btc' })).resolves.toMatchObject({ state: 'unavailable' })
    const noKey = createFuturesCrowdingRead({
      request: async () => ({ ok: true as const, body: '{}' }),
      getApiKey: async () => { throw new Error('credential-not-configured') }
    })
    await expect(noKey.liquidationMap({ asOf, asset: 'btc' })).resolves.toMatchObject({ state: 'unavailable' })
  })

  it('清算地图按资产取币种：ETH 不许拿 BTC 的地图', async () => {
    // 真机 bug：`mapUrl()` 把币种写死成 BTC，切到 ETH 也请求 BTC 的地图——成功也是错的。
    const { read, urls } = build(() => mapPayload)
    await read.liquidationMap({ asOf, asset: 'eth' })
    const ethUrl = urls.find((url) => url.includes('aggregated-map'))!
    expect(ethUrl).toContain('coin=ETH')
    const btc = build(() => mapPayload)
    await btc.read.liquidationMap({ asOf, asset: 'btc' })
    expect(btc.urls.find((url) => url.includes('aggregated-map'))!).toContain('coin=BTC')
  })

  it('读失败记一条结构化日志：429 记 http-429，且日志里没有 token', async () => {
    // 真机「清算层这次没读到」查不出原因：失败被吞成 undefined。现在留一条可检索的标记。
    const logs: Record<string, unknown>[] = []
    const read = createFuturesCrowdingRead({
      request: async () => ({ ok: false as const, reason: 'http-429' }),
      getApiKey: async () => 'secret-token-value',
      log: (entry) => logs.push(entry)
    })
    await expect(read.liquidationMap({ asOf, asset: 'btc' })).resolves.toMatchObject({ state: 'unavailable' })
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({
      marker: 'MI_FUTURES_CROWDING_READ_FAILED', endpoint: 'liquidation-map', reasonCode: 'http-429'
    })
    expect(JSON.stringify(logs)).not.toContain('secret-token-value')
  })

  it('失败原因分得开：4xx / 5xx / 网络 / 解析 / 缺钥匙', async () => {
    const codeOf = async (request: () => Promise<{ ok: false; reason: string }>): Promise<unknown> => {
      const logs: Record<string, unknown>[] = []
      const read = createFuturesCrowdingRead({
        request, getApiKey: async () => 'k', log: (entry) => logs.push(entry)
      })
      await read.liquidationMap({ asOf, asset: 'btc' })
      return logs[0]
    }
    expect(await codeOf(async () => ({ ok: false as const, reason: 'http-403' }))).toMatchObject({ reasonCode: 'http-4xx' })
    expect(await codeOf(async () => ({ ok: false as const, reason: 'http-503' }))).toMatchObject({ reasonCode: 'http-5xx' })
    expect(await codeOf(async () => ({ ok: false as const, reason: 'request-failed' }))).toMatchObject({ reasonCode: 'network' })
    // 缺钥匙：请求前就断了，也要留一条 missing-key。
    const logs: Record<string, unknown>[] = []
    const noKey = createFuturesCrowdingRead({
      request: async () => ({ ok: true as const, body: '{}' }),
      getApiKey: async () => { throw new Error('credential-not-configured') },
      log: (entry) => logs.push(entry)
    })
    await noKey.liquidationMap({ asOf, asset: 'btc' })
    expect(logs[0]).toMatchObject({ marker: 'MI_FUTURES_CROWDING_READ_FAILED', reasonCode: 'missing-key' })
  })
})
