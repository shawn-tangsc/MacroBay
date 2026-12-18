import { describe, expect, it, vi } from 'vitest'

import { createCapitalConditionsRefreshService } from './capitalConditionsRefreshService'
import { parseStablecoinDailyHistory } from './stablecoinCapitalParser'
import { createInMemoryCapitalConditionsStateStorage, createCapitalConditionsCurrentStateStore } from './stablecoinCapitalCurrentStateStore'

function validPayload() {
  return {
    peggedAssets: [
      { id: '1', symbol: 'USDT', pegType: 'peggedUSD', pegMechanism: 'fiat-backed', circulating: { peggedUSD: 200 }, circulatingPrevDay: { peggedUSD: 190 }, circulatingPrevWeek: { peggedUSD: 190 }, circulatingPrevMonth: { peggedUSD: 180 } },
      { id: '2', symbol: 'USDC', pegType: 'peggedUSD', pegMechanism: 'fiat-backed', circulating: { peggedUSD: 110 }, circulatingPrevDay: { peggedUSD: 110 }, circulatingPrevWeek: { peggedUSD: 110 }, circulatingPrevMonth: { peggedUSD: 100 } }
    ]
  }
}

describe('capital conditions refresh service', () => {
  it('does not request or write when the source profile is disabled', async () => {
    const request = vi.fn()
    const write = vi.fn(async () => undefined)
    const service = createCapitalConditionsRefreshService({
      isEnabled: async () => false,
      http: { requestStablecoinPayload: request },
      store: createCapitalConditionsCurrentStateStore({ storage: { read: async () => null, write } }),
      now: () => '2026-08-18T00:00:00.000Z'
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'unavailable' })
    expect(request).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })

  it('keeps invalid source data at zero snapshot writes', async () => {
    const storage = createInMemoryCapitalConditionsStateStorage()
    const service = createCapitalConditionsRefreshService({
      isEnabled: async () => true,
      http: { requestStablecoinPayload: vi.fn(async () => ({ state: 'available' as const, payload: { peggedAssets: [] }, acceptedBytes: 20 })) },
      store: createCapitalConditionsCurrentStateStore({ storage }),
      now: () => '2026-08-18T00:00:00.000Z'
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'unavailable' })
    expect((await storage.read())?.snapshot).toBeUndefined()
  })

  it('writes a valid current snapshot and returns unchanged for an identical poll', async () => {
    const storage = createInMemoryCapitalConditionsStateStorage()
    const service = createCapitalConditionsRefreshService({
      isEnabled: async () => true,
      http: {
        requestStablecoinPayload: vi.fn(async () => ({ state: 'available' as const, payload: validPayload(), acceptedBytes: 200 })),
        requestStablecoinHistoryPayload: vi.fn(async () => ({ state: 'available' as const, payload: historyPayload(), acceptedBytes: 200 }))
      },
      store: createCapitalConditionsCurrentStateStore({ storage }),
      now: () => '2026-08-18T00:00:00.000Z'
    })

    // 第一轮：写库；末两天跟着交回去（首轮没有上一份，所以没有 drift）。
    await expect(service.refresh()).resolves.toEqual({
      state: 'updated',
      verifiedAt: '2026-08-18T00:00:00.000Z',
      lastDays: [
        { tradingDate: '2026-08-16', totalUsd: 104 },
        { tradingDate: '2026-08-17', totalUsd: 105 }
      ]
    })
    // 第二轮：同样的内容 → `unchanged`，但**验证时刻照样前进**（2026-12-02：01:50 那一轮就是
    // 「成功了、判成无变化」，日志里必须能看出这一轮读过），并且交回一份逐日相同的漂移事实。
    await expect(service.refresh()).resolves.toEqual({
      state: 'unchanged',
      verifiedAt: '2026-08-18T00:00:00.000Z',
      lastDays: [
        { tradingDate: '2026-08-16', totalUsd: 104 },
        { tradingDate: '2026-08-17', totalUsd: 105 }
      ],
      drift: { outcome: 'coherent', comparedDays: 5, changedDays: 0, maxDayDeltaRatio: 0, changedBeforeDays: 0 }
    })
    // 总供给＝序列最后一个完整日（08-17）的值，源端的 circulating 不再参与。
    expect((await storage.read())?.snapshot?.coreCurrentUsd).toBe(105)
  })

  it('atomically persists a compact completed-day history alongside the current snapshot', async () => {
    const storage = createInMemoryCapitalConditionsStateStorage()
    // 7 个完整日里有 1 天当基线 → 6 条差值。
    expect(parseStablecoinDailyHistory(historyPayload(), '2026-08-18T12:00:00.000Z')).toHaveLength(5)
    const service = createCapitalConditionsRefreshService({
      isEnabled: async () => true,
      http: {
        requestStablecoinPayload: vi.fn(async () => ({ state: 'available' as const, payload: validPayload(), acceptedBytes: 200 })),
        requestStablecoinHistoryPayload: vi.fn(async () => ({ state: 'available' as const, payload: historyPayload(), acceptedBytes: 200 }))
      },
      store: createCapitalConditionsCurrentStateStore({ storage }),
      now: () => '2026-08-18T12:00:00.000Z'
    })
    await expect(service.refresh()).resolves.toMatchObject({ state: 'updated' })
    expect((await storage.read())?.snapshot?.dailyFlows).toEqual([
      { tradingDate: '2026-08-13', netFlowUsd: 1, totalUsd: 101 },
      { tradingDate: '2026-08-14', netFlowUsd: 1, totalUsd: 102 },
      { tradingDate: '2026-08-15', netFlowUsd: 1, totalUsd: 103 },
      { tradingDate: '2026-08-16', netFlowUsd: 1, totalUsd: 104 },
      { tradingDate: '2026-08-17', netFlowUsd: 1, totalUsd: 105 }
    ])
  })

  it('only validates the transport and parser during a connection probe', async () => {
    const write = vi.fn(async () => undefined)
    const service = createCapitalConditionsRefreshService({
      isEnabled: async () => true,
      http: {
        requestStablecoinPayload: vi.fn(async () => ({ state: 'available' as const, payload: validPayload(), acceptedBytes: 200 })),
        requestStablecoinHistoryPayload: vi.fn(async () => ({ state: 'available' as const, payload: historyPayload(), acceptedBytes: 200 }))
      },
      store: createCapitalConditionsCurrentStateStore({ storage: { read: async () => null, write } }),
      now: () => '2026-08-18T00:00:00.000Z'
    })

    await expect(service.probe()).resolves.toEqual({ state: 'available' })
    expect(write).not.toHaveBeenCalled()
  })
})

function historyPayload() {
  return ['2026-08-12', '2026-08-13', '2026-08-14', '2026-08-15', '2026-08-16', '2026-08-17', '2026-08-18'].map((tradingDate, index) => ({
    date: String(Date.parse(`${tradingDate}T00:00:00.000Z`) / 1_000),
    totalCirculating: { peggedUSD: 100 + index },
    totalCirculatingUSD: { peggedUSD: 100 + index }
  }))
}
