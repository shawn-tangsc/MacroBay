import { areConsecutiveUsEquityTradingDays } from '@capabilities/event-watch/browser'

/**
 * ETF net flow summed over a window of trading rows.
 *
 * The source returns one row per completed trading day. This helper deliberately re-normalizes the
 * order instead of trusting it: rows are sorted by `tradingDate` first, so an out-of-order array
 * still yields the same windows. A duplicate `tradingDate` is ambiguous (which revision wins?) and
 * fails closed to `undefined` instead of silently merging. Windows are counted in **rows**, never
 * calendar days: a Friday-to-Monday weekend gap still counts as two trading days.
 *
 * A short window is never padded, extrapolated, or back-filled. `coveredDays` is the number of
 * **consecutive trading days** actually summed — counted back from the newest row, so a missing
 * session in the middle makes it smaller than the row count — and `complete` is true only when that
 * equals `windowDays`.
 *
 * The continuity rule is the NYSE calendar's (`areConsecutiveUsEquityTradingDays`), the same one the
 * anomaly rule judges its three days with: a weekend or a market holiday is not a gap, a session the
 * source skipped is. A window that spans a gap is not a shorter window wearing the same name — the
 * caller must show it as short rather than print its sum.

 *
 * The window lengths are a parameter rather than a constant because three readings ask for three
 * different ones — the panel draws five and twenty days, the analysis snapshot publishes the same
 * two as facts, and the anomaly rule judges three — and every one of them must be the same
 * arithmetic. A second copy of this loop is how a weekend ends up counted once per caller.
 */
export const etfFlowPolicy = Object.freeze({
  /** The windows the panel draws and the analysis snapshot publishes as cumulative facts. */
  cumulativeWindows: Object.freeze([5, 20] as const),
  tradingDatePattern: /^\d{4}-\d{2}-\d{2}$/
} as const)

/**
 * 这条规则的判据：一段窗口相对**自身的常态**有多极端。
 *
 * 为什么不是绝对的美元阈值（2026-11-28 定）：绝对值在两种行情下含义完全不同——同一条 −1 亿
 * 的线，在单边流出期几乎每天成立（库内 22 个交易日里 BTC 有 19 个三日窗口过线），在平稳期却
 * 几个月不出现一次。过线率 95% 的判据描述的是状态，不是异常。
 *
 * 三个数字放在合同里、不放在规则文件里，理由与求和一致：判据只此一份，卡片、通知、分析读到的
 * 「几倍算异常」必须是同一个数。
 */
export const etfFlowAnomalyPolicy = Object.freeze({
  /** 判据窗口：3 个连续交易日。 */
  windowDays: 3,
  /** 基线：窗口之前 20 个交易日的「单日净流绝对值」中位数。 */
  baselineDays: 20,
  /** 三日累计（或单日）达到基线的这个倍数 → medium。 */
  mediumMultiple: 2.5,
  /** 达到基线的这个倍数 → high。 */
  highMultiple: 4,
  /** 单日净流达到基线的这个倍数 → 不等三日凑齐，直接触发。 */
  accelerationMultiple: 2,
  /** 基线至少要有这么多天，否则倍数不可比（缺一天就把「常态」估低了）。 */
  minimumBaselineDays: 20
} as const)

/**
 * 这条读数允许从哪里到达读者。
 *
 * **一个事实一个开关，不是每个出口一个开关。** 资金面卡片上的牌子是它的正身，通知是另一个
 * 出口：牌子还没上、通知先到，读者打开看板找不到它，第一反应是通知坏了——通知的可信度只有
 * 一次。所以牌子的开关是总闸，任何新出口（日报、推送）都读这里，不许各自再开一个。
 */
export const etfFlowSignalOutletPolicy = Object.freeze({
  /** 资金面卡片标题旁的牌子。总闸：它关着，其他出口一律关。 */
  panel: true,
  /** 通知中心。与牌子同开同关：牌子在，通知才发。 */
  notification: true
} as const)

export type EtfFlowSignalOutlet = keyof typeof etfFlowSignalOutletPolicy

/** 开关的取值表。生产读 {@link etfFlowSignalOutletPolicy}，用例传自己的表来钉住每种组合。 */
export type EtfFlowSignalOutletSwitch = Readonly<Record<EtfFlowSignalOutlet, boolean>>

/** 出口是否开着：总闸（牌子）关着时，单个出口写了 `true` 也不算开。 */
export function isEtfFlowSignalOutletOpen(switchState: EtfFlowSignalOutletSwitch, outlet: EtfFlowSignalOutlet): boolean {
  return switchState.panel && switchState[outlet]
}

export type EtfCumulativeFlowWindow = Readonly<{
  windowDays: number
  coveredDays: number
  netFlowUsd: number
  complete: boolean
}>

type FlowRow = Readonly<{ tradingDate: string; netFlowUsd: number }>

export function computeEtfCumulativeFlow(rows: unknown, windowDays: readonly number[] = etfFlowPolicy.cumulativeWindows): readonly EtfCumulativeFlowWindow[] | undefined {
  try {
    if (!Array.isArray(rows) || rows.length === 0) return undefined
    if (!isWindowList(windowDays)) return undefined
    const normalized: FlowRow[] = []
    for (const row of rows) {
      if (!isFlowRow(row)) return undefined
      normalized.push({ tradingDate: row.tradingDate, netFlowUsd: row.netFlowUsd })
    }
    normalized.sort((left, right) => left.tradingDate < right.tradingDate ? -1 : left.tradingDate > right.tradingDate ? 1 : 0)
    for (let index = 1; index < normalized.length; index += 1) {
      if (normalized[index]!.tradingDate === normalized[index - 1]!.tradingDate) return undefined
    }
    const windows: EtfCumulativeFlowWindow[] = []
    for (const window of windowDays) {
      const covered = normalized.slice(-window)
      const total = covered.reduce((sum, row) => sum + row.netFlowUsd, 0)
      if (!Number.isFinite(total)) return undefined
      const coveredDays = consecutiveTradingTail(covered.map(row => row.tradingDate))
      windows.push(Object.freeze({
        windowDays: window,
        coveredDays,
        netFlowUsd: Object.is(total, -0) ? 0 : total,
        complete: coveredDays === window
      }))
    }
    return Object.freeze(windows)
  } catch {
    return undefined
  }
}

/**
 * The newest complete window at or below `windowDays`, or `undefined` when none is complete.
 *
 * The outflow rule asks one question — "is the last three trading days a large net outflow?" — and
 * must not be handed a three-day total summed over two days. Keeping that check here means the rule
 * cannot forget it, and the window list it asks for stays a single number.
 */
export function latestCompleteWindow(windows: readonly EtfCumulativeFlowWindow[] | undefined, windowDays: number): EtfCumulativeFlowWindow | undefined {
  return windows?.find(window => window.windowDays === windowDays && window.complete)
}

/**
 * How many consecutive trading days the tail of `days` covers.
 *
 * Counted from the newest day backwards: `[10-01, 10-02, 10-05]` (10-03/04 were a weekend) is 3,
 * `[10-01, 10-02, 10-14]` is 1 because 10-05..10-13 should have traded. A row stamped on a date the
 * calendar says was closed is not counted at all — it cannot anchor a window.
 */
function consecutiveTradingTail(days: readonly string[]): number {
  for (let length = days.length; length >= 2; length -= 1) {
    if (areConsecutiveUsEquityTradingDays(days.slice(-length))) return length
  }
  return days.length > 0 && areConsecutiveUsEquityTradingDays(days.slice(-1)) ? 1 : 0
}

function isWindowList(value: unknown): value is readonly number[] {
  if (!Array.isArray(value) || value.length === 0) return false
  const seen = new Set<number>()
  for (const entry of value) {
    if (!Number.isSafeInteger(entry) || entry < 1) return false
    if (seen.has(entry)) return false
    seen.add(entry)
  }
  return true
}

function isFlowRow(value: unknown): value is FlowRow {
  if (!isPlainRecord(value)) return false
  return isTradingDate(value.tradingDate) &&
    typeof value.netFlowUsd === 'number' && Number.isFinite(value.netFlowUsd) && !Object.is(value.netFlowUsd, -0)
}

function isTradingDate(value: unknown): value is string {
  if (typeof value !== 'string' || !etfFlowPolicy.tradingDatePattern.test(value)) return false
  const parsed = Date.parse(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype && Object.getOwnPropertySymbols(value).length === 0
}

export type EtfCapitalFlowUpdate = Readonly<{
  kind: 'arrived' | 'revised'
  asset: 'BTC' | 'ETH'
  tradingDate: string
  netFlowUsd: number
  /** 改数时读者上次看到的那个值；`arrived` 没有它。 */
  previousUsd?: number
  /**
   * 这一轮采集的时刻（不是交易日零点）：中心里那一条的「发生时间」必须是读者**今天几点收到的**，
   * 写成交易日零点会让往回翻的人对不上号（产品 2026-11-18 审出来的）。正文里已有交易日。
   */
  occurredAt: string
}>
