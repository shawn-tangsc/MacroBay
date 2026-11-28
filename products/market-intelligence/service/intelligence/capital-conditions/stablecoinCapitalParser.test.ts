import { describe, expect, it } from 'vitest'

import { parseStablecoinCapitalSnapshot, parseStablecoinDailyHistory } from './stablecoinCapitalParser'

describe('parseStablecoinCapitalSnapshot', () => {
  it('verifies the core identity; the settled numbers still come only from the series', () => {
    // 用户 2026-11-25/26：已结算的总供给与三格全部由逐日序列派生，这一层不参与。
    // 2026-11-28 起多读一样东西：盘中总供给（`circulating.peggedUSD` 求和），供「今日盘中」那一行用。
    // 源端的 prev* 锚点仍然一个都不读——改它们不影响任何面。
    expect(parseStablecoinCapitalSnapshot(validPayload())).toEqual({ state: 'available', liveTotalUsd: 315 })
    const absurd = validPayload()
    const first = absurd.peggedAssets[0] as Record<string, unknown>
    first.circulating = { peggedUSD: -1 }
    first.circulatingPrevDay = { peggedUSD: 1e15 }
    first.circulatingPrevWeek = { peggedUSD: 1e15 }
    first.circulatingPrevMonth = { peggedUSD: 1e15 }
    // 盘中总供给读不出合规的数就不给（不是 0、也不是「部分和」）：`-1` 这类值让整条缺席。
    expect(parseStablecoinCapitalSnapshot(absurd)).toEqual({ state: 'available' })
  })

  it('counts only USD-pegged assets: a euro stablecoin has no peggedUSD and must not blank the total', () => {
    // 真实响应里混着 peggedEUR / peggedJPY 等非美元稳定币，它们的 `circulating.peggedUSD` 本来就不存在。
    // 「全有才算」只对**美元锚**那批成立——否则整条会被一个欧元币卡成「拿不到」（真机上就是这么翻的车）。
    const payload = validPayload()
    ;(payload.peggedAssets as unknown[]).push({
      id: '5', symbol: 'EURC', pegType: 'peggedEUR', pegMechanism: 'fiat-backed', circulating: { peggedEUR: 9_999 }
    })
    expect(parseStablecoinCapitalSnapshot(payload)).toEqual({ state: 'available', liveTotalUsd: 315 })
  })

  it('sums today’s live supply over every pegged asset, and refuses half a sum', () => {
    // 用户 2026-11-28：「只要数据能拿到，就显示」。任何一个资产报不出数就整条不显示——
    // 拿部分和冒充总数，就是又造一个和官网对不上的数。
    expect(parseStablecoinCapitalSnapshot(validPayload())).toEqual({ state: 'available', liveTotalUsd: 315 })
    const partial = validPayload()
    ;(partial.peggedAssets as unknown[]).push({
      id: '4', symbol: 'BROKEN', pegType: 'peggedUSD', pegMechanism: 'fiat-backed', circulating: {}
    })
    expect(parseStablecoinCapitalSnapshot(partial)).toEqual({ state: 'available' })
  })

  it.each([
    ['missing core entry', { peggedAssets: [usdt()] }],
    ['duplicate core entry', { peggedAssets: [usdt(), usdt(), usdc()] }],
    ['conflicting duplicate core identity', { peggedAssets: [usdt(), usdt({ symbol: 'USDTX' }), usdc()] }],
    ['symbol drift', { peggedAssets: [usdt({ symbol: 'USDTX' }), usdc()] }],
    ['peg type drift', { peggedAssets: [usdt({ pegType: 'peggedEUR' }), usdc()] }],
    ['peg mechanism drift', { peggedAssets: [usdt({ pegMechanism: 'crypto-backed' }), usdc()] }],
  ])('rejects the complete core group on %s', (_label, payload) => {
    expect(parseStablecoinCapitalSnapshot(payload)).toEqual({ state: 'unavailable', failureCode: 'core-stablecoin-invalid' })
  })

  it('ignores non-core entries instead of letting one invalidate a verified core group', () => {
    const payload = validPayload()
    payload.peggedAssets.push({
      id: '999',
      symbol: 'BACKGROUND',
      pegType: 'peggedUSD',
      pegMechanism: 'crypto-backed',
      circulating: { peggedUSD: Number.NaN }
    })

    expect(parseStablecoinCapitalSnapshot(payload)).toEqual({ state: 'available' })
  })

  it('keeps thirty-one real diffs from thirty-two completed days, each carrying its own day supply', () => {
    // 30 日窗口要 31 条真差值（每根柱都要前一天的供给做基线）→ 源上要 32 个完整日。
    const result = parseStablecoinDailyHistory(historyPayload(32), '2026-08-31T12:00:00.000Z')

    expect(result).toHaveLength(31)
    // 第一天有基线（07-30 的 100），所以它的净流是真差值，不是补出来的 0。
    expect(result?.[0]).toEqual({ tradingDate: '2026-07-31', netFlowUsd: 1, totalUsd: 101 })
    // 每天的总供给是那天收盘的值：最后一天 131 = 第一天的 100 + 31 天 × 1。
    expect(result?.at(-1)).toEqual({ tradingDate: '2026-08-30', netFlowUsd: 1, totalUsd: 131 })
    expect(result?.some((row) => row.netFlowUsd === 0)).toBe(false)
    expect(JSON.stringify(result)).not.toMatch(/totalCirculating|peggedUSD|source/i)
  })

  it('projects official daily history rows with additional source-only fields', () => {
    const payload = historyPayload(5).map((row) => ({
      ...row,
      totalUnreleased: { peggedUSD: 1 },
      totalMintedUSD: { peggedUSD: 0 }
    }))

    expect(parseStablecoinDailyHistory(payload, '2026-08-31T12:00:00.000Z')).toEqual([
      { tradingDate: '2026-07-31', netFlowUsd: 1, totalUsd: 101 },
      { tradingDate: '2026-08-01', netFlowUsd: 1, totalUsd: 102 },
      { tradingDate: '2026-08-02', netFlowUsd: 1, totalUsd: 103 },
      { tradingDate: '2026-08-03', netFlowUsd: 1, totalUsd: 104 }
    ])
  })

  it('drops the first complete day instead of inventing a zero flow for it', () => {
    // 旧写法在「窗口从头开始」时写 `total - total`，于是多出一根 0 值柱：1D/7D 的求和多一根、
    // 「7 根之和 = 7D」也对不上。没有基线的那一天直接丢掉，行里只留真差值。
    const result = parseStablecoinDailyHistory(historyPayload(5), '2026-08-31T12:00:00.000Z')

    expect(result).toHaveLength(4)
    expect(result?.[0]).toEqual({ tradingDate: '2026-07-31', netFlowUsd: 1, totalUsd: 101 })
    expect(result?.some((row) => row.netFlowUsd === 0)).toBe(false)
  })

  it('gives twenty-nine real diffs from exactly thirty completed days, so no window is padded', () => {
    // 30 个完整日 → 第一条没有基线、丢掉 → 29 条真差值。30 日窗口要 31 条，于是「数据不足」，
    // 不会拿少的那天凑数（判据在 capitalStablecoinSeries.test.ts）。
    const result = parseStablecoinDailyHistory(historyPayload(30), '2026-08-31T12:00:00.000Z')

    expect(result).toHaveLength(29)
    expect(result?.[0]).toEqual({ tradingDate: '2026-07-31', netFlowUsd: 1, totalUsd: 101 })
    expect(result?.at(-1)).toEqual({ tradingDate: '2026-08-28', netFlowUsd: 1, totalUsd: 129 })
  })

  it.each([
    ['missing day', historyPayload(30).filter((_, index) => index !== 10)],
    ['duplicate day', [...historyPayload(30), historyPayload(30)[29]]],
    ['future day', [...historyPayload(30), historyRow('2026-09-01', 999)]],
    ['invalid official USD total', [{ date: '1787875200', totalCirculatingUSD: { peggedUSD: 'invalid' } }]]
  ])('fails closed for %s daily history', (_label, payload) => {
    expect(parseStablecoinDailyHistory(payload, '2026-08-31T12:00:00.000Z')).toBeUndefined()
  })

  it('keeps one to four complete days: those are real readings, not a malformed payload', () => {
    // 少到没有差值可算时返回空序列（不是判这版不可用）：1 个完整日没有前一天可比 → 0 条；
    // 4 个完整日 → 3 条真差值。卡片据条数说「数据不足」，不拿假零补。
    expect(parseStablecoinDailyHistory(historyPayload(1), '2026-08-31T12:00:00.000Z')).toEqual([])
    expect(parseStablecoinDailyHistory(historyPayload(4), '2026-08-31T12:00:00.000Z')).toEqual([
      { tradingDate: '2026-07-31', netFlowUsd: 1, totalUsd: 101 },
      { tradingDate: '2026-08-01', netFlowUsd: 1, totalUsd: 102 },
      { tradingDate: '2026-08-02', netFlowUsd: 1, totalUsd: 103 }
    ])
  })
})

function historyPayload(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.parse('2026-07-30T00:00:00.000Z') + index * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10)
    return historyRow(date, 100 + index)
  })
}

function historyRow(tradingDate: string, total: number) {
  return {
    date: String(Date.parse(`${tradingDate}T00:00:00.000Z`) / 1_000),
    totalCirculating: { peggedUSD: total },
    totalCirculatingUSD: { peggedUSD: total }
  }
}

function validPayload() {
  return {
    peggedAssets: [
      usdt(),
      usdc(),
      {
        id: '3',
        symbol: 'USDE',
        pegType: 'peggedUSD',
        pegMechanism: 'crypto-backed',
        circulating: { peggedUSD: 5 }
      }
    ]
  }
}

function usdt(overrides: Record<string, unknown> = {}) {
  return {
    id: '1',
    symbol: 'USDT',
    pegType: 'peggedUSD',
    pegMechanism: 'fiat-backed',
    circulating: { peggedUSD: 200 },
    circulatingPrevDay: { peggedUSD: 190 },
    circulatingPrevWeek: { peggedUSD: 190 },
    circulatingPrevMonth: { peggedUSD: 180 },
    ...overrides
  }
}

function usdc(overrides: Record<string, unknown> = {}) {
  return {
    id: '2',
    symbol: 'USDC',
    pegType: 'peggedUSD',
    pegMechanism: 'fiat-backed',
    circulating: { peggedUSD: 110 },
    circulatingPrevDay: { peggedUSD: 110 },
    circulatingPrevWeek: { peggedUSD: 110 },
    circulatingPrevMonth: { peggedUSD: 100 },
    ...overrides
  }
}
