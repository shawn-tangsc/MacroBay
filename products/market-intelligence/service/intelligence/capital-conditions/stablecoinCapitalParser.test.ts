import { describe, expect, it } from 'vitest'

import { parseStablecoinCapitalSnapshot, parseStablecoinDailyHistory } from './stablecoinCapitalParser'

describe('parseStablecoinCapitalSnapshot', () => {
  it('derives the core USDT and USDC current, one-day, seven-day, and thirty-day values from one response', () => {
    expect(parseStablecoinCapitalSnapshot(validPayload())).toEqual({
      state: 'available',
      snapshot: {
        coreCurrentUsd: 310,
        change1dUsd: 10,
        change1dPercent: 10 / 300 * 100,
        change7dUsd: 10,
        change7dPercent: 10 / 300 * 100,
        change30dUsd: 30,
        change30dPercent: 30 / 280 * 100
      }
    })
  })

  it.each([
    ['missing core entry', { peggedAssets: [usdt()] }],
    ['duplicate core entry', { peggedAssets: [usdt(), usdt(), usdc()] }],
    ['conflicting duplicate core identity', { peggedAssets: [usdt(), usdt({ symbol: 'USDTX' }), usdc()] }],
    ['symbol drift', { peggedAssets: [usdt({ symbol: 'USDTX' }), usdc()] }],
    ['peg type drift', { peggedAssets: [usdt({ pegType: 'peggedEUR' }), usdc()] }],
    ['peg mechanism drift', { peggedAssets: [usdt({ pegMechanism: 'crypto-backed' }), usdc()] }],
    ['negative comparison value', { peggedAssets: [usdt({ circulatingPrevWeek: { peggedUSD: -1 } }), usdc()] }],
    ['zero weekly comparison basis', { peggedAssets: [usdt({ circulatingPrevWeek: { peggedUSD: 0 } }), usdc({ circulatingPrevWeek: { peggedUSD: 0 } })] }]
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

    expect(parseStablecoinCapitalSnapshot(payload)).toMatchObject({
      state: 'available',
      snapshot: { coreCurrentUsd: 310 }
    })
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
