import { describe, expect, it } from 'vitest'

import { isMarketCalendarPage, marketCalendarPublicPolicy } from './marketCalendarQueryContracts'

/**
 * `series`（一天一档一个数）的对账（R46 §8，架构师保留 1/2/4）：
 * **Σ 各档 == 当日合计（±1）**、**逐币种也对得上（±1）**、**`period` 天内唯一**、**按 `scheduledAt` 升序**，
 * 以及**一条 `series` 的形状只有两支**（有数=两条腿都在；缺价=一个数都不带）。
 *
 * 每条反例只动那一处——否则「红了」说不清是哪条规则拦下的：
 * - 各档与合计各说一套 → 读者在详情里看到三个数、加起来对不上上面那个合计；
 * - 逐币种对不上 → 三档的 BTC 加起来不是数字块里的那个 BTC 数；
 * - 同一天两个同名档 → 详情两行同标题，读者分不清哪行是哪档；
 * - 顺序乱 → 与当日列表的「月 → 周 → 日」不是同一个序，同一天两处读起来相反；
 * - `available` 只带一条腿 → 拿一条腿当整档，正是这条契约要挡的事。
 */
const query = { month: '2026-09', locale: 'zh', asOf: '2026-09-10T00:00:00.000Z' } as const

const page = (optionsExpiry: readonly unknown[]) => ({
  state: 'available' as const,
  month: query.month,
  locale: query.locale,
  asOf: query.asOf,
  events: [] as readonly unknown[],
  sources: marketCalendarPublicPolicy.kinds.map((eventType, index) => ({
    eventType,
    status: index === 0 ? 'success' : 'success-empty',
    sourceObservedAt: query.asOf
  })),
  optionsExpiry
})

const entry = (series: readonly unknown[]) => ({
  day: '2026-09-25',
  state: 'available' as const,
  snapshotAt: '2026-09-24T00:00:00.000Z',
  btc: { notionalUsd: 3_000_000_000 },
  eth: { notionalUsd: 2_000_000_000 },
  totalNotionalUsd: 5_000_000_000,
  significance: 'important' as const,
  series
})

/**
 * 一档：两币合并的数 + **两条腿**（`available` 必须两条腿都在，且加起来等于这一档的数）。
 * 默认按六四拆，调用方要验逐币种对账时再显式给腿。
 */
const tier = (period: string, scheduledAt: string, notionalUsd: number,
  btcUsd = notionalUsd - Math.round(notionalUsd * 0.4), ethUsd = Math.round(notionalUsd * 0.4)) => ({
  period, scheduledAt, state: 'available' as const, notionalUsd,
  btc: { notionalUsd: btcUsd }, eth: { notionalUsd: ethUsd }
})

/** 这一天的三档，逐币种加起来正好是当日那两条腿（BTC 30 亿 / ETH 20 亿）。 */
const threeTiers = (dayAmount = 500_000_000) => [
  tier('month', '2026-09-25T08:00:00.000Z', 3_000_000_000, 1_800_000_000, 1_200_000_000),
  tier('week', '2026-09-25T08:00:00.000Z', 1_500_000_000, 900_000_000, 600_000_000),
  tier('day', '2026-09-25T08:00:00.000Z', dayAmount, 300_000_000, 200_000_000)
]

describe('options expiry series reconciliation', () => {
  it('accepts tiers that add up to the day total, in time order, one per period', () => {
    // 同刻三档：规范序是 月 → 周 → 日（与当日列表同一把尺子）。
    expect(isMarketCalendarPage(page([entry(threeTiers())]), query)).toBe(true)
  })

  it('rejects tiers whose amounts do not add up to the day total', () => {
    // 只把日档从 5 亿改成 4.99997 亿：合计仍等于两腿之和，唯一不成立的是「各档之和 == 合计」。
    expect(isMarketCalendarPage(page([entry(threeTiers(499_997_000))]), query)).toBe(false)
  })

  it('rejects two tiers with the same period on one day', () => {
    expect(isMarketCalendarPage(page([entry([
      tier('month', '2026-09-25T08:00:00.000Z', 3_000_000_000),
      tier('month', '2026-09-25T09:00:00.000Z', 2_000_000_000)
    ])]), query)).toBe(false)
  })

  it('rejects tiers that are not in ascending time order', () => {
    expect(isMarketCalendarPage(page([entry([
      tier('month', '2026-09-25T09:00:00.000Z', 3_000_000_000),
      tier('week', '2026-09-25T08:00:00.000Z', 2_000_000_000)
    ])]), query)).toBe(false)
  })

  /**
   * **`available` 必须两条腿都在**：旧写法只在「两条腿恰好都在」时验和，
   * 于是「只带一条腿、拿它当这一档的数」能过验证——那正是这条契约的靶心。
   */
  it('rejects an available tier that carries only one currency leg', () => {
    const oneLegged = { period: 'day', scheduledAt: '2026-09-25T08:00:00.000Z',
      state: 'available' as const, notionalUsd: 500_000_000, btc: { notionalUsd: 500_000_000 } }
    expect(isMarketCalendarPage(page([entry([...threeTiers().slice(0, 2), oneLegged])]), query)).toBe(false)
  })

  it('rejects an available tier whose figure is not its two legs added up', () => {
    // 两条腿都在、但这一档写的数比两腿之和少 1 亿：同一天两个口径。
    const skewed = { period: 'day', scheduledAt: '2026-09-25T08:00:00.000Z', state: 'available' as const,
      notionalUsd: 400_000_000, btc: { notionalUsd: 300_000_000 }, eth: { notionalUsd: 200_000_000 } }
    expect(isMarketCalendarPage(page([entry([...threeTiers().slice(0, 2), skewed])]), query)).toBe(false)
  })

  /**
   * **逐币种对账**：各档加起来必须等于当日那两条腿。把同样多的钱在 BTC/ETH 之间挪一下
   * （每档的合计数与当日合计都不变），唯一不成立的就是逐币种那条——读者把三档加起来
   * 对不上上面那个数。
   */
  it('rejects tiers whose per-currency legs do not add up to the day legs', () => {
    const moved = [
      tier('month', '2026-09-25T08:00:00.000Z', 3_000_000_000, 800_000_000, 2_200_000_000),
      tier('week', '2026-09-25T08:00:00.000Z', 1_500_000_000, 900_000_000, 600_000_000),
      tier('day', '2026-09-25T08:00:00.000Z', 500_000_000, 300_000_000, 200_000_000)
    ]
    expect(isMarketCalendarPage(page([entry(moved)]), query)).toBe(false)
  })

  /** `missing-underlying-price` 一个数都不带：拿一条腿的数说成这一档更坏。 */
  it('rejects a tier without the underlying price that still carries a figure', () => {
    const carrying = { period: 'day', scheduledAt: '2026-09-25T08:00:00.000Z',
      state: 'missing-underlying-price' as const, notionalUsd: 500_000_000 }
    expect(isMarketCalendarPage(page([entry([...threeTiers().slice(0, 2), carrying])]), query)).toBe(false)
  })

  /** 同上，但带的是腿而不是合并数：两支都要挡住（`missing-underlying-price` 那支只许三个键）。 */
  it('rejects a tier without the underlying price that still carries a currency leg', () => {
    const carrying = { period: 'day', scheduledAt: '2026-09-25T08:00:00.000Z',
      state: 'missing-underlying-price' as const, btc: { notionalUsd: 500_000_000 } }
    expect(isMarketCalendarPage(page([entry([...threeTiers().slice(0, 2), carrying])]), query)).toBe(false)
  })
})