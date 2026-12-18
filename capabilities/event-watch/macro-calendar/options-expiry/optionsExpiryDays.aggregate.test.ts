import { describe, expect, it } from 'vitest'

import {
  aggregateOptionsExpiryDays,
  type OptionsExpiryChain
} from './optionsExpiryAggregator'

/**
 * 按档落行（R46 §2.1，v25）。四条判据：
 * - 一行 = 到期日 × 币种 × 档，**不设档位白名单**（闭集外的档照算，只记数）；
 * - 每档自己的钱与占比留着（详情三档小表要用）；
 * - 缺摘要 / 缺价 → 这一档四个数一起为空，**不拿其余档凑数**；
 * - 当轮分母 = 全链全部档之和；任一档缺数 → 分母为空。
 */
const contract = (name: string, expiryIso: string, settlementPeriod: string, optionType: 'call' | 'put' = 'call') => ({
  instrumentName: name,
  expiryMs: Date.parse(expiryIso),
  contractSize: 1,
  settlementPeriod,
  optionType
})
const quote = (name: string, openInterest: number, underlyingPrice?: number) => ({
  instrumentName: name,
  openInterest,
  ...(underlyingPrice === undefined ? {} : { underlyingPrice })
})
const chain = (currency: 'BTC' | 'ETH', contracts: OptionsExpiryChain['contracts'], quotes: OptionsExpiryChain['quotes']): OptionsExpiryChain =>
  ({ currency, observedAt: '2026-11-26T02:16:00.000Z', contracts, quotes })

describe('aggregateOptionsExpiryDays: one row per day × currency × period', () => {
  it('keeps every settlement period, including a weekend day, with its own money and shares', () => {
    const result = aggregateOptionsExpiryDays([
      chain('BTC',
        [
          contract('BTC-27NOV26-96000-C', '2026-11-27T08:00:00.000Z', 'month'),
          contract('BTC-27NOV26-96000-P', '2026-11-27T08:00:00.000Z', 'month', 'put'),
          contract('BTC-28NOV26-96000-C', '2026-11-28T08:00:00.000Z', 'week')
        ],
        [
          quote('BTC-27NOV26-96000-C', 2, 60_000), quote('BTC-27NOV26-96000-P', 1, 60_000),
          quote('BTC-28NOV26-96000-C', 0.5, 60_000)
        ]),
      chain('ETH', [contract('ETH-27NOV26-3000-C', '2026-11-27T08:00:00.000Z', 'month')],
        [quote('ETH-27NOV26-3000-C', 3, 3_000)])
    ])

    const byKey = Object.fromEntries(result.rows.map((row) => [`${row.expiryDate}|${row.currency}|${row.settlementPeriod}`, row]))
    expect(Object.keys(byKey).sort()).toEqual([
      '2026-11-27|BTC|month', '2026-11-27|ETH|month', '2026-11-28|BTC|week'
    ])
    // 月档两腿：OI 3 × 60,000 = 180,000；看涨占 2/3。
    expect(byKey['2026-11-27|BTC|month']!.notionalUsd).toBe(180_000)
    // 存持仓量不存占比（Chief 2026-11-26）：漂移的百分比在这里算不出来，也就不该落库。
    expect(byKey['2026-11-27|BTC|month']!.openInterestCalls).toBeCloseTo(2, 10)
    expect(byKey['2026-11-27|BTC|month']!.openInterestPuts).toBeCloseTo(1, 10)
    // 周六那档照落，不被工作日过滤。
    expect(byKey['2026-11-28|BTC|week']!.notionalUsd).toBe(30_000)
    // 分母 = 全链全部档之和。
    expect(result.round?.totalNotionalUsd).toBe(180_000 + 30_000 + 9_000)
    // 对账数是**这一轮的行数**，不是天数——每档一行之后两者不再相等（架构师/Chief 2026-11-26）。
    expect(result.round?.scopeRowCount).toBe(result.rows.length)
    expect(result.round?.scopeRowCount).toBe(3)
    expect(result.round?.state).toBe('available')
  })

  it('counts a period outside the closed set and still includes its money', () => {
    const result = aggregateOptionsExpiryDays([
      chain('BTC', [contract('BTC-27NOV26-96000-C', '2026-11-27T08:00:00.000Z', 'foo')],
        [quote('BTC-27NOV26-96000-C', 1, 60_000)])
    ])
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.settlementPeriod).toBe('foo')
    expect(result.dropped.unknownPeriods).toEqual({ foo: 1 })
    // 闭集外照算：分母不能把它丢掉。
    expect(result.round?.totalNotionalUsd).toBe(60_000)
  })

  it('blanks the whole period row when a contract has no quote, and blanks the round total', () => {
    const result = aggregateOptionsExpiryDays([
      chain('BTC', [
        contract('BTC-27NOV26-96000-C', '2026-11-27T08:00:00.000Z', 'month'),
        contract('BTC-28NOV26-96000-C', '2026-11-28T08:00:00.000Z', 'week')
      ], [quote('BTC-27NOV26-96000-C', 1, 60_000)])
    ])
    const week = result.rows.find((row) => row.settlementPeriod === 'week')!
    expect(week.state).toBe('missing-underlying-price')
    expect(week.missingCause).toBe('noQuote')
    expect(week.notionalUsd).toBeNull()
    expect(week.openInterestTotal).toBeNull()
    expect(week.openInterestCalls).toBeNull()
    // 不拿其余档凑分母。
    expect(result.round?.totalNotionalUsd).toBeNull()
    expect(result.round?.state).toBe('missing-underlying-price')
  })

  it('marks the cause as a missing underlying price when the quote exists without a price', () => {
    const result = aggregateOptionsExpiryDays([
      chain('BTC', [contract('BTC-27NOV26-96000-C', '2026-11-27T08:00:00.000Z', 'month')],
        [quote('BTC-27NOV26-96000-C', 1)])
    ])
    expect(result.rows[0]!.missingCause).toBe('noUnderlyingPrice')
    expect(result.rows[0]!.notionalUsd).toBeNull()
  })

  it('keeps an available day whose open interest is all zero, with no shares', () => {
    const result = aggregateOptionsExpiryDays([
      chain('BTC', [contract('BTC-27NOV26-96000-C', '2026-11-27T08:00:00.000Z', 'month')],
        [quote('BTC-27NOV26-96000-C', 0, 60_000)])
    ])
    expect(result.rows[0]!.state).toBe('available')
    expect(result.rows[0]!.notionalUsd).toBe(0)
    // 0/0：占比为空，不是 0。
    // OI 全为 0 的可用日：持仓量是 0（不是 null）、金额 0；占比由读侧按 Σoi_total<=0 不出。
    expect(result.rows[0]!.openInterestCalls).toBe(0)
    expect(result.rows[0]!.openInterestPuts).toBe(0)
  })

  it('collapses two instants of the same period into one row, last write wins', () => {
    const result = aggregateOptionsExpiryDays([
      chain('BTC', [
        contract('BTC-27NOV26-96000-C', '2026-11-27T08:00:00.000Z', 'month'),
        contract('BTC-27NOV26-96000-P', '2026-11-27T08:00:01.000Z', 'month', 'put')
      ], [quote('BTC-27NOV26-96000-C', 1, 60_000), quote('BTC-27NOV26-96000-P', 1, 60_000)])
    ])
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.contracts).toBe(2)
    // 后写覆盖：最后出现的那个瞬时。
    expect(result.rows[0]!.expiryAt).toBe('2026-11-27T08:00:01.000Z')
    expect(result.dropped.samePeriodDifferentInstant).toBe(1)
  })

  it('writes no round at all when the chain yields no row', () => {
    // 缺面值 → 这一条合约进不了任何一行（`dropped.noContractSize`）。
    const result = aggregateOptionsExpiryDays([
      chain('BTC', [{ ...contract('BTC-27NOV26-96000-C', '2026-11-27T08:00:00.000Z', 'month'), contractSize: 0 }],
        [quote('BTC-27NOV26-96000-C', 10, 60_000)])
    ])
    expect(result.rows).toHaveLength(0)
    expect(result.dropped.noContractSize).toBe(1)
    // 0 行的一轮**没有分母**：不写 `rounds`，交给读侧判 uncomputable。
    // 写成 total=0 会让 `x * 10 >= 0` 恒真，把每一天都判成过线。
    expect(result.round).toBeUndefined()
  })
})
