/**
 * 多空比：三条 1 小时序列（全市场账户 / 大户账户 / 大户持仓），固定近 7 天。
 *
 * 三条不是同一件事，也不该共用一个 y 轴以外的任何解释：
 * - `topPositions` 按**名义额**算（大户多头持仓 ÷ 空头持仓）——主判据；
 * - `topAccounts` / `allAccounts` 按**账户数**算——背景。
 * `1.0` 是平衡线，不是「中性值」：比值的绝对值不预示涨跌，读的是趋势与三条是否分化。
 *
 * 覆盖判据与足迹图不同：这里**允许缺小时**（源少一小时就留缺口，不插值），
 * 所以量的是「首末之间是否盖满窗口」，不是「条数 × 桶宽」——条数会因缺口变少，
 * 拿条数量覆盖会把「缺了一小时」误判成「只覆盖了六天」。
 */
export const longShortRatioPolicy = Object.freeze({
  sourceId: '0xrouter-futures-long-short-ratio',
  windowMs: 7 * 24 * 60 * 60 * 1_000,
  barMs: 60 * 60 * 1_000,
  /** 一条序列最多带这么多点；缺口留着，不补齐。 */
  maximumPoints: 200,
  /** 比值上限：过万说明字段拿错了（比如把价格当比值）。读侧校验与写入侧拒绝共用这一份。 */
  maximumRatio: 10_000,
  /**
   * 单次读取里**最长连续缺口**的上限：窗口的 1/5（7 天约 33.6 小时）。
   *
   * 缺口本身允许（缺一小时就是缺一小时），但连续缺到这个程度，「近 7 天」这句话已经不成立：
   * 三条线会靠首末两点连成一条假直线。到这条线就判 `unavailable`，不许靠跨度判据蒙过去。
   */
  maximumConsecutiveGapMs: (7 * 24 * 60 * 60 * 1_000) / 5,
  maximumDtoBytes: 48 * 1024,
  /** 三条序列的身份，顺序即图例顺序（主 → 背景）。 */
  series: Object.freeze(['topPositions', 'topAccounts', 'allAccounts'] as const),
  /**
   * 被限流（http-429）。与 `unavailableFailureCode` 分开：一个是「现在别试，等一下」，
   * 一个是「这次读失败」。合成一个，界面就只能说干巴巴的「没读到」（2026-12-07 真机）。
   */
  rateLimitedFailureCode: 'futures-crowding-rate-limited' as const,
  unavailableFailureCode: 'long-short-ratio-query-unavailable' as const,
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
})

export type LongShortRatioSeriesId = (typeof longShortRatioPolicy.series)[number]

/** 一个观测点：比率是「多 ÷ 空」，恒为正；1.0 是平衡。 */
export type LongShortRatioPoint = Readonly<{ observedAt: string; ratio: number }>

export type LongShortRatioResult =
  | Readonly<{
      state: 'available'
      asOf: string
      /**
       * 这一份是哪個资产的比值。
       *
       * 端点按**交易对**取（`BTCUSDT` / `ETHUSDT`），所以一份 DTO 只属于一个资产；
       * 卡上切资产就换一份，不能把两个资产的三条线画进同一张图（同一 y 轴上会读成六条）。
       */
      asset: 'btc' | 'eth'
      barMs: number
      windowMs: number
      points: Readonly<Record<LongShortRatioSeriesId, readonly LongShortRatioPoint[]>>
    }>
  | Readonly<{ state: 'empty'; asOf: string }>
  | Readonly<{ state: 'unavailable'; failureCode: 'long-short-ratio-query-unavailable' | 'futures-crowding-rate-limited' }>

/**
 * 首末是否盖满窗口。
 *
 * 只认时间跨度：缺口留在中间不影响这条判据（缺的小时本来就该缺），
 * 但首点晚于窗口起点、或末点早于 `asOf` 一个桶以上，就是没覆盖满，读侧不许说「近 7 天」。
 */
export function coversRatioWindow(input: Readonly<{
  firstObservedAt: string
  lastObservedAt: string
  asOf: string
  barMs: number
  windowMs: number
}>): boolean {
  const first = Date.parse(input.firstObservedAt)
  const last = Date.parse(input.lastObservedAt)
  const asOf = Date.parse(input.asOf)
  if (![first, last, asOf].every(Number.isFinite)) return false
  if (!Number.isSafeInteger(input.barMs) || input.barMs <= 0) return false
  if (!Number.isSafeInteger(input.windowMs) || input.windowMs <= 0) return false
  if (last < first || last > asOf) return false
  /*
   * 末点允许比 `asOf` 早**两个**桶。
   *
   * 一小时一点的时间戳是这一小时的**起点**：17:23 时最新的已收盘桶是 16:00 那根（它覆盖
   * 16:00–17:00），于是末点比 asOf 早 83 分钟——按一个桶判会把正常数据判成「没到今天」。
   * 两个桶覆盖「当前这根还在形成」这一种正常情形；再多就是真的落后了。
   * 这条是 2026-12-07 用真实响应跑出来的：按一个桶判，BTC/ETH 都读不到。
   */
  if (asOf - last > 2 * input.barMs) return false
  return asOf - first + input.barMs >= input.windowMs
}

/** 相邻两点之间最长的一段空档（毫秒）；一个点或零点返回 0。 */
export function longestConsecutiveGapMs(points: readonly LongShortRatioPoint[]): number {
  let longest = 0
  for (let index = 1; index < points.length; index += 1) {
    const previous = Date.parse(points[index - 1]!.observedAt)
    const current = Date.parse(points[index]!.observedAt)
    if (!Number.isFinite(previous) || !Number.isFinite(current)) return Number.POSITIVE_INFINITY
    longest = Math.max(longest, current - previous)
  }
  return longest
}

/** 连续缺口是否还在可接受范围（超过窗口 1/5 就判读不到）。 */
export function hasAcceptableGaps(
  points: readonly LongShortRatioPoint[],
  maximumConsecutiveGapMs: number = longShortRatioPolicy.maximumConsecutiveGapMs
): boolean {
  return longestConsecutiveGapMs(points) <= maximumConsecutiveGapMs
}

export function isLongShortRatioPoint(value: unknown): value is LongShortRatioPoint {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const point = value as Record<string, unknown>
  if (typeof point.observedAt !== 'string' || !longShortRatioPolicy.canonicalUtcMillisPattern.test(point.observedAt)) return false
  if (Date.parse(point.observedAt) === Number.NaN || !Number.isFinite(Date.parse(point.observedAt))) return false
  if (typeof point.ratio !== 'number' || !Number.isFinite(point.ratio) || point.ratio <= 0) return false
  // 比值过万说明字段拿错了（比如把价格当比值）。
  return point.ratio < longShortRatioPolicy.maximumRatio
}

/** 一条序列：升序、无重复时刻、点数在上限内、每点合法。 */
export function isLongShortRatioSeries(
  value: unknown,
  maximumPoints: number = longShortRatioPolicy.maximumPoints
): value is readonly LongShortRatioPoint[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > maximumPoints) return false
  let previous = ''
  for (const point of value) {
    if (!isLongShortRatioPoint(point)) return false
    if (point.observedAt <= previous) return false
    previous = point.observedAt
  }
  return true
}

export function longShortRatioUnavailable(): Extract<LongShortRatioResult, { state: 'unavailable' }> {
  return Object.freeze({ state: 'unavailable', failureCode: longShortRatioPolicy.unavailableFailureCode })
}
