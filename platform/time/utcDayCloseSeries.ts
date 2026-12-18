/**
 * Daily closes taken from an intraday series, with one definition of a day: UTC.
 *
 * A day contributes exactly one sample — the newest observation whose timestamp falls inside it —
 * and a day with no observation contributes none. Nothing is carried forward: filling a gap with
 * yesterday's close would raise `samples`, and `samples` is the only thing the percentile layer
 * uses to decide whether it has enough history to answer at all (20 sampling days).
 *
 * One implementation, because both read paths need it. The daily-aggregate row and the card must see
 * the same day closes, and a second grouping would sooner or later disagree about a day's boundary
 * or about whether a missing day counts — the two ways a "5 days posing as 20" gets back in.
 *
 * The bucket is a UTC day, never a trading day: these series are 24/7 (funding settlements, open
 * interest), so every calendar day where they traded is a sample. Dropping the weekend days of a
 * 24/7 asset would leave unequal spacing and a sample that leans towards its own weekdays.
 */
export type UtcDayClose = Readonly<{ day: string; close: number }>

export type UtcDayCloseSeries = Readonly<{
  /** What one sample stands for. A trading-day series must not borrow this type. */
  unit: 'utc-day'
  /**
   * How many closes the series carries. Days without an observation are not counted, and this
   * always equals `points.length` — a padded series cannot type-check as one.
   */
  samples: number
  /** Oldest first; at most the caller's cap, keeping the newest days. */
  points: readonly UtcDayClose[]
}>

export const utcDayClosePolicy = Object.freeze({
  dayPattern: /^\d{4}-\d{2}-\d{2}$/
})

/**
 * Groups `rows` into one close per UTC day.
 *
 * `maximumSamples` is a payload bound, not a rule about how much history exists: over the cap the
 * oldest days are dropped, so a caller that needs the newest twenty is never affected by it.
 */
export function utcDayCloseSeries<T>(
  rows: readonly T[],
  observedAt: (row: T) => string,
  close: (row: T) => number,
  maximumSamples: number
): UtcDayCloseSeries {
  if (!Number.isSafeInteger(maximumSamples) || maximumSamples <= 0) {
    throw new Error('utcDayCloseSeries needs a positive sample cap')
  }
  // Keep the newest observation of each day rather than the last array element: a store that hands
  // rows out of order must not turn an earlier bucket into the day's close.
  const byDay = new Map<string, Readonly<{ at: number; close: number }>>()
  for (const row of rows) {
    const at = observedAt(row)
    const value = close(row)
    if (!Number.isFinite(value)) continue
    const day = typeof at === 'string' ? at.slice(0, 10) : ''
    if (!utcDayClosePolicy.dayPattern.test(day)) continue
    const ms = Date.parse(at)
    if (!Number.isFinite(ms)) continue
    const current = byDay.get(day)
    if (!current || ms >= current.at) byDay.set(day, { at: ms, close: value })
  }
  const points = [...byDay.entries()]
    .sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0))
    .slice(-maximumSamples)
    .map(([day, sample]) => Object.freeze({ day, close: Object.is(sample.close, -0) ? 0 : sample.close }))
  return Object.freeze({ unit: 'utc-day' as const, samples: points.length, points: Object.freeze(points) })
}

/** The single validator both the IPC handler and the renderer client can call. */
export function isUtcDayCloseSeries(value: unknown): value is UtcDayCloseSeries {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record.unit !== 'utc-day') return false
  if (!Array.isArray(record.points)) return false
  // `samples` restates the length, so a padded series is rejected by shape rather than by a number
  // someone remembered to check.
  if (!Number.isSafeInteger(record.samples) || record.samples !== record.points.length) return false
  let previous = ''
  for (const point of record.points) {
    if (!point || typeof point !== 'object' || Array.isArray(point)) return false
    const entry = point as Record<string, unknown>
    if (typeof entry.day !== 'string' || !utcDayClosePolicy.dayPattern.test(entry.day)) return false
    if (entry.day <= previous) return false
    if (typeof entry.close !== 'number' || !Number.isFinite(entry.close)) return false
    previous = entry.day
  }
  return true
}
