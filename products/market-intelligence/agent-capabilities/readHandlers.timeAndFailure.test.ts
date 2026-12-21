import { describe, expect, it, vi } from 'vitest'

import { allSources } from '@capabilities/data-sources/browser'
import { dailyPulseFailureOf, handleGetDailyPulseWithDeps, type DailyPulseReadDeps } from '@capabilities/intelligence'

/**
 * 工具边界（用户 2026-12-13）：每一行给自己具名的失败码与来源——`query-failed` 不许再从工具输出进
 * 模型嘴里；`capital-gate` 只用于「前置条件没满足」，与「这一行的源没数据」区分开。
 * （跨资产快照工具的时间规范化与逐窗口失败码用例已随能力工具迁入
 * `capabilities/market-watch/tools/crossAssetSnapshotTool.test.ts`。）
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
