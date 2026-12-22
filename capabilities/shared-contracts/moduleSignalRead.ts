import {
  moduleSignalContract,
  signalCalendarDayMs,
  type ModuleSignal,
  type SignalWindow
} from './moduleSignal'

/**
 * What one signal read answers: the signals, or the fact that the read did not happen.
 *
 * The two are not the same fact and the reader acts differently on them — "this signal has not been
 * analysed yet" means wait, "the record could not be read" means retry or report. A bare array made
 * them one value: a failed read looked exactly like a quiet market, and the chip simply disappeared.
 *
 * Three codes, not one, because the remedies differ:
 *
 * - `query-failed` — the read threw. Retry is honest: it can succeed next time.
 * - `invalid-as-of` — the caller's instant is not usable. Retry is a fake button: the same call can
 *   never succeed, so the reader is told the time is wrong instead of being offered a dead control.
 * - `contract-invalid` — the answer was not the shape this version reads. Not the reader's fault and
 *   not retryable; it is a defect, and it must be visible rather than filtered away.
 */
export type ModuleSignalReadFailureCode = 'query-failed' | 'invalid-as-of' | 'contract-invalid'

/** One signal together with the coverage window it was read under. */
export type SignalWithWindow<ModuleId extends string = string> = Readonly<{ signal: ModuleSignal<ModuleId>; window: SignalWindow }>

export type ModuleSignalRead<ModuleId extends string = string> =
  | Readonly<{
    state: 'available'
    signals: readonly SignalWithWindow<ModuleId>[]
    /**
     * How many entries were dropped for not being a signal this version reads.
     *
     * Zero on a healthy read. A non-zero count means the producer and this contract disagree — the
     * entries are still dropped (a chip must never render half a reading) but the disagreement is
     * counted instead of hidden, which is the whole difference between "no signal" and "a bug".
     */
    droppedInvalid: number
  }>
  | Readonly<{ state: 'unavailable'; failureCode: ModuleSignalReadFailureCode }>

export const moduleSignalReadPolicy = Object.freeze({
  version: 'moduleSignalRead.v1',
  failureCodes: Object.freeze(['query-failed', 'invalid-as-of', 'contract-invalid'] as const),
  /**
   * The one statement of what each failure allows. Retryability is decided here and nowhere else, so
   * the main process, the client and the chip cannot disagree about whether the reader has something
   * to press.
   */
  failures: Object.freeze({
    'query-failed': Object.freeze({ retryable: true }),
    'invalid-as-of': Object.freeze({ retryable: false }),
    'contract-invalid': Object.freeze({ retryable: false })
  } satisfies Record<ModuleSignalReadFailureCode, Readonly<{ retryable: boolean }>>),
  /** Card-specific sentences live under `<base>.<code>`, so the wording can differ but not the rules. */
  copyKeySeparator: '.'
})

export function isModuleSignalRead(value: unknown): value is ModuleSignalRead {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (record.state === 'available') {
    return Array.isArray(record.signals) && Number.isSafeInteger(record.droppedInvalid) && (record.droppedInvalid as number) >= 0
  }
  return record.state === 'unavailable' &&
    typeof record.failureCode === 'string' &&
    moduleSignalReadPolicy.failureCodes.includes(record.failureCode as ModuleSignalReadFailureCode)
}

/** Whether the reader is offered a retry for this failure. One place decides. */
export function isModuleSignalReadRetryable(code: ModuleSignalReadFailureCode): boolean {
  return moduleSignalReadPolicy.failures[code].retryable
}

/** The sentence for one card, chosen by the same code table the rules came from. */
export function moduleSignalReadCopyKey(base: string, code: ModuleSignalReadFailureCode): string {
  return `${base}${moduleSignalReadPolicy.copyKeySeparator}${code}`
}

/** Every signal in a successful read, without the window — what the chips project from. */
export function moduleSignalsOf(read: ModuleSignalRead): readonly ModuleSignal[] | undefined {
  return read.state === 'available' ? read.signals.map(entry => entry.signal) : undefined
}

/**
 * True when the value is a coverage window, all three shapes it can take.
 *
 * Lives here with the read shape because the read validates the same windows the evidence rows do:
 * two guards would accept two different sets of windows, and a chip would render a reading the
 * ledger cannot store.
 */
export function isSignalWindow(value: unknown): value is SignalWindow {
  if (!isPlainRecord(value)) return false
  if (value.unit === 'buckets') {
    return hasExactKeys(value, ['unit', 'amount', 'bucketMs', 'upperBoundMs']) &&
      Number.isSafeInteger(value.amount) && (value.amount as number) > 0 &&
      Number.isSafeInteger(value.bucketMs) && (value.bucketMs as number) > 0 && (value.bucketMs as number) <= moduleSignalContract.maximumBucketMs &&
      Number.isFinite(value.upperBoundMs) && value.upperBoundMs === (value.amount as number) * (value.bucketMs as number)
  }
  if (value.unit === 'trading-days') {
    return hasExactKeys(value, ['unit', 'amount', 'upperBoundMs']) &&
      Number.isSafeInteger(value.amount) && (value.amount as number) > 0 && value.upperBoundMs === null
  }
  // 日历日窗口带毫秒上界，且必须**正好**等于天数 × 一天：一个和它的份数对不上的上界，
  // 与 `buckets` 那一支里同样的错误一样，是「几乎一份读数」，存下去面板就会在数字的位置留白。
  if (value.unit === 'calendar-days') {
    return hasExactKeys(value, ['unit', 'amount', 'upperBoundMs']) &&
      Number.isSafeInteger(value.amount) && (value.amount as number) > 0 &&
      Number.isFinite(value.upperBoundMs) && value.upperBoundMs === (value.amount as number) * signalCalendarDayMs
  }
  return false
}

function hasExactKeys(value: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean {
  const actual = Object.keys(value)
  return actual.length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
