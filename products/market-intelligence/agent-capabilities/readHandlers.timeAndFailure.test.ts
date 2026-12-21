import { describe, expect, it, vi } from 'vitest'

import { handleGetCrossAssetSnapshot } from './readHandlers'
import { recordCrossAssetFailure } from '@capabilities/market-watch'
import { allSources } from '@capabilities/data-sources/browser'
import { dailyPulseFailureOf, handleGetDailyPulseWithDeps, type DailyPulseReadDeps } from '@capabilities/intelligence'

/**
 * 工具边界的两件事（用户 2026-12-13）：
 *
 * ① **时间入参先规范成 UTC**：跨资产查询只认 `...T00:13:00.000Z` 这种形状，模型传 `2026-12-14 00:13`、
 *    无 Z、`+08:00` 都会被 `parseCrossAssetInput` 拒成 `invalid-query`——原来原样往下传，于是三个窗口
 *    一起变成「读不到」。这一层规范化之后，合法时刻写法一律能读。
 * ② **每一行给自己具名的失败码与来源**：`query-failed` 不许再从工具输出进模型嘴里；`capital-gate`
 *    只用于「前置条件没满足」，与「这一行的源没数据」区分开。
 */
const CANONICAL = '2026-12-13T16:10:00.000Z'

function depsOf(overrides: Record<string, unknown> = {}): never {
  return {
    getAppLanguage: async () => 'zh-CN',
    macroCalendarOps: {},
    crossAssetOps: { readState: async () => 'configured', readEnabled: async () => true, readLeaseState: async () => 'active' },
    intelligenceModule: {
      publicQueryService: {
        // 真实读口的脾气：非规范 UTC 直接拒（`parseCrossAssetInput`），规范化之后才读得到。
        // `publicQueryService` 的脾气：查询抛错时它接住、返回 undefined（`threw:<code>` 记在别处）。
        queryCrossAssetSnapshot: vi.fn(async ({ asOf }: { asOf: string }) => {
          if (!/Z$/u.test(asOf)) return undefined
          return { asOf, marker: 'snapshot' }
        })
      },
      ...overrides
    }
  } as never
}

describe('get_cross_asset_snapshot：时间规范化与逐窗口失败码', () => {
  it('任意合法 RFC3339 写法都规范成 UTC 再交给读口', async () => {
    const deps = depsOf()
    const result = await handleGetCrossAssetSnapshot({ range: '24h', asOf: '2026-12-14T00:13:00+08:00' }, deps) as {
      state: string; window: string; snapshot: { asOf: string }
    }
    expect(result.state).toBe('available')
    // 窗口跟着这次请求走：一次回答只属于一个窗口。
    expect(result.window).toBe('24h')
    // 交给读口的是规范 UTC（16:13Z），不是模型传进来的那个串。
    expect(result.snapshot.asOf).toBe('2026-12-13T16:13:00.000Z')
  })

  it('本地写法也照样能读（规范化不是拒绝），只有解析不出来才具名拒绝', async () => {
    // `2026-12-14 00:13` 是今天真机上被原样传下去的那一个：以前三窗全灭，规范化之后读得到。
    const local = await handleGetCrossAssetSnapshot({ range: '1h', asOf: '2026-12-14 00:13' }, depsOf()) as { state: string }
    expect(local.state).toBe('available')
    for (const bad of ['not-a-time', '']) {
      await expect(handleGetCrossAssetSnapshot({ range: '1h', asOf: bad }, depsOf()))
        .rejects.toThrow('cross-asset-invalid-as-of')
    }
  })

  it('一个窗口失败，不许把另外两个也说成不可用；失败原因按窗口交出去', async () => {
    const deps = depsOf({
      publicQueryService: {
        queryCrossAssetSnapshot: vi.fn(async ({ range, asOf }: { range: string; asOf: string }) => {
          if (!/Z$/u.test(asOf)) return undefined
          if (range === '7d') { recordCrossAssetFailure('threw:invalid-query'); return undefined }
          return { asOf }
        })
      }
    }) as never
    // 先让 7d 失败（记录下失败原因），再问另外两个窗口：它们不许被那一次失败连坐。
    const week = await handleGetCrossAssetSnapshot({ range: '7d', asOf: CANONICAL }, deps) as { state: string; window: string; reason: string }
    const oneHour = await handleGetCrossAssetSnapshot({ range: '1h', asOf: CANONICAL }, deps) as { state: string; window: string }
    const day = await handleGetCrossAssetSnapshot({ range: '24h', asOf: CANONICAL }, deps) as { state: string; window: string }
    expect([oneHour.state, day.state]).toEqual(['available', 'available'])
    expect([oneHour.window, day.window]).toEqual(['1h', '24h'])
    expect(week.state).toBe('unavailable')
    expect(week.window).toBe('7d')
    // 失败原因是具名的（不是一句笼统的 unavailable），这条链以前拿不到直证。
    expect(week.reason).toBe('threw:invalid-query')
  })
})

describe('daily_pulse：每一行给自己的失败码与来源', () => {
  it('query-failed 换成逐行具名码，并带来源', () => {
    expect(dailyPulseFailureOf({ id: 'fear-greed', reason: 'query-failed' })).toEqual({ code: 'fear-greed-read-failed', source: 'fear-greed-index' })
    expect(dailyPulseFailureOf({ id: 'funding-btc', reason: 'query-failed' })).toEqual({ code: 'funding-rate-read-failed', source: 'funding-rate-history' })
    expect(dailyPulseFailureOf({ id: 'funding-eth', reason: 'query-failed' })).toEqual({ code: 'funding-rate-read-failed', source: 'funding-rate-history' })
    expect(dailyPulseFailureOf({ id: 'stablecoin', reason: 'query-failed' })).toEqual({ code: 'stablecoin-read-failed', source: 'stablecoin-supply' })
    expect(dailyPulseFailureOf({ id: 'etf-btc', reason: 'etf-unavailable' })).toEqual({ code: 'etf-read-failed', source: 'etf-flows' })
  })

  it('capital-gate 只留给「确实是闸」，不与「这一行没数据」混成一个码', () => {
    expect(dailyPulseFailureOf({ id: 'etf-btc', reason: 'capital-gate' })).toEqual({ code: 'capital-gate', source: 'capital-conditions' })
    expect(dailyPulseFailureOf({ id: 'stablecoin', reason: 'not-collected' })).toEqual({ code: 'not-collected', source: 'stablecoin-supply' })
    expect(dailyPulseFailureOf({ id: 'fear-greed' })).toBeUndefined()
  })

  it('一行读失败时，另外几行不被连坐，且输出里没有笼统的 query-failed', async () => {
    const productDeps = depsOf({
      publicQueryService: {
        queryCrossAssetSnapshot: vi.fn(async () => undefined),
        // 费率读失败；恐惧贪婪与资金面照常（空态，不是失败）。
        queryFundingRateHistory: vi.fn(async () => { throw new Error('boom') }),
        queryFearGreedSnapshot: vi.fn(async ({ asOf }: { asOf: string }) => ({ state: 'empty', asOf })),
        queryCapitalConditionsSnapshot: vi.fn(async ({ asOf }: { asOf: string }) => ({ state: 'empty', asOf }))
      },
      newsSentiment: {}
      // 读不到 reader 开关时按「全开」处理（`dailyBriefingEnabledFromProfiles(undefined)`），
      // 否则六行都会落成 source-disabled，看不出「谁失败了」。
    })
    const module = (productDeps as unknown as {
      intelligenceModule: {
        publicQueryService: DailyPulseReadDeps['publicQueryService']
        newsSentiment: DailyPulseReadDeps['newsSentiment']
      }
    }).intelligenceModule
    const result = await handleGetDailyPulseWithDeps({ asOf: CANONICAL }, {
      publicQueryService: module.publicQueryService,
      newsSentiment: module.newsSentiment,
      sourceDeclarations: () => allSources()
    }) as {
      readings: readonly { id: string; state: string; reason?: string; source?: string }[]
    }
    const byId = new Map(result.readings.map(row => [row.id, row]))
    // 费率两行带自己的码与来源。
    for (const id of ['funding-btc', 'funding-eth']) {
      expect(byId.get(id)?.reason).toBe('funding-rate-read-failed')
      expect(byId.get(id)?.source).toBe('funding-rate-history')
    }
    // 其余行各自是它们自己的状态，没有跟着变成「费率读失败」。
    expect(byId.get('fear-greed')?.reason).toBe('not-collected')
    expect(byId.get('stablecoin')?.reason).toBe('not-collected')
    // 笼统码彻底不出现。
    expect(result.readings.some(row => row.reason === 'query-failed')).toBe(false)
  })
})
