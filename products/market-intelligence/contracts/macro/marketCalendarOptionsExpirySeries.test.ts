import { describe, expect, it } from 'vitest'

import { isMarketCalendarPage, marketCalendarPublicPolicy } from './marketCalendarQueryContracts'

/**
 * `series`（一天一档一个数）的三条对账（R46 §8，架构师保留 1）：
 * **Σ 各档 == 当日合计（±1）**、**`period` 天内唯一**、**按 `scheduledAt` 升序**。
 *
 * 三条各有一条反例，而且反例只动那一处——否则「红了」说不清是哪条规则拦下的：
 * - 各档与合计各说一套 → 读者在详情里看到三个数、加起来对不上上面那个合计；
 * - 同一天两个同名档 → 详情两行同标题，读者分不清哪行是哪档；
 * - 顺序乱 → 与当日列表的「月 → 周 → 日」不是同一个序，同一天两处读起来相反。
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

const tier = (period: string, scheduledAt: string, notionalUsd: number) => ({
  period, scheduledAt, state: 'available' as const, notionalUsd
})

describe('options expiry series reconciliation', () => {
  it('accepts tiers that add up to the day total, in time order, one per period', () => {
    // 同刻三档：规范序是 月 → 周 → 日（与当日列表同一把尺子）。
    expect(isMarketCalendarPage(page([entry([
      tier('month', '2026-09-25T08:00:00.000Z', 3_000_000_000),
      tier('week', '2026-09-25T08:00:00.000Z', 1_500_000_000),
      tier('day', '2026-09-25T08:00:00.000Z', 500_000_000)
    ])]), query)).toBe(true)
  })

  it('rejects tiers whose amounts do not add up to the day total', () => {
    // 只把日档从 5 亿改成 4.99997 亿：合计仍等于两腿之和，唯一不成立的是「各档之和 == 合计」。
    expect(isMarketCalendarPage(page([entry([
      tier('month', '2026-09-25T08:00:00.000Z', 3_000_000_000),
      tier('week', '2026-09-25T08:00:00.000Z', 1_500_000_000),
      tier('day', '2026-09-25T08:00:00.000Z', 499_997_000)
    ])]), query)).toBe(false)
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
})