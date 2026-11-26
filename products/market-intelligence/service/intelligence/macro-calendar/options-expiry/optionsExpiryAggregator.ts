/**
 * 期权主到期的**聚合口径**（R46 技术方案 §5）。全仓只有这一份：
 *
 * - **月度 = `settlement_period === 'month'`**，不是「到期日列表里挑一条最近的」。
 *   Deribit 的日到期与月度同刻（2026-11-26 周四的日到期、11-27 周五的月度都是 08:00Z），
 *   只按时刻筛会把日/周/月一起算进来，OI 直接翻两三倍。
 * - 到期时刻**以源给的为准**（用户 2026-11-26 拍：源优先、规则兜底）。同一条合约清单里
 *   月度合约自带 `expiration_timestamp`，就取它；08:00 UTC 只在源没给这个月时用来生成事件行。
 * - 规模 = `Σ(OI × contract_size × underlying_price)`；`contract_size` **从合约清单读**，不许硬编码 1。
 * - 任一参与合约**缺标的价** → 整档 `missing-underlying-price`、总额为空：
 *   不许剔掉缺价合约再报一个更小的数（那是静默低估）。
 */
export const optionsExpirySnapshotPolicy = Object.freeze({
  sourceId: 'deribit-options',
  currencies: ['BTC', 'ETH'] as const,
  /** 源给的闭集；只有 `month` 参与聚合，日/周到期是另外两档（不是季度）。 */
  settlementPeriods: ['day', 'week', 'month'] as const,
  monthlySettlementPeriod: 'month',
  /**
   * **规则兜底**用的到期时刻：08:00 UTC。**全仓只有这一个字面量**——排期那侧
   * （`optionsExpirySchedulePolicy.expiryHourUtc`）引用它，不另写一个 8。
   *
   * 源给了时刻就以源为准（用户 2026-11-26 拍）；这个值只在「源没给这个月」时用来生成事件行，
   * 以及用来算 `options-expiry.schedule-difference` 的另一端。
   */
  expiryHourUtc: 8,
  table: 'mi_options_expiry_snapshots',
  /** 详情不要求历史（PRD §7）：过期 30 天后删；`retentionDays` 是偏斜卡的既有口径，不是这一张表。 */
  purgeAfterDays: 30
})

export type OptionsExpiryCurrency = typeof optionsExpirySnapshotPolicy.currencies[number]
export type OptionsExpirySnapshotState = 'available' | 'missing-underlying-price'

/** 一条合约：`contractSize` 与 `settlementPeriod` 都来自 `get_instruments`，不是猜的。 */
export type OptionsExpiryContract = Readonly<{
  instrumentName: string
  expiryMs: number
  contractSize: number
  settlementPeriod: string
  optionType: 'call' | 'put'
}>

/** 一条合约的摘要：只有 OI 与标的价参与聚合。 */
export type OptionsExpiryQuote = Readonly<{
  instrumentName: string
  openInterest: number
  underlyingPrice?: number
}>

export type OptionsExpiryChain = Readonly<{
  currency: OptionsExpiryCurrency
  /** 这一轮读链的时刻（UTC，规范瞬时）。 */
  observedAt: string
  contracts: readonly OptionsExpiryContract[]
  quotes: readonly OptionsExpiryQuote[]
}>

export type OptionsExpirySnapshot = Readonly<{
  /** UTC 日历日（到期日）。 */
  expiryDate: string
  currency: OptionsExpiryCurrency
  observedAt: string
  openInterestTotal: number
  openInterestCalls: number
  openInterestPuts: number
  /** 缺标的价时为空——**不是 0**。 */
  notionalUsd: number | null
  state: OptionsExpirySnapshotState
  /** 参与聚合的合约数（诊断用；不进契约）。 */
  contracts: number
}>

/** 源给的一个月的到期：`month` 是 `YYYY-MM`，`scheduledAt` 是源给的瞬时（不再套 08:00Z）。 */
export type OptionsExpirySourceMonth = Readonly<{
  month: string
  expiryDate: string
  scheduledAt: string
}>

export type OptionsExpiryAggregation = Readonly<{
  snapshots: readonly OptionsExpirySnapshot[]
  dropped: Readonly<{
    /** `settlement_period` 不是 month（日/周到期）。 */
    notMonthly: number
    /** 没有可用面值（缺失 / ≤0）：不参与，也不当 1。 */
    noContractSize: number
    /** 有合约没有摘要：这一天可能少算，整档按缺数处理。 */
    noQuote: number
    /** 参与合约里缺标的价：整档 missing-underlying-price。 */
    noUnderlyingPrice: number
    /** 到期日解析不出来的行。 */
    unreadableExpiry: number
  }>
}>


/**
 * 聚合：同一 `observedAt` 的一批链 → 每个（到期日, 币种）一行。
 *
 * 看涨/看跌 OI 与总额**用同一批合约、同一观测时刻**算——这是「同快照」判据（PRD 判据 6）
 * 的实现方式：它们只能来自这一行，不可能来自两次采集。
 */
export function aggregateOptionsExpiries(chains: readonly OptionsExpiryChain[]): OptionsExpiryAggregation {
  const policy = optionsExpirySnapshotPolicy
  const dropped = { notMonthly: 0, noContractSize: 0, noQuote: 0, noUnderlyingPrice: 0, unreadableExpiry: 0 }
  const groups = new Map<string, {
    expiryDate: string
    currency: OptionsExpiryCurrency
    observedAt: string
    total: number
    calls: number
    puts: number
    notional: number
    contracts: number
    missingPrice: boolean
  }>()
  for (const chain of chains) {
    const quotes = new Map(chain.quotes.map((quote) => [quote.instrumentName, quote]))
    for (const contract of chain.contracts) {
      if (contract.settlementPeriod !== policy.monthlySettlementPeriod) { dropped.notMonthly += 1; continue }
      const expiryDate = utcDayOf(contract.expiryMs)
      if (expiryDate === undefined) { dropped.unreadableExpiry += 1; continue }
      /**
       * **时刻用源给的，不再按 08:00Z 卡窗**（用户 2026-11-26 拍：源给了以源为准，规则只兜底）。
       * 以前这里把「不在 08:00Z ±10 分钟」的月度合约判成丢弃——源把某个到期挪到 07:30Z 时，
       * 这一档就整月消失，读者看到的不是「时刻变了」而是「这个月没有到期」。时刻挪动的可见性
       * 改由 `options-expiry.schedule-difference` 那条日志承担（只报不删）。
       */
      if (!Number.isFinite(contract.contractSize) || contract.contractSize <= 0) { dropped.noContractSize += 1; continue }
      const quote = quotes.get(contract.instrumentName)
      if (quote === undefined) { dropped.noQuote += 1 }
      const key = `${expiryDate}|${chain.currency}`
      const group = groups.get(key) ?? {
        expiryDate, currency: chain.currency, observedAt: chain.observedAt,
        total: 0, calls: 0, puts: 0, notional: 0, contracts: 0, missingPrice: false
      }
      // 没有摘要＝这一条我们不知道 OI：整档按缺数处理，不拿剩下的凑一个更小的总额。
      if (quote === undefined) group.missingPrice = true
      const openInterest = quote === undefined ? 0 : quote.openInterest
      const size = openInterest * contract.contractSize
      group.total += size
      if (contract.optionType === 'call') group.calls += size
      else group.puts += size
      if (openInterest !== 0) {
        if (quote?.underlyingPrice === undefined) {
          dropped.noUnderlyingPrice += 1
          group.missingPrice = true
        } else {
          group.notional += size * quote.underlyingPrice
        }
      }
      group.contracts += 1
      groups.set(key, group)
    }
  }
  const snapshots = [...groups.values()]
    .sort((left, right) => left.expiryDate.localeCompare(right.expiryDate) || left.currency.localeCompare(right.currency))
    .map((group) => Object.freeze({
      expiryDate: group.expiryDate,
      currency: group.currency,
      observedAt: group.observedAt,
      openInterestTotal: group.total,
      openInterestCalls: group.calls,
      openInterestPuts: group.puts,
      notionalUsd: group.missingPrice ? null : group.notional,
      state: group.missingPrice ? 'missing-underlying-price' as const : 'available' as const,
      contracts: group.contracts
    }))
  return Object.freeze({ snapshots: Object.freeze(snapshots), dropped: Object.freeze(dropped) })
}

/** 到期日（UTC 日历日）；毫秒不是有效瞬时就是 `undefined`。 */
export function utcDayOf(expiryMs: number): string | undefined {
  if (!Number.isFinite(expiryMs)) return undefined
  const date = new Date(expiryMs)
  if (!Number.isFinite(date.getTime())) return undefined
  return date.toISOString().slice(0, 10)
}

/**
 * **源说每个月的到期是哪天几点**（用户 2026-11-26 拍：源优先、规则兜底）。
 *
 * 只看 `settlement_period === 'month'` 的合约——日/周到期不进主到期（PRD：主到期是月度）。
 * 面值与摘要**都不参与**：这是日程，不是规模；缺面值的月份照样有到期日。
 *
 * 同一个月同一个币种的所有合约共用一个 `expiration_timestamp`。万一源给得不一致，
 * 取**最早**的那一个（确定性优先），差异本身由 `options-expiry.schedule-difference` 那条日志兜住。
 */
export function readOptionsExpirySourceMonths(chains: readonly OptionsExpiryChain[]): readonly OptionsExpirySourceMonth[] {
  const byMonth = new Map<string, OptionsExpirySourceMonth>()
  for (const chain of chains) {
    for (const contract of chain.contracts) {
      if (contract.settlementPeriod !== optionsExpirySnapshotPolicy.monthlySettlementPeriod) continue
      const expiryDate = utcDayOf(contract.expiryMs)
      if (expiryDate === undefined) continue
      const month = expiryDate.slice(0, 7)
      const scheduledAt = new Date(contract.expiryMs).toISOString()
      const seen = byMonth.get(month)
      if (seen !== undefined && seen.scheduledAt <= scheduledAt) continue
      byMonth.set(month, Object.freeze({ month, expiryDate, scheduledAt }))
    }
  }
  return Object.freeze([...byMonth.values()].sort((left, right) => left.month.localeCompare(right.month)))
}
