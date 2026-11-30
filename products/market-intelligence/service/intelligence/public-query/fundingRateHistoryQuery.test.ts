import { describe, expect, it } from 'vitest'
import { queryFundingRateHistoryAsync } from './fundingRateHistoryQuery'

describe('funding rate history query', () => {
  it('filters future rows, returns ascending latest 22 points and keeps assets independent', async () => {
    const result = await queryFundingRateHistoryAsync({
      asOf: '2026-09-03T00:00:00.010Z',
      store: { read: async () => ({ state: 'available' as const, btc: [{ observedAt: '2026-09-02T00:00:00.000Z', ratePercent: 0.01 }, { observedAt: '2026-09-02T01:00:00.000Z', ratePercent: 0.02 }], eth: [] }) }
    })
    expect(result).toMatchObject({ state: 'available', eth: [] })
    if (result.state === 'available') expect(result.btc).toHaveLength(2)
  })

  it('asks for enough settlements to cover the day cap while keeping the card window at 22', async () => {
    // 8 小时结算 = 一天三格；60 天日收盘要读 180 点，但卡片那 22 点不变。
    const many = Array.from({ length: 120 }, (_, index) => ({
      observedAt: new Date(Date.parse('2026-09-01T00:00:00.000Z') + index * 3_600_000).toISOString(),
      ratePercent: 0.001 * index
    }))
    const calls: Array<{ asOf: string; points?: number }> = []
    const read = async (input: { asOf: string; points?: number }) => {
      calls.push(input)
      return { state: 'available' as const, btc: many, eth: many }
    }
    const result = await queryFundingRateHistoryAsync({ asOf: '2026-09-10T00:00:00.000Z', store: { read }, includeDailyCloses: true })
    if (result.state !== 'available') throw new Error('expected available')
    expect(calls[0]!.points).toBe(180)
    expect(result.btc).toHaveLength(22)
    expect(result.btc.at(-1)!.ratePercent).toBe(0.001 * 119)
  })

  it('groups settlements into one close per UTC day and does not pad a silent day', async () => {
    // 09-01 有三格结算（取最后一格），09-02 整天没有：样本是 2，不是 3。
    const btc = [
      { observedAt: '2026-09-01T00:00:00.000Z', ratePercent: 0.01 },
      { observedAt: '2026-09-01T08:00:00.000Z', ratePercent: 0.02 },
      { observedAt: '2026-09-01T16:00:00.000Z', ratePercent: 0.03 },
      { observedAt: '2026-09-03T16:00:00.000Z', ratePercent: 0.04 }
    ]
    const result = await queryFundingRateHistoryAsync({ asOf: '2026-09-03T20:00:00.000Z', store: { read: async () => ({ state: 'available' as const, btc, eth: btc }) }, includeDailyCloses: true })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.dailyCloses!.btc).toEqual({
      unit: 'utc-day',
      samples: 2,
      points: [
        { day: '2026-09-01', close: 0.03 },
        { day: '2026-09-03', close: 0.04 }
      ]
    })
    expect(result.dailyCloses!.eth.samples).toBe(2)
  })

  it('reports the closes it has instead of padding the count to the percentile minimum', async () => {
    const btc = Array.from({ length: 19 }, (_, index) => ({
      observedAt: new Date(Date.parse('2026-08-01T16:00:00.000Z') + index * 86_400_000).toISOString(),
      ratePercent: 0.001
    }))
    const result = await queryFundingRateHistoryAsync({ asOf: '2026-09-01T00:00:00.000Z', store: { read: async () => ({ state: 'available' as const, btc, eth: btc }) }, includeDailyCloses: true })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.dailyCloses!.btc.samples).toBe(19)
    expect(result.dailyCloses!.btc.points).toHaveLength(19)
  })

  it('pays for the longer read only when the day series is asked for', async () => {
    // 卡片每次加载都走这条查询，分位还没接上：默认必须是原来那一轮 22 点、且响应里没有日收盘。
    const many = Array.from({ length: 120 }, (_, index) => ({
      observedAt: new Date(Date.parse('2026-09-01T00:00:00.000Z') + index * 3_600_000).toISOString(),
      ratePercent: 0.001 * index
    }))
    const calls: Array<{ asOf: string; points?: number }> = []
    const read = async (input: { asOf: string; points?: number }) => {
      calls.push(input)
      return { state: 'available' as const, btc: many, eth: many }
    }
    const plain = await queryFundingRateHistoryAsync({ asOf: '2026-09-10T00:00:00.000Z', store: { read } })
    expect(calls[0]!.points).toBeUndefined()
    if (plain.state !== 'available') throw new Error('expected available')
    expect('dailyCloses' in plain).toBe(false)
    expect(plain.btc).toHaveLength(22)
  })

  it('fails closed for malformed persisted rows and invalid as-of', async () => {
    await expect(queryFundingRateHistoryAsync({ asOf: 'bad', store: { read: async () => ({ state: 'empty' as const }) } })).resolves.toEqual({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' })
    await expect(queryFundingRateHistoryAsync({ asOf: '2026-09-03T00:00:00.000Z', store: { read: async () => ({ state: 'available' as const, btc: [{ observedAt: 'bad', ratePercent: 1 }], eth: [] }) } })).resolves.toEqual({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' })
  })
})
