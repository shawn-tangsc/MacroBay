import { describe, expect, it } from 'vitest'

import {
  aggregateOptionsExpiries,
  aggregateOptionsExpiryDays,
  readOptionsExpirySourceMonths,
  type OptionsExpiryChain,
  type OptionsExpiryContract,
  type OptionsExpiryQuote
} from './optionsExpiryAggregator'

const MONTH_DAY = '2026-11-27'
const MONTH_MS = Date.parse(`${MONTH_DAY}T08:00:00.000Z`)
const DAY_MS = 86_400_000
const observedAt = '2026-11-25T19:00:00.000Z'

const contract = (overrides: Partial<OptionsExpiryContract> = {}): OptionsExpiryContract => Object.freeze({
  instrumentName: 'BTC-27NOV26-60000-C', expiryMs: MONTH_MS, contractSize: 1,
  settlementPeriod: 'month', optionType: 'call', ...overrides
})
const quote = (name: string, openInterest: number, underlyingPrice?: number): OptionsExpiryQuote => Object.freeze({
  instrumentName: name, openInterest, ...(underlyingPrice === undefined ? {} : { underlyingPrice })
})
const chain = (overrides: Partial<OptionsExpiryChain> = {}): OptionsExpiryChain => Object.freeze({
  currency: 'BTC', observedAt, contracts: [], quotes: [], ...overrides
})

describe('monthly expiry aggregation (R46 §5)', () => {
  it('counts only settlement_period="month" — the day expiry at the same 08:00Z must not join', () => {
    const dayExpiry = contract({
      instrumentName: 'BTC-26NOV26-60000-C', expiryMs: MONTH_MS - DAY_MS, settlementPeriod: 'day', optionType: 'call'
    })
    const chainInput = chain({
      contracts: [contract(), dayExpiry],
      quotes: [quote('BTC-27NOV26-60000-C', 100, 60_000), quote('BTC-26NOV26-60000-C', 900, 60_000)]
    })
    const { snapshots } = aggregateOptionsExpiries([chainInput])
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]).toMatchObject({
      expiryDate: MONTH_DAY, currency: 'BTC', openInterestTotal: 100, notionalUsd: 100 * 60_000
    })
    // 日到期**不是被丢掉**：它落到按档表那一路（同一份链，另一处聚合），这里只挑月度主到期。
    const tiers = aggregateOptionsExpiryDays([chainInput])
    expect(tiers.rows.map((row) => row.settlementPeriod)).toEqual(['day', 'month'])
    expect(tiers.rows.find((row) => row.settlementPeriod === 'month')?.openInterestTotal).toBe(100)
  })

  it('multiplies by the contract size read off the wire, never a hard-coded 1', () => {
    const chainInput = chain({
      contracts: [contract({ contractSize: 10 })],
      quotes: [quote('BTC-27NOV26-60000-C', 100, 60_000)]
    })
    const [snapshot] = aggregateOptionsExpiries([chainInput]).snapshots
    // 100 张 × 面值 10 × 6 万 ＝ 6000 万；按面值 1 算只有 600 万。
    expect(snapshot?.openInterestTotal).toBe(1000)
    expect(snapshot?.notionalUsd).toBe(100 * 10 * 60_000)
  })

  it('keeps call and put OI from the same snapshot, per currency', () => {
    const chainInput = chain({
      contracts: [
        contract({ instrumentName: 'BTC-C', optionType: 'call' }),
        contract({ instrumentName: 'BTC-P', optionType: 'put' })
      ],
      quotes: [quote('BTC-C', 30, 60_000), quote('BTC-P', 70, 60_000)]
    })
    const eth = chain({
      currency: 'ETH',
      contracts: [contract({ instrumentName: 'ETH-C', optionType: 'call', contractSize: 1 })],
      quotes: [quote('ETH-C', 40, 3_000)]
    })
    const { snapshots } = aggregateOptionsExpiries([chainInput, eth])
    expect(snapshots).toHaveLength(2)
    const btc = snapshots.find((snapshot) => snapshot.currency === 'BTC')
    expect(btc).toMatchObject({ openInterestCalls: 30, openInterestPuts: 70, openInterestTotal: 100, observedAt })
    expect(btc?.notionalUsd).toBe((30 + 70) * 60_000)
    expect(snapshots.find((snapshot) => snapshot.currency === 'ETH')?.notionalUsd).toBe(40 * 3_000)
  })

  it('answers "missing underlying price" instead of subtracting the unpriced contract', () => {
    const chainInput = chain({
      contracts: [
        contract({ instrumentName: 'BTC-C', optionType: 'call' }),
        contract({ instrumentName: 'BTC-P', optionType: 'put' })
      ],
      quotes: [quote('BTC-C', 30, 60_000), quote('BTC-P', 70)]
    })
    const [snapshot] = aggregateOptionsExpiries([chainInput]).snapshots
    // OI 仍然如实求和，规模**为空**：剔掉缺价那条再报 1800000 就是静默低估。
    expect(snapshot?.openInterestTotal).toBe(100)
    expect(snapshot?.notionalUsd).toBeNull()
    expect(snapshot?.state).toBe('missing-underlying-price')
  })

  it('treats a listed month contract with no quote as missing, not as zero', () => {
    const chainInput = chain({
      contracts: [contract({ instrumentName: 'BTC-C' }), contract({ instrumentName: 'BTC-P', optionType: 'put' })],
      quotes: [quote('BTC-C', 30, 60_000)]
    })
    const [snapshot] = aggregateOptionsExpiries([chainInput]).snapshots
    expect(snapshot?.state).toBe('missing-underlying-price')
    expect(snapshot?.notionalUsd).toBeNull()
  })

  it('takes the source’s expiry instant instead of the 08:00Z rule, and only drops the unusable size', () => {
    // 源把这一档挪到 07:30Z（用户 2026-11-26 拍：时刻以源为准）。旧实现按 08:00Z±10 分钟卡窗，
    // 这一条会被判成「窗口外」整档消失——那正是「源改了时刻 → 读者以为这个月没有到期」。
    const moved = contract({ instrumentName: 'BTC-MOVED', expiryMs: MONTH_MS - 30 * 60 * 1_000 })
    const noSize = contract({ instrumentName: 'BTC-NOSIZE', contractSize: 0 })
    const { snapshots, dropped } = aggregateOptionsExpiries([chain({
      contracts: [moved, noSize],
      quotes: [quote('BTC-MOVED', 10, 60_000), quote('BTC-NOSIZE', 10, 60_000)]
    })])
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]?.expiryDate).toBe('2026-11-27')
    expect(dropped.noContractSize).toBe(1)
  })

  it('reports what the source says each month expires at, ignoring size and quotes', () => {
    const moved = contract({ instrumentName: 'BTC-MOVED', expiryMs: MONTH_MS - 30 * 60 * 1_000 })
    const noSize = contract({ instrumentName: 'BTC-NOSIZE2', expiryMs: MONTH_MS - 30 * 60 * 1_000, contractSize: 0 })
    const day = contract({ instrumentName: 'BTC-DAY', expiryMs: MONTH_MS - 30 * 60 * 1_000, settlementPeriod: 'day' })
    const months = readOptionsExpirySourceMonths([chain({ contracts: [moved, noSize, day], quotes: [] })])
    // 一个月一条；缺面值照样有日程；日到期不进主到期。
    expect(months).toEqual([{ month: '2026-11', expiryDate: '2026-11-27', scheduledAt: '2026-11-27T07:30:00.000Z' }])
  })
})
