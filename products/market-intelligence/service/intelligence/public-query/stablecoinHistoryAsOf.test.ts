import { describe, expect, it, vi } from 'vitest'

import { snapshotFromStablecoinSeries } from '../../../contracts/stablecoinDailySeries'
import { parseStablecoinDailyHistory } from '../capital-conditions/stablecoinCapitalParser'
import {
  createStablecoinHistoryAsOf,
  stablecoinHistoryAsOfPolicy
} from './stablecoinHistoryAsOf'

/**
 * 回填支路读的就是卡片那条序列（用户 2026-11-25/26 的「一个指标只许一个 universe」）：
 * `stablecoincharts/all`、全部美元稳定币、完整 UTC 日。
 *
 * 这组用例守三件事：
 * - 同一份 payload，**回填的值与卡片由同一条序列派生的值逐分相等**（不是「差不多」）；
 * - 截止日那一天自己永远不进答案（源端当天还在改写）；
 * - 序列答不上来就记缺口——不许退回两只币、一只币、零，或别的什么替代数。
 */
const cutoff = '2026-10-30T00:00:00.000Z'
const later = '2026-10-30T04:48:00.000Z'
const day = 24 * 60 * 60 * 1_000

/** 三根完整日 + 截止日自己那一根（后一根永远不许进答案）。 */
const ALL_SERIES = [
  { date: '2026-10-27', total: 3_100_000_000_000 },
  { date: '2026-10-28', total: 3_102_500_000_000 },
  { date: '2026-10-29', total: 3_108_000_000_000 },
  { date: '2026-10-30', total: 3_109_000_000_000 }
] as const

function payloadOf(rows: readonly { date: string; total: number }[] = ALL_SERIES): unknown {
  return rows.map((row) => ({
    date: String(Date.parse(`${row.date}T00:00:00.000Z`) / 1_000),
    totalCirculatingUSD: { peggedUSD: row.total }
  }))
}

function reader(
  payload: unknown = payloadOf(),
  overrides: Readonly<{ requestHistory?: () => Promise<unknown> }> = {}
) {
  const requestHistory = vi.fn(overrides.requestHistory ?? (async () => ({ state: 'available' as const, payload, acceptedBytes: 1 })))
  return {
    requestHistory,
    read: createStablecoinHistoryAsOf({ requestHistory: requestHistory as never, now: () => Date.parse(later) }).read
  }
}

describe('稳定币回填：与卡片同一条 all 序列', () => {
  it('同一天，回填给出的数与卡片由同一条序列派生的数逐分相等', async () => {
    // 卡片那一路：同一个 parser + 同一个派生函数（`contracts/stablecoinDailySeries.ts`）。
    const rows = parseStablecoinDailyHistory(payloadOf(), later)!
    const card = snapshotFromStablecoinSeries(rows)!
    const answer = await reader().read({ asOf: cutoff })
    expect(answer.state).toBe('available')
    if (answer.state !== 'available') return
    expect(answer.value).toBe(card.coreCurrentUsd)
    // 是最后一根完整日（10/29），不是截止日自己那根 3 109 000 000 000。
    expect(answer.tradingDate).toBe('2026-10-29')
    expect(answer.observedAt).toBe('2026-10-30T00:00:00.000Z')
    expect(answer.sourceUrl).toBe('https://stablecoins.llama.fi/stablecoincharts/all')
    expect(answer.method).toBe(stablecoinHistoryAsOfPolicy.method)
  })

  it('两次读只下载一次：同一份 payload 回答两个截止', async () => {
    const { read, requestHistory } = reader()
    await read({ asOf: cutoff })
    const earlier = await read({ asOf: '2026-10-29T00:00:00.000Z' })
    expect(requestHistory).toHaveBeenCalledTimes(1)
    expect(earlier.state === 'available' ? earlier.value : undefined).toBe(3_102_500_000_000)
  })

  it('序列为空：记缺口，不给一个零、也不退回两只币', async () => {
    const answer = await reader(payloadOf([])).read({ asOf: cutoff })
    expect(answer).toEqual(expect.objectContaining({ state: 'unavailable', gapCode: 'historical-as-of-unavailable' }))
    expect('value' in answer).toBe(false)
  })

  it('只有截止日自己那一根：同样记缺口（那一天还没结束，不算数）', async () => {
    const answer = await reader(payloadOf([{ date: '2026-10-30', total: 3_109_000_000_000 }])).read({ asOf: cutoff })
    expect(answer).toMatchObject({ state: 'unavailable', gapCode: 'historical-as-of-unavailable' })
  })

  it('payload 不是这条序列：记缺口，不猜一个数出来', async () => {
    const answer = await reader({ notASeries: true }).read({ asOf: cutoff })
    expect(answer).toMatchObject({ state: 'unavailable', gapCode: 'historical-api-unavailable' })
  })

  it('请求被拒 / 源关着 / 没接口：都是同一个命名缺口', async () => {
    await expect(reader(payloadOf(), {
      requestHistory: async () => ({ state: 'unavailable' as const, reason: 'response-unavailable' })
    }).read({ asOf: cutoff })).resolves.toMatchObject({ state: 'unavailable', gapCode: 'historical-api-unavailable' })

    const off = createStablecoinHistoryAsOf({ requestHistory: async () => ({ state: 'not-configured' as const }), now: () => Date.parse(later) }).read
    await expect(off({ asOf: cutoff })).resolves.toMatchObject({ state: 'unavailable', gapCode: 'historical-api-unavailable' })

    const unwired = createStablecoinHistoryAsOf({ now: () => Date.parse(later) }).read
    await expect(unwired({ asOf: cutoff })).resolves.toMatchObject({ state: 'unavailable', gapCode: 'historical-api-unavailable' })
  })

  it('asOf 不是规范时刻 / 在未来：先拒，不发请求', async () => {
    const invalid = reader()
    await expect(invalid.read({ asOf: '2026-10-30' })).resolves.toMatchObject({ state: 'unavailable', gapCode: 'invalid-as-of' })
    // 「未来」是相对读取那一刻（04:48Z），不是相对截止：截断后半小时仍应能回答。
    const future = reader()
    await expect(future.read({ asOf: '2026-10-30T05:00:00.000Z' })).resolves.toMatchObject({ state: 'unavailable', gapCode: 'future-as-of' })
    expect(invalid.requestHistory).not.toHaveBeenCalled()
    expect(future.requestHistory).not.toHaveBeenCalled()
  })

  it('失败不被当成答案缓存：下一次读会重新问一次', async () => {
    const requestHistory = vi.fn()
      .mockResolvedValueOnce({ state: 'unavailable' as const, reason: 'response-unavailable' })
      .mockResolvedValueOnce({ state: 'available' as const, payload: payloadOf(), acceptedBytes: 1 })
    const read = createStablecoinHistoryAsOf({ requestHistory: requestHistory as never, now: () => Date.parse(later) }).read
    await expect(read({ asOf: cutoff })).resolves.toMatchObject({ state: 'unavailable' })
    await expect(read({ asOf: cutoff })).resolves.toMatchObject({ state: 'available', value: 3_108_000_000_000 })
    expect(requestHistory).toHaveBeenCalledTimes(2)
  })

  it('观测时刻是那一天的结束（D+1 00:00Z），不是截止时刻', () => {
    expect(Date.parse('2026-10-29T00:00:00.000Z') + day).toBe(Date.parse('2026-10-30T00:00:00.000Z'))
  })
})