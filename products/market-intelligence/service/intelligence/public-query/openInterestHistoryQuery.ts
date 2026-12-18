import { isWithinUtf8JsonBudget } from '../../../contracts/intelligenceQueryContracts'
import { utcDayCloseSeries } from '@platform/time/utcDayCloseSeries'
import {
  isCanonicalOpenInterestTime,
  isOpenInterestChange,
  openInterestBucketPolicy,
  isOpenInterestSeries,
  isOpenInterestWindow,
  openInterestHistoryPolicy,
  openInterestUnavailable,
  type OpenInterestChange,
  type OpenInterestHistoryResult,
  type OpenInterestPoint,
  type OpenInterestWindow
} from '../../../contracts/openInterestHistory'
import { detectLiquidationHints, liquidationHintPolicy, type LiquidationHint, type PositioningBar } from '../../../contracts/openInterestPositioning'
import type { PerpetualPositioningStore, PositioningStoredBar } from '../store/perpetualPositioningStore'

/** Read from the one bucket source; a second literal here would drift silently. */
const BUCKET_MS = openInterestBucketPolicy.storageBucketMs

/**
 * How many buckets reach back to the oldest whole UTC day the day series needs.
 *
 * Whole days matter: a read that starts mid-day would make that day's last carried bucket look like
 * its close, and a close is only a close when the day is over. Days with no bucket stay absent —
 * nothing here fills a gap.
 */
function barsForDayCloses(asOfMs: number): number {
  const todayMs = Math.floor(asOfMs / 86_400_000) * 86_400_000
  const startMs = todayMs - (openInterestHistoryPolicy.maximumDailySamples - 1) * 86_400_000
  return Math.max(1, Math.ceil((asOfMs - startMs) / BUCKET_MS))
}

/**
 * Reads the positioning series and shapes it for one window.
 *
 * The 7-day view is folded here rather than stored: the same 15-minute rows answer both
 * windows, so there is one history and two readings. Folding groups by UTC hour and keeps the
 * hour's last bucket, stamped at the hour's start — the value is the newest reading inside
 * that hour, which is why the last point can describe a bucket up to 45 minutes newer than
 * its own timestamp.
 *
 * The liquidation read needs 96 buckets of volume before each candidate, so the store is asked
 * for the window plus that lookback; marks outside the window are dropped afterwards.
 */
export async function queryOpenInterestHistoryAsync(input: Readonly<{
  asOf: string
  window: unknown
  store: Pick<PerpetualPositioningStore, 'read'>
  /**
   * Ask for the day-close series as well. Default false: this read is on the dashboard's load path
   * (one per card, one per window switch) and nothing ranks day closes yet, so the default must cost
   * exactly what it cost before the series existed.
   */
  includeDailyCloses?: boolean
}>): Promise<OpenInterestHistoryResult> {
  if (!isCanonicalOpenInterestTime(input.asOf) || !isOpenInterestWindow(input.window)) return openInterestUnavailable()
  const window: OpenInterestWindow = input.window
  try {
    const { resolution, maximumPointsPerAsset } = openInterestHistoryPolicy.windows[window]
    const windowBars = resolution === '1h' ? openInterestHistoryPolicy.windows['7d'].spanMs / BUCKET_MS : openInterestHistoryPolicy.windows['24h'].spanMs / BUCKET_MS
    const asOfMs = Date.parse(input.asOf)
    // When the day series is asked for, one read answers both it and the window: the series reaches
    // further back, and a second query could not disagree with the card about which bucket closed a
    // day. Without the series the read is the window plus its lookback, as it always was.
    const withDayCloses = input.includeDailyCloses === true
    const bars = withDayCloses
      ? Math.max(windowBars + liquidationHintPolicy.lookbackBars, barsForDayCloses(asOfMs))
      : windowBars + liquidationHintPolicy.lookbackBars
    const read = await input.store.read({ asOf: input.asOf, bars })
    if (read.state === 'unavailable') return openInterestUnavailable()
    if (read.state === 'empty') return { state: 'empty', asOf: input.asOf, window }

    const btc = project(read.btc, window, asOfMs, maximumPointsPerAsset)
    const eth = project(read.eth, window, asOfMs, maximumPointsPerAsset)
    if (btc === undefined || eth === undefined) return openInterestUnavailable()

    // Everything the window reports reads the same rows it always did; only the day closes look past
    // the window, so the longer read does not change a single windowed number.
    const windowRead = (rows: readonly PositioningStoredBar[]) => rows.slice(-(windowBars + liquidationHintPolicy.lookbackBars))
    const btcWindow = windowRead(read.btc)
    const ethWindow = windowRead(read.eth)
    const change = changeOf(btcWindow, ethWindow)
    // 两条方向各判一次：多头看跌、空头看涨，同一份数据、同一套门槛。
    const hints = [
      detect(btcWindow, 'btc', asOfMs, window, 'long'),
      detect(btcWindow, 'btc', asOfMs, window, 'short'),
      detect(ethWindow, 'eth', asOfMs, window, 'long'),
      detect(ethWindow, 'eth', asOfMs, window, 'short')
    ]
    const hintsState = hints.some(entry => entry.state === 'unavailable') ? 'unavailable' as const : 'available' as const
    const usableHints = hints.flatMap(entry => entry.hints).sort((left, right) => left.observedAt.localeCompare(right.observedAt))

    // 折叠点按小时盖戳，最后那个点的时刻可能比它承载的读数早 45 分钟；「是否滞后」要判真实读数，
    // 所以把窗口内**折叠前**的最新一条一起带出去（两个资产取更晚的那条）。
    const newestReadingAt = [btc.windowRows.at(-1)?.observedAt, eth.windowRows.at(-1)?.observedAt]
      .filter((value): value is string => value !== undefined)
      .sort()
      .at(-1)
    // 日收盘由同一份读数按 UTC 日各取最后一格，缺的那天就是不补（`utcDayCloseSeries`）。
    const dailyCloses = withDayCloses ? {
      btc: utcDayCloseSeries(read.btc, (row) => row.observedAt, (row) => row.notionalUsd, openInterestHistoryPolicy.maximumDailySamples),
      eth: utcDayCloseSeries(read.eth, (row) => row.observedAt, (row) => row.notionalUsd, openInterestHistoryPolicy.maximumDailySamples)
    } : undefined
    // 最新收盘价只为「现价 vs 最密成交带」那一格距离服务：同一批行里本来就有 closePrice，
    // 不额外发请求；某个资产那一格没有价格就不带它，投影会记「位置判不了」。
    const latestClose = (rows: readonly PositioningStoredBar[]): number | undefined => {
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        const price = rows[index]!.closePrice
        if (typeof price === 'number' && Number.isFinite(price) && price > 0) return price
      }
      return undefined
    }
    const btcClose = latestClose(btcWindow)
    const ethClose = latestClose(ethWindow)
    const latestClosePrice = btcClose === undefined && ethClose === undefined
      ? undefined
      : { ...(btcClose === undefined ? {} : { btc: btcClose }), ...(ethClose === undefined ? {} : { eth: ethClose }) }
    const base = {
      state: 'available' as const,
      asOf: input.asOf,
      window,
      btc: btc.points,
      eth: eth.points,
      ...(dailyCloses ? { dailyCloses } : {}),
      ...(newestReadingAt ? { newestReadingAt } : {}),
      ...(latestClosePrice ? { latestClosePrice } : {}),
      ...(change ? { change } : {}),
      liquidationHintsState: hintsState
    }
    /**
     * 窗口里**有多少带多少**（用户 2026-11-29：「这个区间里面，有多少显示多少」）。
     *
     * 唯一的天花板是 `maximumDtoBytes`：装不下时从**最旧的**开始丢，差额靠 `liquidationHintsTotal`
     * 说出来，绝不因为装不下就把整张图变成「读不到」。计数是「判定产出的全部命中」，不是「带走的
     * 那几个」——卡上那句「图上还有 N 次」就靠它。
     */
    const outputOf = (carried: readonly LiquidationHint[]): OpenInterestHistoryResult => ({
      ...base,
      ...(usableHints.length > 0 ? { liquidationHintsTotal: usableHints.length } : {}),
      ...(carried.length > 0 ? { liquidationHints: Object.freeze(carried) } : {}),
      ...(carried.length < usableHints.length ? { liquidationHintsTruncated: true } : {})
    })
    // `slice(-0)` 是 `slice(0)`（整份数组），所以这里按长度减，不按负下标取。
    const newest = (count: number): readonly LiquidationHint[] => count <= 0 ? [] : usableHints.slice(usableHints.length - count)
    const fits = (count: number): boolean =>
      isWithinUtf8JsonBudget(outputOf(newest(count)), openInterestHistoryPolicy.maximumDtoBytes)
    // 连一条都装不下时才是真的读不到：曲线本身就要占掉大半预算。
    if (!fits(0)) return openInterestUnavailable()
    // 二分找「装得下的最大后缀」：命中有多少条由窗口决定，不能按一个写死的条数砍。
    let carried = 0
    let upper = usableHints.length
    while (carried < upper) {
      const middle = Math.ceil((carried + upper) / 2)
      if (fits(middle)) carried = middle
      else upper = middle - 1
    }
    return outputOf(newest(carried))
  } catch {
    return openInterestUnavailable()
  }
}

type Projected = Readonly<{ points: readonly OpenInterestPoint[]; windowRows: readonly PositioningStoredBar[] }>

function project(rows: readonly PositioningStoredBar[], window: OpenInterestWindow, asOfMs: number, maximum: number): Projected | undefined {
  const inWindow = rows.slice(-Math.floor((window === '7d' ? openInterestHistoryPolicy.windows['7d'].spanMs : openInterestHistoryPolicy.windows['24h'].spanMs) / BUCKET_MS))
  if (inWindow.length === 0) return { points: [], windowRows: [] }
  const points = openInterestHistoryPolicy.windows[window].resolution === '1h' ? foldToHours(inWindow) : inWindow.map(toPoint)
  if (!isOpenInterestSeries(points, new Date(asOfMs).toISOString())) return undefined
  if (points.length > maximum) return undefined
  return { points, windowRows: inWindow }
}

function foldToHours(rows: readonly PositioningStoredBar[]): readonly OpenInterestPoint[] {
  const byHour = new Map<number, PositioningStoredBar>()
  for (const row of rows) {
    const hour = Math.floor(Date.parse(row.observedAt) / 3_600_000) * 3_600_000
    const current = byHour.get(hour)
    if (!current || row.observedAt > current.observedAt) byHour.set(hour, row)
  }
  return [...byHour.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([hour, row]) => Object.freeze({ observedAt: new Date(hour).toISOString(), notionalUsd: row.notionalUsd }))
}

function toPoint(row: PositioningStoredBar): OpenInterestPoint {
  return Object.freeze({ observedAt: row.observedAt, notionalUsd: row.notionalUsd })
}

/**
 * Changes are read from the native 15-minute rows, not from the folded points: folding moves
 * the newest reading up to 45 minutes earlier, and a 1-hour change computed off a folded point
 * would quietly describe a different hour.
 */
function changeOf(btc: readonly PositioningStoredBar[], eth: readonly PositioningStoredBar[]): Readonly<Record<'btc' | 'eth', OpenInterestChange>> | undefined {
  const btcChange = changeFor(btc)
  const ethChange = changeFor(eth)
  if (!btcChange && !ethChange) return undefined
  return { btc: btcChange ?? {}, eth: ethChange ?? {} }
}

function changeFor(rows: readonly PositioningStoredBar[]): OpenInterestChange | undefined {
  const latest = rows.at(-1)
  if (!latest) return undefined
  const latestMs = Date.parse(latest.observedAt)
  const at = (ms: number) => rows.find(row => Date.parse(row.observedAt) === ms)?.notionalUsd
  const change: { h1Pct?: number; h24Pct?: number } = {}
  const h1 = at(latestMs - openInterestHistoryPolicy.changeWindowsMs.h1)
  const h24 = at(latestMs - openInterestHistoryPolicy.changeWindowsMs.h24)
  if (h1 !== undefined) {
    const value = percentChange(h1, latest.notionalUsd)
    if (isOpenInterestChange(value)) change.h1Pct = round(value)
  }
  if (h24 !== undefined) {
    const value = percentChange(h24, latest.notionalUsd)
    if (isOpenInterestChange(value)) change.h24Pct = round(value)
  }
  if (change.h1Pct === undefined && change.h24Pct === undefined) return undefined
  return change
}

/**
 * Only closed buckets are judged, and only marks inside the window are reported. A bucket is
 * closed once its 15 minutes have elapsed; the newest one usually has not.
 */
function detect(rows: readonly PositioningStoredBar[], asset: 'btc' | 'eth', asOfMs: number, window: OpenInterestWindow, direction: 'long' | 'short') {
  const closed = rows.filter(row => Date.parse(row.observedAt) + BUCKET_MS <= asOfMs)
  const bars: PositioningBar[] = closed.map(row => Object.freeze({
    observedAt: row.observedAt,
    notionalUsd: row.notionalUsd,
    volumeBase: row.volumeBase,
    closePrice: row.closePrice
  }))
  const result = detectLiquidationHints({ asset, bars, direction })
  const from = asOfMs - (window === '7d' ? openInterestHistoryPolicy.windows['7d'].spanMs : openInterestHistoryPolicy.windows['24h'].spanMs)
  return {
    state: result.state,
    hints: result.hints.filter(hint => Date.parse(hint.observedAt) >= from)
  }
}

function percentChange(from: number, to: number): number {
  if (!(from > 0)) return Number.NaN
  return ((to - from) / from) * 100
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}
