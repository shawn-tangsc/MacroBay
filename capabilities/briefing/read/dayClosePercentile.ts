/**
 * 一次日收盘序列的「最新一笔排第几」——分位排名只在这里算一次。
 *
 * 输入是读口给的「有收盘的日」序列（`UtcDayCloseSeries` 就是其中一种），输出带上样本单位与
 * 首尾日期。三类结果分开，是因为它们对读者的意思不同：
 *
 * - `available`：样本够，`value` 才是数字；
 * - `insufficient`：样本 1–19，**没有 `value` 这个字段**——不是 0，也不是空串。二十个样本以下
 *   的分位只能印出 5% 一档的台阶（N=5 就是 0/20/40/60/80/100%），那个数字在说谎；「历史不足
 *   （N/20）」才是实话。
 * - `unavailable`：根本没有可用序列，或者形状不成立（样本数与点数对不上、日期不递增、收盘不是
 *   有限数）。这不是「历史不够」，是「这一份读数不能用」，两种原因不许合并成一句。
 *
 * 排名规则与情绪卡的年度分位是同一条（`computeFearGreedPercentile`）：**严格低于最新一笔的样本
 * 占比，四舍五入到整数百分比**，最新那笔本身不计入分子。同一句「分位」在这个产品里只有一种算法，
 * 否则同一天的两个数会各自四舍五入到不同的台阶上。
 *
 * 采样单位由输入带进来（`utc-day` / `trading-day`），函数不假设：24/7 的资产按 UTC 日取样，
 * 利率与 ETF 按交易日取样，两者共用这一个算法。
 */
export type DayCloseSampleUnit = 'utc-day' | 'trading-day'

/** 序列的输入形状：旧到新，缺的那天不在里面（不补前值）。 */
export type DayCloseSeriesInput = Readonly<{
  unit: DayCloseSampleUnit
  /** 实际带着的收盘天数；必须等于 `points.length`，否则这一份读数不能用。 */
  samples: number
  points: readonly Readonly<{ day: string; close: number }>[]
}>

export const dayClosePercentilePolicy = Object.freeze({
  /** 二十个采样日：低于它不给数字，也不按更少的样本硬算一个排名。 */
  minimumSamples: 20,
  unavailableFailureCode: 'day-close-percentile-unavailable' as const,
  dayPattern: /^\d{4}-\d{2}-\d{2}$/
})

/** 一份序列为什么算不出分位——「没有序列」与「序列不合形状」必须分开说。 */
export type DayClosePercentileGap =
  | 'no-series'
  | 'invalid-unit'
  | 'sample-count-mismatch'
  | 'days-not-ascending'
  | 'invalid-close'

export type DayClosePercentile =
  | Readonly<{
      state: 'available'
      unit: DayCloseSampleUnit
      samples: number
      /** 0–100 的整数百分位，读作「最新那笔排在样本里的第几成」。 */
      value: number
      from: string
      to: string
    }>
  | Readonly<{
      state: 'insufficient'
      unit: DayCloseSampleUnit
      samples: number
      minimumSamples: number
      reason: 'too-few-samples'
      from?: string
      to?: string
    }>
  | Readonly<{
      state: 'unavailable'
      failureCode: typeof dayClosePercentilePolicy.unavailableFailureCode
      reason: DayClosePercentileGap
    }>

export function dayClosePercentile(series: DayCloseSeriesInput | undefined | null): DayClosePercentile {
  if (!series || typeof series !== 'object') return unavailable('no-series')
  if (series.unit !== 'utc-day' && series.unit !== 'trading-day') return unavailable('invalid-unit')
  const points = (series as Readonly<{ points?: unknown }>).points
  if (!Array.isArray(points)) return unavailable('no-series')
  // 样本数是分位层唯一的「够不够」判据，它必须等于点数：补齐过的序列在这里就过不去。
  if (!Number.isSafeInteger(series.samples) || series.samples !== points.length) return unavailable('sample-count-mismatch')
  let previous = ''
  for (const point of points) {
    if (!point || typeof point !== 'object') return unavailable('no-series')
    const entry = point as Readonly<{ day?: unknown; close?: unknown }>
    if (typeof entry.day !== 'string' || !dayClosePercentilePolicy.dayPattern.test(entry.day)) return unavailable('days-not-ascending')
    if (entry.day <= previous) return unavailable('days-not-ascending')
    if (typeof entry.close !== 'number' || !Number.isFinite(entry.close)) return unavailable('invalid-close')
    previous = entry.day
  }
  const first = points[0] as Readonly<{ day: string }> | undefined
  const latest = points[points.length - 1] as Readonly<{ day: string; close: number }> | undefined
  if (!latest || !first) {
    return Object.freeze({
      state: 'insufficient' as const,
      unit: series.unit,
      samples: 0,
      minimumSamples: dayClosePercentilePolicy.minimumSamples,
      reason: 'too-few-samples' as const
    })
  }
  if (series.samples < dayClosePercentilePolicy.minimumSamples) {
    return Object.freeze({
      state: 'insufficient' as const,
      unit: series.unit,
      samples: series.samples,
      minimumSamples: dayClosePercentilePolicy.minimumSamples,
      reason: 'too-few-samples' as const,
      from: first.day,
      to: latest.day
    })
  }
  const lower = points.filter((point) => (point as Readonly<{ close: number }>).close < latest.close).length
  return Object.freeze({
    state: 'available' as const,
    unit: series.unit,
    samples: series.samples,
    value: Math.round((lower / series.samples) * 100),
    from: first.day,
    to: latest.day
  })
}

/**
 * The one validator for a serialized reading: `available` must carry a value in range, and
 * `insufficient` must not carry one at all — an empty string or a 0 there is the failure this
 * shape exists to prevent.
 */
export function isDayClosePercentile(value: unknown): value is DayClosePercentile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record.unit !== 'utc-day' && record.unit !== 'trading-day') return false
  if (!Number.isSafeInteger(record.samples) || (record.samples as number) < 0) return false
  if (record.state === 'available') {
    const { value: percentile, from, to } = record
    if (typeof percentile !== 'number' || !Number.isInteger(percentile) || percentile < 0 || percentile > 100) return false
    if ((record.samples as number) < dayClosePercentilePolicy.minimumSamples) return false
    return typeof from === 'string' && typeof to === 'string' && dayClosePercentilePolicy.dayPattern.test(from) && dayClosePercentilePolicy.dayPattern.test(to) && from <= to
  }
  if (record.state === 'insufficient') {
    // 这里出现 `value` 就是错的：不合格的样本不许有数字。
    if ('value' in record) return false
    if (record.reason !== 'too-few-samples') return false
    if (record.minimumSamples !== dayClosePercentilePolicy.minimumSamples) return false
    if ((record.samples as number) >= dayClosePercentilePolicy.minimumSamples) return false
    for (const key of ['from', 'to'] as const) {
      const day = record[key]
      if (day !== undefined && (typeof day !== 'string' || !dayClosePercentilePolicy.dayPattern.test(day))) return false
    }
    return true
  }
  if (record.state === 'unavailable') {
    if (record.failureCode !== dayClosePercentilePolicy.unavailableFailureCode) return false
    return record.reason === 'no-series' || record.reason === 'invalid-unit'
      || record.reason === 'sample-count-mismatch' || record.reason === 'days-not-ascending' || record.reason === 'invalid-close'
  }
  return false
}

function unavailable(reason: DayClosePercentileGap): Extract<DayClosePercentile, { state: 'unavailable' }> {
  return Object.freeze({ state: 'unavailable' as const, failureCode: dayClosePercentilePolicy.unavailableFailureCode, reason })
}
