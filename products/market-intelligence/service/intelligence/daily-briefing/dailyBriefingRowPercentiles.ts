import type { DailyBriefingFactPacket } from './dailyBriefingFactPacket'
import { dailyBriefingPolicy } from '../../../contracts/dailyBriefing/policies'
import {
  dayClosePercentile,
  dayClosePercentilePolicy,
  type DayCloseSeriesInput
} from '../public-query/dayClosePercentile'

/**
 * 近 20 个采样日的分位与极值标记：读数行上那两个可空字段只在这里算。
 *
 * 从 `dailyBriefingMarketRows.ts` 抽出来（那个文件顶在 500 行上限上，加不进去）。分位本身调
 * `dayClosePercentile` 那一个实现；序列由各读口给，这里只挑最近 20 个采样日，不做日聚合——
 * 聚合属于源读口（否则卡片与简报迟早各算一次）。
 */

/**
 * 这一期能算分位的行 → 它的日收盘序列。
 *
 * 只有「读口给了日收盘」的行在里面：资金费率与 OI（`includeDailyCloses` 那次读）、利率三行
 * （窗口本来就是每个交易日一根）。BTC/ETH/纳指/黄金/美元/稳定币还没有日收盘读口，不在这里，
 * 也就不会有分位字段——那不是「算不出」，是这一期没有可排的序列。
 */
export function percentileSeries(packet: DailyBriefingFactPacket): Readonly<Record<string, DayCloseSeriesInput>> {
  const series: Record<string, DayCloseSeriesInput> = {}
  const funding = packet.readings.funding
  if (funding.state === 'available' && funding.dailyCloses !== undefined) {
    series['data:funding-btc'] = funding.dailyCloses.btc
    series['data:funding-eth'] = funding.dailyCloses.eth
  }
  const rates = packet.market.macroRates
  if (rates !== undefined && (rates.state === 'available' || rates.state === 'empty')) {
    for (const [rowId, metricKey] of [
      ['us10y', 'US_10Y_YIELD'],
      ['us10y-real', 'US_REAL_YIELD_10Y'],
      ['breakeven', 'US_10Y_BREAKEVEN_INFLATION']
    ] as const) {
      const reading = rates.readings.find((candidate) => candidate.metricKey === metricKey)
      // 老夹具/旧载荷可能没有窗口（类型要求有，运行时不一定）：没有窗口就没有序列，跳过。
      if (reading === undefined || !Array.isArray(reading.window) || reading.window.length === 0) continue
      series[`data:${rowId}`] = Object.freeze({
        unit: 'trading-day' as const,
        samples: reading.window.length,
        points: Object.freeze(reading.window.map((point) => Object.freeze({ day: point.period, close: point.value })))
      })
    }
  }
  return series
}

/**
 * 把分位与极值标记挂到一条读数行上。**样本不够（<20）或没有序列时什么都不挂**——不是挂一个空值，
 * 也不是挂 0：字段缺席是「这一期没有分位」，空值是「分位是空的」，两者读者与校验都必须分得开。
 */
export function withPercentile<T extends Readonly<{ id: string }>>(
  row: T,
  series: Readonly<Record<string, DayCloseSeriesInput>>
): T {
  const input = series[`data:${row.id}`]
  if (input === undefined) return row
  // 只看最近 20 个采样日：读口为了别的用途可能给更长的历史（资金费率留 60 天），更早的不参与排名。
  const newest = input.points.slice(-dayClosePercentilePolicy.minimumSamples)
  const percentile = dayClosePercentile({
    unit: input.unit,
    samples: newest.length,
    points: newest
  })
  if (percentile.state !== 'available') return row
  const { highAt, lowAt } = dailyBriefingPolicy.extremePercentile
  const extreme = percentile.value >= highAt ? 'high' as const : percentile.value <= lowAt ? 'low' as const : undefined
  return Object.freeze({
    ...row,
    // 极值那天这一行升 must（用户 2026-11-30）：正文必须提到它，或者给出不提的理由。
    // 规则升档，不是编辑的判断——所以 reasonCode 是 `extreme`、source 是 `rule`。
    ...(extreme === undefined ? {} : { importance: { tier: 'must' as const, source: 'rule' as const, reasonCode: 'extreme' as const } }),
    percentile: Object.freeze({
      unit: percentile.unit,
      samples: percentile.samples,
      value: percentile.value,
      from: percentile.from,
      to: percentile.to
    }),
    ...(extreme === undefined ? {} : { extreme })
  })
}
