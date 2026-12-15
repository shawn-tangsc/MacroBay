import { newsBudgetLimits } from './newsBudgetLimits'
import { isCanonicalSignalTime, moduleSignalPolicy, signalCalendarDayMs, type ModuleSignal, type SignalSeverity, type SignalWindow } from './moduleSignal'
import { SignalLedgerError, signalLedgerErrorCodes } from './signalLedgerErrors'

/**
 * What a signal decision leaves behind, so a reader can ask "why was this not analysed".
 *
 * The trigger ledger already carries the decision, the reason and the instant; this is the one
 * optional column that keeps the readings that produced them. Thresholds move, and recomputing
 * those readings at read time would print today's answer under yesterday's row: the panel would
 * say "why this was skipped" using a threshold that had not existed then.
 *
 * **One column, two shapes, discriminated by `decision` — never by which keys are present.**
 * A `skipped` row is one signal that was refused; a `queued` row is one run that may carry several
 * signals. Reading the wrong shape silently yields an empty object, and the reader sees a row with
 * no reason at all, so each shape is validated as an exact key set ("no more, no fewer") and the
 * parser is told the decision rather than guessing it.
 *
 * **Two keys are appendable, and absent means "written before they existed".** A batch records each
 * leg's own dedupe key (`dedupeKey`), and a batch that was refused records them once for the whole
 * row (`dedupeKeys`), because a chip looks its state up by its own leg's key. Rows live 15 days, so
 * the parser must read rows written before that: absence is "this row did not record its members",
 * never "this row had none". Treating the append as required would turn every older row into
 * unparseable evidence — the quiet loss of "why was this not analysed" this column exists to stop.
 *
 * A `recorded` row is usage, not a signal: it stores no evidence, and `signalEvidenceJson` refuses
 * to write one.
 */

export const moduleSignalEvidencePolicy = Object.freeze({
  version: 'marketModuleSignalEvidencePolicy.v1',
  /** Exactly these four: the readings behind one refused signal. */
  skippedKeys: Object.freeze(['severity', 'observedAt', 'window', 'values'] as const),
  /** Exactly these two: one queued run and the signals it carries. */
  queuedKeys: Object.freeze(['signalCount', 'signals'] as const),
  /** Exactly these seven: the skipped four plus what identifies the signal within a batch. */
  entryKeys: Object.freeze(['severity', 'observedAt', 'window', 'values', 'moduleId', 'ruleId', 'asset'] as const),
  /**
   * 追加键：一行要说清「这一拍是哪几条腿」时才有，老行没有。
   *
   * 缺席的意思是「这行没记录成员」，**不是**「这一行没有腿」——两者合并成一种值，15 天保留期里
   * 的老行就会被读成「谁的腿都不是」，牌子上是一片「还没触发」。
   */
  optionalEntryKey: 'dedupeKey' as const,
  /**
   * 追加键：这一条信号在讲什么（新闻是那条新闻的标题）与一句概括。
   *
   * 为什么必须放在信号里带下来（Chief 2026-12-11）：殿上的工作记录只拿得到账本与信号，
   * 写日志那一刻已经没有存储读口，事后猜不出是哪条新闻。老行没有这两个键——缺席的意思是
   * 「写的时候还没带」，不是「这条没内容」；写点遇到缺席就不写 `titleParams`，标题回落老键。
   */
  optionalEntrySubjectKeys: Object.freeze(['subjectLabel', 'subjectSummary'] as const),
  optionalSkippedKey: 'dedupeKeys' as const,
  /** 一批最多记这么多成员键：与读数的条数上限同一个量级，防的是一行被写成一本账。 */
  /**
   * 一批最多记几个成员键。2026-12-09 起跟随测量开关：`measure` 时无上限
   * （用户要求放开单批上限），`enforce` 时回到 24。**形状校验与切批读同一份**，
   * 两处各写一个数会让「校验通过但切批仍按 24 切」这种半放开状态出现。
   */
  get maximumMemberKeys(): number { return newsBudgetLimits().memberKeys },
  decisions: Object.freeze({ skipped: 'skipped', queued: 'queued', recorded: 'recorded' } as const),
  /**
   * Batch order, most severe first. The same order the prompt truncates in, so the entry the panel
   * calls "the main one" is the one the analysis was allowed to read.
   */
  severityOrder: Object.freeze({ high: 0, medium: 1, low: 2 } as const)
})

/** The four readings every evidence shape carries, whatever the decision. */
type SignalReadingEvidence = Readonly<{
  severity: SignalSeverity
  observedAt: string
  window: SignalWindow
  values: Readonly<Record<string, number>>
}>

export type SkippedSignalEvidence = Readonly<SignalReadingEvidence & {
  /**
   * 被拒的那一次运行代表哪几条信号（各腿自己的去重键）。
   *
   * 只在「整批被拒」时才有：一次额度拒绝落在一条腿上，另外几条腿的牌子否则会显示「还没触发」，
   * 而事实是它们一起被同一次拒绝挡住了。单条信号的拒绝没有这一项。
   */
  dedupeKeys?: readonly string[]
}>

export type QueuedSignalEvidenceEntry = Readonly<SignalReadingEvidence & {
  moduleId: ModuleSignal['moduleId']
  ruleId: string
  asset: ModuleSignal['asset']
  /** 这条腿自己的去重键：牌子按它找到承载这次运行的那一行。老行没有它。 */
  dedupeKey?: string
}>

export type QueuedSignalEvidence = Readonly<{
  signalCount: number
  signals: readonly QueuedSignalEvidenceEntry[]
}>

export type SignalEvidence = SkippedSignalEvidence | QueuedSignalEvidence

/**
 * One signal plus the window its rule declares.
 *
 * `ModuleSignal` deliberately does not carry the window: the window is the rule's amount in its own
 * cadence's unit, and only the rule knows how many buckets or trading days it read. Passing it in
 * here keeps that one number with the rule that computed it.
 */
export type SignalWithWindow = Readonly<{ signal: ModuleSignal; window: SignalWindow }>

/** The evidence for one refused signal: exactly the four reading keys. */
export function skippedSignalEvidence(input: SignalWithWindow): SkippedSignalEvidence {
  return Object.freeze(reading(input))
}

/**
 * The evidence for one queued run: every signal the run carried, most severe first.
 *
 * `signalCount` is the array's length by construction. The display reads it instead of counting
 * ledger rows, so the two can never disagree about how many signals one run held.
 */
export function queuedSignalEvidence(inputs: readonly SignalWithWindow[]): QueuedSignalEvidence {
  const entries = [...inputs]
    .map(input => Object.freeze({
      ...reading(input),
      moduleId: input.signal.moduleId,
      ruleId: input.signal.ruleId,
      asset: input.signal.asset,
      // 写的时候现成就有，不从读侧重算：重算把 identity 的推导搬到第二个调用点，桶一旦和生产者
      // 不完全一致就静默错配（架构师 2026-11-28 的次选写法，明确不用）。
      dedupeKey: input.signal.dedupeKey,
      ...(input.signal.subjectLabel === undefined ? {} : { subjectLabel: input.signal.subjectLabel }),
      ...(input.signal.subjectSummary === undefined ? {} : { subjectSummary: input.signal.subjectSummary })
    }))
    .sort((left, right) =>
      moduleSignalEvidencePolicy.severityOrder[left.severity] - moduleSignalEvidencePolicy.severityOrder[right.severity] ||
      left.observedAt.localeCompare(right.observedAt))
  return Object.freeze({ signalCount: entries.length, signals: Object.freeze(entries) })
}

/**
 * The reading a refused run keeps, taken from the batch it carried.
 *
 * A run that was queued and then refused (out of budget, or could not be enqueued) must not keep the
 * batch shape under a `skipped` decision: the reader parses by the decision and would find nothing —
 * exactly when the reason matters most. The batch already holds every candidate, so it keeps the most
 * severe one, which is the same entry the prompt would have read first. A row with no batch has no
 * reading to restate, and this function is never asked to invent one.
 */
export function mostSevereSkippedEvidence(queued: QueuedSignalEvidence): SkippedSignalEvidence {
  const [first] = [...queued.signals].sort((left, right) =>
    moduleSignalEvidencePolicy.severityOrder[left.severity] - moduleSignalEvidencePolicy.severityOrder[right.severity] ||
    left.observedAt.localeCompare(right.observedAt))
  if (!first) throw new SignalLedgerError(signalLedgerErrorCodes.shapeMismatch)
  // 被拒的是**一次运行**：它代表的那几条腿一个都不能丢，否则只有主信号那条腿有状态。
  const dedupeKeys = [...new Set(queued.signals.flatMap(entry => typeof entry.dedupeKey === 'string' && entry.dedupeKey.length > 0 ? [entry.dedupeKey] : []))]
  return Object.freeze({
    severity: first.severity, observedAt: first.observedAt, window: first.window, values: first.values,
    // 老行（成员键是后来才记的）没有可带的键，就不写这一项——缺席是「没记录」，不是「没有腿」。
    ...(dedupeKeys.length > 0 ? { dedupeKeys: Object.freeze(dedupeKeys) } : {})
  })
}

/**
 * 这一行账本代表哪些信号（各腿自己的去重键），用于让牌子按自己那条腿找到这一行。
 *
 * 老行返回空数组：调用方据此只按主键读，行为与加这项之前一致，不回填、不猜。
 */
export function signalEvidenceMemberKeys(evidence: SignalEvidence | null | undefined): readonly string[] {
  if (evidence === null || evidence === undefined) return []
  if ('signalCount' in evidence) {
    return [...new Set(evidence.signals.flatMap(entry => typeof entry.dedupeKey === 'string' && entry.dedupeKey.length > 0 ? [entry.dedupeKey] : []))]
  }
  return [...new Set(evidence.dedupeKeys ?? [])]
}

/**
 * The JSON to store for one decision, or `null` when that decision carries no evidence.
 *
 * Fails loudly on a mismatch instead of writing a shape the reader would refuse: a silently dropped
 * shape turns into a ledger row whose "why" reads blank, which is the defect this column exists to
 * prevent.
 */
export function signalEvidenceJson(decision: string, evidence: SignalEvidence | null | undefined): string | null {
  // Most deliveries carry no readings at all — the calendar line, the session slots, a restart
  // compensation — so "no evidence" is always allowed. Only a present reading is held to its shape.
  if (evidence === null || evidence === undefined) return null
  const { decisions } = moduleSignalEvidencePolicy
  if (decision === decisions.skipped) {
    if (!isSkippedShape(evidence)) throw new SignalLedgerError(signalLedgerErrorCodes.shapeMismatch)
    return JSON.stringify(evidence)
  }
  if (decision === decisions.queued) {
    if (!isQueuedShape(evidence)) throw new SignalLedgerError(signalLedgerErrorCodes.shapeMismatch)
    return JSON.stringify(evidence)
  }
  // `recorded` is usage, not a signal, and any older decision predates the column: neither may
  // carry a reading, because a reader would then translate it as "this analysed something".
  throw new SignalLedgerError(signalLedgerErrorCodes.shapeMismatch)
}

/**
 * The stored evidence for one decision, or `null`.
 *
 * The decision is an argument, not something inferred from the JSON: a row with the queued shape
 * read as skipped would otherwise still produce a plausible object with no signals in it. An
 * unreadable row answers `null` rather than throwing — a retention window or a hand-edited database
 * must not take the timeline down.
 */
export function parseSignalEvidence(decision: string, raw: string | null | undefined): SignalEvidence | null {
  if (raw === null || raw === undefined || raw.length === 0) return null
  let value: unknown
  try { value = JSON.parse(raw) } catch { return null }
  const { decisions } = moduleSignalEvidencePolicy
  if (decision === decisions.skipped) return isSkippedShape(value) ? value : null
  if (decision === decisions.queued) return isQueuedShape(value) ? value : null
  return null
}

/** True when the value is a two-number coverage window, both shapes it can take. */
export function isSignalWindow(value: unknown): value is SignalWindow {
  if (!isPlainRecord(value)) return false
  if (value.unit === 'buckets') {
    return hasExactKeys(value, ['unit', 'amount', 'bucketMs', 'upperBoundMs']) &&
      Number.isSafeInteger(value.amount) && (value.amount as number) > 0 &&
      Number.isSafeInteger(value.bucketMs) && (value.bucketMs as number) > 0 && (value.bucketMs as number) <= moduleSignalPolicy.maximumBucketMs &&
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

function reading(input: SignalWithWindow): SkippedSignalEvidence {
  const { signal } = input
  return {
    severity: signal.severity,
    observedAt: signal.observedAt,
    window: input.window,
    values: { ...signal.values }
  }
}

function isSkippedShape(value: unknown): value is SkippedSignalEvidence {
  if (!isPlainRecord(value) || !isReading(value)) return false
  const hasMembers = hasOptionalKey(value, moduleSignalEvidencePolicy.optionalSkippedKey)
  if (!hasExactKeysWithOptional(value, moduleSignalEvidencePolicy.skippedKeys, moduleSignalEvidencePolicy.optionalSkippedKey)) return false
  return !hasMembers || isMemberKeyList(value[moduleSignalEvidencePolicy.optionalSkippedKey])
}

function isQueuedShape(value: unknown): value is QueuedSignalEvidence {
  if (!isPlainRecord(value) || !hasExactKeys(value, moduleSignalEvidencePolicy.queuedKeys)) return false
  if (!Number.isSafeInteger(value.signalCount) || (value.signalCount as number) < 1) return false
  if (!Array.isArray(value.signals) || value.signals.length !== value.signalCount) return false
  if (value.signals.length > moduleSignalEvidencePolicy.maximumMemberKeys) return false
  return value.signals.every(entry => isPlainRecord(entry) && isEntryShape(entry))
}

/** One entry of a batch: the seven identifying keys, plus its own key when the writer recorded it. */
function isEntryShape(entry: Readonly<Record<string, unknown>>): boolean {
  const hasKey = hasOptionalKey(entry, moduleSignalEvidencePolicy.optionalEntryKey)
  if (!hasExactKeysWithOptional(entry, moduleSignalEvidencePolicy.entryKeys, moduleSignalEvidencePolicy.optionalEntryKey)) return false
  return isReading(entry) &&
    moduleSignalPolicy.modules.includes(entry.moduleId as never) &&
    typeof entry.ruleId === 'string' && entry.ruleId.length <= moduleSignalPolicy.maximumRuleIdLength && moduleSignalPolicy.ruleIdPattern.test(entry.ruleId) &&
    (entry.asset === null || entry.asset === 'btc' || entry.asset === 'eth') &&
    (!hasKey || isDedupeKey(entry[moduleSignalEvidencePolicy.optionalEntryKey]))
}

function hasOptionalKey(value: Readonly<Record<string, unknown>>, key: string): boolean {
  return Object.hasOwn(value, key)
}

/** 必填键一个不能少、不能多；追加键要么没有，要么正好加这一个。 */
function hasExactKeysWithOptional(value: Readonly<Record<string, unknown>>, required: readonly string[], optional: string): boolean {
  const allowed = new Set<string>([...required, optional, ...moduleSignalEvidencePolicy.optionalEntrySubjectKeys])
  const actual = Object.keys(value)
  if (actual.some(key => !allowed.has(key))) return false
  if (actual.length < required.length + (Object.hasOwn(value, optional) ? 1 : 0)) return false
  return required.every(key => Object.hasOwn(value, key))
}

function isDedupeKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= moduleSignalPolicy.maximumDedupeKeyLength
}

function isMemberKeyList(value: unknown): value is readonly string[] {
  return Array.isArray(value) &&
    value.length > 0 && value.length <= moduleSignalEvidencePolicy.maximumMemberKeys &&
    value.every(isDedupeKey) &&
    new Set(value).size === value.length
}

function isReading(value: Readonly<Record<string, unknown>>): boolean {
  return moduleSignalPolicy.severities.includes(value.severity as SignalSeverity) &&
    isCanonicalSignalTime(value.observedAt) &&
    isSignalWindow(value.window) &&
    isValues(value.values)
}

function isValues(value: unknown): value is Readonly<Record<string, number>> {
  if (!isPlainRecord(value)) return false
  const entries = Object.entries(value)
  return entries.length > 0 && entries.length <= moduleSignalPolicy.maximumValueEntries &&
    entries.every(([, reading]) => typeof reading === 'number' && Number.isFinite(reading))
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
