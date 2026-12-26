/**
 * 酉鸡 08:00 单次结构化输出（`strategyCall`）的形状契约与纯校验（技术契约 §1.1 / §1.3）。
 *
 * 只做形状与引用：枚举闭集、必填键、配置标的集合、条件条数/窗口、`levelRef`/读数键可选集、
 * `readingRefs` 能在本次快照里解析、与上一次判断的固定状态一致。
 * 不读句子、不做词表/句式/内容门禁；内容问题由运行层按「先问一次、仍不对照发带注」处理。
 */

export const strategyCallDirections = Object.freeze(['bullish', 'bearish', 'range', 'no-call'] as const)
export type StrategyCallDirection = typeof strategyCallDirections[number]

export const strategyCallAllocations = Object.freeze(['less', 'normal', 'more'] as const)
export type StrategyCallAllocation = typeof strategyCallAllocations[number]

export const strategyCallHorizons = Object.freeze(['24h', '7d', '30d'] as const)
export type StrategyCallHorizon = typeof strategyCallHorizons[number]

export const priceConfirmations = Object.freeze(['quote', '1h-close', 'utc-day-close'] as const)
export type PriceConfirmation = typeof priceConfirmations[number]

export const priceLevelRefs = Object.freeze([
  'start-price', '24h-high', '24h-low', '7d-high', '7d-low', 'prior-high', 'prior-low'
] as const)
export type PriceLevelRef = typeof priceLevelRefs[number]

/** `prior-high` / `prior-low` 只在 market-watch 前高前低算法落地后开放。 */
export const initiallyOpenPriceLevelRefs: readonly PriceLevelRef[] = Object.freeze([
  'start-price', '24h-high', '24h-low', '7d-high', '7d-low'
])

export type StrategyCallInstrument = 'btc' | 'eth'

export type StrategyCallReadingRef = Readonly<{ capability: string; metric: string; subject: string }>

export type StrategyCallInvalidationCondition =
  | Readonly<{
    kind: 'price'
    instrument: StrategyCallInstrument
    confirmation: PriceConfirmation
    comparator: 'above' | 'below'
    levelRef: PriceLevelRef
    windowEnd: string
  }>
  | Readonly<{
    kind: 'reading-level'
    reading: StrategyCallReadingRef
    comparator: 'above' | 'below'
    level: number
    windowEnd: string
  }>
  | Readonly<{
    kind: 'reading-change'
    reading: StrategyCallReadingRef
    comparator: 'above' | 'below'
    delta: number
    windowEnd: string
  }>

export type StrategyCallTransmissionLink = Readonly<{ text: string; readingRefs: readonly string[] }>

export type StrategyCallTransmission = Readonly<{
  links: readonly StrategyCallTransmissionLink[]
  dominantDriver: StrategyCallTransmissionLink
}>

export const changeSinceLastVerdicts = Object.freeze(['maintain', 'changed'] as const)
export type ChangeSinceLastVerdict = typeof changeSinceLastVerdicts[number]

export const changeSinceLastChangedFields = Object.freeze(['direction', 'allocation', 'keyLevels', 'evidence'] as const)
export type ChangeSinceLastChangedField = typeof changeSinceLastChangedFields[number]

export type StrategyCallChangeSinceLast = Readonly<{
  verdict: ChangeSinceLastVerdict
  changed: readonly ChangeSinceLastChangedField[]
  why: string
  readingRefs: readonly string[]
}>

export type StrategyCallFlipCondition = Readonly<{
  text: string
  toDirection: 'bullish' | 'bearish' | 'range'
  readingRefs: readonly string[]
}>

export type StrategyCallWatchpoint = Readonly<{ horizon: StrategyCallHorizon; text: string }>

export type StrategyCallCall = Readonly<{
  instrument: StrategyCallInstrument
  direction24h: StrategyCallDirection
  allocation24h: StrategyCallAllocation | null
  noCallReason24h?: string
  direction7d: StrategyCallDirection
  noCallReason7d?: string
  direction30d: StrategyCallDirection
  noCallReason30d?: string
  impactOnInstrument: string
  why: Readonly<{ text: string; readingRefs: readonly string[] }>
  counterEvidence: Readonly<{ text: string; readingRefs: readonly string[] }>
  weighBack: string
  flipConditions: readonly StrategyCallFlipCondition[]
  changeSinceLast?: StrategyCallChangeSinceLast
  invalidation24h: readonly StrategyCallInvalidationCondition[]
  watchpoints: readonly StrategyCallWatchpoint[]
}>

export type StrategyCallDraft = Readonly<{
  schemaVersion: 1
  transmission: StrategyCallTransmission
  calls: readonly StrategyCallCall[]
}>

export type PreviousCallState =
  | Readonly<{ state: 'none' }>
  | Readonly<{ state: 'unreadable' }>
  | Readonly<{ state: 'available'; direction24h: StrategyCallDirection }>

export type StrategyCallValidationContext = Readonly<{
  /** 本次配置标的（小写 id，如 btc / eth）。 */
  instruments: readonly string[]
  /** 发布时刻（UTC ISO）。 */
  publishedAt: string
  /** 24 小时到期时刻（UTC ISO）。 */
  expiresAt24h: string
  /** 模型看到的 fact 句柄 → 快照内部 factId（也接受直接写内部 id）。 */
  factIdByHandle: ReadonlyMap<string, string>
  /** 本次可选读数键（`capability:metric:subject`）。 */
  allowedReadings: readonly string[]
  /** 每只标的上一条已发布 24h 判断的状态；缺省不校验 changeSinceLast 的有无与一致性。 */
  previousCalls?: Readonly<Record<string, PreviousCallState>>
  /** 前高前低算法落地后打开；默认不开放。 */
  allowPriorLevels?: boolean
}>

export type StrategyCallParseResult =
  | Readonly<{ ok: true; value: StrategyCallDraft }>
  | Readonly<{ ok: false; defect: string }>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const exactKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const actual = Object.keys(value)
  return actual.length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key))
}

const hasEveryKey = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  keys.every(key => Object.prototype.hasOwnProperty.call(value, key))

const nonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const finiteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const canonicalInstant = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value
}

function resolveFactId(ref: string, context: StrategyCallValidationContext): string | undefined {
  if ([...context.factIdByHandle.values()].includes(ref)) return ref
  return context.factIdByHandle.get(ref.trim().toLowerCase())
}

function readingRefList(refs: unknown): refs is readonly string[] {
  return Array.isArray(refs) && refs.every(ref => typeof ref === 'string' && ref.trim().length > 0)
}

/** 顶层只有 `strategyCall` 一个键，且它必须是对象。 */
export function strategyCallDefectOf(output: unknown): string | undefined {
  if (!isRecord(output) || !exactKeys(output, ['strategyCall']) || !isRecord(output.strategyCall)) return 'shape:strategyCall'
  return undefined
}

function parseReadingRef(value: unknown): StrategyCallReadingRef | undefined {
  if (!isRecord(value) || !exactKeys(value, ['capability', 'metric', 'subject'])) return undefined
  if (!nonEmptyString(value.capability) || !nonEmptyString(value.metric) || !nonEmptyString(value.subject)) return undefined
  return Object.freeze({ capability: value.capability, metric: value.metric, subject: value.subject })
}

function readingKeyOf(reading: StrategyCallReadingRef): string {
  return `${reading.capability}:${reading.metric}:${reading.subject}`
}

/** 发布后第一根可确认收线（UTC 整点 / UTC 00:00）。 */
function firstConfirmableClose(publishedAtMs: number, confirmation: PriceConfirmation): number | undefined {
  if (confirmation === 'quote') return publishedAtMs
  const hourMs = 3_600_000
  if (confirmation === '1h-close') return Math.floor(publishedAtMs / hourMs) * hourMs + hourMs
  const dayMs = 24 * hourMs
  return Math.floor(publishedAtMs / dayMs) * dayMs + dayMs
}

function parseCondition(
  value: unknown,
  callInstrument: string,
  context: StrategyCallValidationContext,
  publishedAtMs: number,
  expiresAtMs: number
): StrategyCallInvalidationCondition | undefined {
  if (!isRecord(value)) return undefined
  const kind = value.kind
  const windowEnd = value.windowEnd
  if (!canonicalInstant(windowEnd)) return undefined
  const windowMs = Date.parse(windowEnd)
  if (windowMs <= publishedAtMs || windowMs > expiresAtMs) return undefined

  if (kind === 'price') {
    if (!exactKeys(value, ['kind', 'instrument', 'confirmation', 'comparator', 'levelRef', 'windowEnd'])) return undefined
    if (!nonEmptyString(value.instrument) || value.instrument !== callInstrument || !context.instruments.includes(value.instrument)) return undefined
    if (typeof value.confirmation !== 'string' || !(priceConfirmations as readonly string[]).includes(value.confirmation)) return undefined
    if (value.comparator !== 'above' && value.comparator !== 'below') return undefined
    const allowedLevels: readonly string[] = context.allowPriorLevels === true ? priceLevelRefs : initiallyOpenPriceLevelRefs
    if (typeof value.levelRef !== 'string' || !allowedLevels.includes(value.levelRef)) return undefined
    const firstClose = firstConfirmableClose(publishedAtMs, value.confirmation as PriceConfirmation)
    if (firstClose === undefined || windowMs < firstClose) return undefined
    return Object.freeze({
      kind: 'price' as const,
      instrument: value.instrument as StrategyCallInstrument,
      confirmation: value.confirmation as PriceConfirmation,
      comparator: value.comparator,
      levelRef: value.levelRef as PriceLevelRef,
      windowEnd
    })
  }
  if (kind === 'reading-level' || kind === 'reading-change') {
    const thresholdKey = kind === 'reading-level' ? 'level' : 'delta'
    if (!exactKeys(value, ['kind', 'reading', 'comparator', thresholdKey, 'windowEnd'])) return undefined
    const reading = parseReadingRef(value.reading)
    if (reading === undefined) return undefined
    if (!context.allowedReadings.includes(readingKeyOf(reading))) return undefined
    if (value.comparator !== 'above' && value.comparator !== 'below') return undefined
    const threshold = value[thresholdKey]
    if (!finiteNumber(threshold)) return undefined
    if (kind === 'reading-level') {
      return Object.freeze({
        kind: 'reading-level' as const, reading, comparator: value.comparator, level: threshold, windowEnd
      })
    }
    return Object.freeze({
      kind: 'reading-change' as const, reading, comparator: value.comparator, delta: threshold, windowEnd
    })
  }
  return undefined
}

const CALL_KEYS = [
  'instrument', 'direction24h', 'allocation24h', 'direction7d', 'direction30d',
  'impactOnInstrument', 'why', 'counterEvidence', 'weighBack', 'flipConditions',
  'changeSinceLast', 'invalidation24h', 'watchpoints',
  'noCallReason24h', 'noCallReason7d', 'noCallReason30d'
] as const

const CALL_REQUIRED_KEYS = [
  'instrument', 'direction24h', 'allocation24h', 'direction7d', 'direction30d',
  'impactOnInstrument', 'why', 'counterEvidence', 'weighBack', 'flipConditions',
  'invalidation24h', 'watchpoints'
] as const

function parseCall(value: unknown, context: StrategyCallValidationContext, publishedAtMs: number, expiresAtMs: number): StrategyCallCall | undefined {
  if (!isRecord(value)) return undefined
  if (!Object.keys(value).every(key => (CALL_KEYS as readonly string[]).includes(key))) return undefined
  if (!hasEveryKey(value, CALL_REQUIRED_KEYS)) return undefined
  const instrument = value.instrument
  if (!nonEmptyString(instrument) || !context.instruments.includes(instrument)) return undefined

  const direction24h = value.direction24h
  const direction7d = value.direction7d
  const direction30d = value.direction30d
  if (typeof direction24h !== 'string' || !(strategyCallDirections as readonly string[]).includes(direction24h)) return undefined
  if (typeof direction7d !== 'string' || !(strategyCallDirections as readonly string[]).includes(direction7d)) return undefined
  if (typeof direction30d !== 'string' || !(strategyCallDirections as readonly string[]).includes(direction30d)) return undefined

  const allocation = value.allocation24h
  if (direction24h === 'no-call') {
    if (allocation !== null) return undefined
    if (!nonEmptyString(value.noCallReason24h)) return undefined
  } else {
    if (typeof allocation !== 'string' || !(strategyCallAllocations as readonly string[]).includes(allocation)) return undefined
  }
  if (direction7d === 'no-call' && !nonEmptyString(value.noCallReason7d)) return undefined
  if (direction30d === 'no-call' && !nonEmptyString(value.noCallReason30d)) return undefined

  if (!nonEmptyString(value.impactOnInstrument) || !nonEmptyString(value.weighBack)) return undefined

  if (!isRecord(value.why) || !exactKeys(value.why, ['text', 'readingRefs'])) return undefined
  if (!nonEmptyString(value.why.text) || !readingRefList(value.why.readingRefs)) return undefined
  if (direction24h !== 'no-call' && value.why.readingRefs.length === 0) return undefined

  if (!isRecord(value.counterEvidence) || !exactKeys(value.counterEvidence, ['text', 'readingRefs'])) return undefined
  if (!nonEmptyString(value.counterEvidence.text)) return undefined
  if (!readingRefList(value.counterEvidence.readingRefs)) return undefined

  if (!Array.isArray(value.invalidation24h)) return undefined
  if (direction24h === 'no-call') {
    if (value.invalidation24h.length !== 0) return undefined
  } else if (value.invalidation24h.length < 1 || value.invalidation24h.length > 3) return undefined
  const conditions: StrategyCallInvalidationCondition[] = []
  for (const raw of value.invalidation24h) {
    const condition = parseCondition(raw, instrument, context, publishedAtMs, expiresAtMs)
    if (condition === undefined) return undefined
    conditions.push(condition)
  }

  if (!Array.isArray(value.watchpoints) || value.watchpoints.length !== strategyCallHorizons.length) return undefined
  const seenHorizons = new Set<string>()
  const watchpoints: StrategyCallWatchpoint[] = []
  for (const raw of value.watchpoints) {
    if (!isRecord(raw) || !exactKeys(raw, ['horizon', 'text'])) return undefined
    if (typeof raw.horizon !== 'string' || !(strategyCallHorizons as readonly string[]).includes(raw.horizon)) return undefined
    if (!nonEmptyString(raw.text)) return undefined
    if (seenHorizons.has(raw.horizon)) return undefined
    seenHorizons.add(raw.horizon)
    watchpoints.push(Object.freeze({ horizon: raw.horizon as StrategyCallHorizon, text: raw.text }))
  }
  if (!strategyCallHorizons.every(horizon => seenHorizons.has(horizon))) return undefined

  if (!Array.isArray(value.flipConditions)) return undefined
  if (direction24h === 'no-call') {
    if (value.flipConditions.length > 2) return undefined
  } else if (value.flipConditions.length < 1 || value.flipConditions.length > 2) return undefined
  const flipConditions: StrategyCallFlipCondition[] = []
  for (const raw of value.flipConditions) {
    if (!isRecord(raw) || !exactKeys(raw, ['text', 'toDirection', 'readingRefs'])) return undefined
    if (!nonEmptyString(raw.text)) return undefined
    if (raw.toDirection !== 'bullish' && raw.toDirection !== 'bearish' && raw.toDirection !== 'range') return undefined
    if (direction24h !== 'no-call' && raw.toDirection === direction24h) return undefined
    if (!readingRefList(raw.readingRefs) || raw.readingRefs.length === 0) return undefined
    flipConditions.push(Object.freeze({
      text: raw.text, toDirection: raw.toDirection, readingRefs: raw.readingRefs as readonly string[]
    }))
  }

  const previous = context.previousCalls?.[instrument]
  const rawChange = value.changeSinceLast
  if (previous !== undefined && previous.state !== 'available') {
    if (rawChange !== undefined) return undefined
  } else if (previous !== undefined) {
    if (rawChange === undefined) return undefined
  }
  let changeSinceLast: StrategyCallChangeSinceLast | undefined
  if (rawChange !== undefined) {
    if (!isRecord(rawChange) || !exactKeys(rawChange, ['verdict', 'changed', 'why', 'readingRefs'])) return undefined
    if (typeof rawChange.verdict !== 'string' || !(changeSinceLastVerdicts as readonly string[]).includes(rawChange.verdict)) return undefined
    if (!Array.isArray(rawChange.changed)) return undefined
    if (!rawChange.changed.every(entry => typeof entry === 'string' && (changeSinceLastChangedFields as readonly string[]).includes(entry))) return undefined
    if (!nonEmptyString(rawChange.why)) return undefined
    if (!readingRefList(rawChange.readingRefs) || rawChange.readingRefs.length === 0) return undefined
    if (previous !== undefined && previous.state === 'available' && direction24h !== 'no-call' && previous.direction24h !== 'no-call') {
      const expected = previous.direction24h === direction24h ? 'maintain' : 'changed'
      if (rawChange.verdict !== expected) return undefined
    }
    changeSinceLast = Object.freeze({
      verdict: rawChange.verdict as ChangeSinceLastVerdict,
      changed: rawChange.changed as readonly ChangeSinceLastChangedField[],
      why: rawChange.why,
      readingRefs: rawChange.readingRefs as readonly string[]
    })
  }

  return Object.freeze({
    instrument: instrument as StrategyCallInstrument,
    direction24h: direction24h as StrategyCallDirection,
    allocation24h: allocation as StrategyCallAllocation | null,
    ...(value.noCallReason24h === undefined ? {} : { noCallReason24h: value.noCallReason24h as string }),
    direction7d: direction7d as StrategyCallDirection,
    ...(value.noCallReason7d === undefined ? {} : { noCallReason7d: value.noCallReason7d as string }),
    direction30d: direction30d as StrategyCallDirection,
    ...(value.noCallReason30d === undefined ? {} : { noCallReason30d: value.noCallReason30d as string }),
    impactOnInstrument: value.impactOnInstrument,
    why: Object.freeze({
      text: value.why.text,
      readingRefs: value.why.readingRefs as readonly string[]
    }),
    counterEvidence: Object.freeze({
      text: value.counterEvidence.text,
      readingRefs: value.counterEvidence.readingRefs as readonly string[]
    }),
    weighBack: value.weighBack,
    flipConditions,
    ...(changeSinceLast === undefined ? {} : { changeSinceLast }),
    invalidation24h: conditions,
    watchpoints
  })
}

/** 解析并校验整份 `{ strategyCall }` 输出；失败只回具名形状缺陷，不读内容。 */
export function parseStrategyCallOutput(output: unknown, context: StrategyCallValidationContext): StrategyCallParseResult {
  const topDefect = strategyCallDefectOf(output)
  if (topDefect !== undefined) return { ok: false, defect: topDefect }
  const raw = (output as { strategyCall: Record<string, unknown> }).strategyCall
  if (!exactKeys(raw, ['schemaVersion', 'transmission', 'calls'])) return { ok: false, defect: 'shape:strategyCall' }
  if (raw.schemaVersion !== 1) return { ok: false, defect: 'shape:strategyCall.schemaVersion' }

  const publishedAtMs = Date.parse(context.publishedAt)
  const expiresAtMs = Date.parse(context.expiresAt24h)
  if (!Number.isFinite(publishedAtMs) || !Number.isFinite(expiresAtMs) || expiresAtMs <= publishedAtMs) {
    return { ok: false, defect: 'shape:strategyCall.context' }
  }

  const rawTransmission = raw.transmission
  if (!isRecord(rawTransmission) || !exactKeys(rawTransmission, ['links', 'dominantDriver'])) {
    return { ok: false, defect: 'shape:strategyCall.transmission' }
  }
  if (!Array.isArray(rawTransmission.links) || rawTransmission.links.length < 2 || rawTransmission.links.length > 6) {
    return { ok: false, defect: 'shape:strategyCall.transmission' }
  }
  const links: StrategyCallTransmissionLink[] = []
  for (const rawLink of rawTransmission.links) {
    if (!isRecord(rawLink) || !exactKeys(rawLink, ['text', 'readingRefs'])) return { ok: false, defect: 'shape:strategyCall.transmission' }
    if (!nonEmptyString(rawLink.text)) return { ok: false, defect: 'shape:strategyCall.transmission' }
    if (!readingRefList(rawLink.readingRefs) || rawLink.readingRefs.length === 0) {
      return { ok: false, defect: 'shape:strategyCall.transmission' }
    }
    links.push(Object.freeze({ text: rawLink.text, readingRefs: rawLink.readingRefs as readonly string[] }))
  }
  const rawDriver = rawTransmission.dominantDriver
  if (!isRecord(rawDriver) || !exactKeys(rawDriver, ['text', 'readingRefs'])) return { ok: false, defect: 'shape:strategyCall.transmission' }
  if (!nonEmptyString(rawDriver.text) || !readingRefList(rawDriver.readingRefs) || rawDriver.readingRefs.length === 0) {
    return { ok: false, defect: 'shape:strategyCall.transmission' }
  }

  if (!Array.isArray(raw.calls) || raw.calls.length !== context.instruments.length) {
    return { ok: false, defect: 'shape:strategyCall.calls' }
  }
  const calls: StrategyCallCall[] = []
  const seen = new Set<string>()
  for (const rawCall of raw.calls) {
    const call = parseCall(rawCall, context, publishedAtMs, expiresAtMs)
    if (call === undefined) return { ok: false, defect: 'shape:strategyCall.calls' }
    if (seen.has(call.instrument)) return { ok: false, defect: 'shape:strategyCall.calls' }
    seen.add(call.instrument)
    calls.push(call)
  }
  if (!context.instruments.every(instrument => seen.has(instrument))) {
    return { ok: false, defect: 'shape:strategyCall.calls' }
  }

  return {
    ok: true,
    value: Object.freeze({
      schemaVersion: 1 as const,
      transmission: Object.freeze({
        links,
        dominantDriver: Object.freeze({ text: rawDriver.text, readingRefs: rawDriver.readingRefs as readonly string[] })
      }),
      calls
    })
  }
}

/** 事实核对（不判形状失败）：收集所有无法解析到本次快照的 fact 句柄。 */
export function strategyCallUnknownReadingRefs(draft: StrategyCallDraft, context: StrategyCallValidationContext): readonly string[] {
  const refs = new Set<string>()
  const collect = (values: readonly string[]): void => {
    for (const ref of values) if (resolveFactId(ref, context) === undefined) refs.add(ref)
  }
  for (const link of draft.transmission.links) collect(link.readingRefs)
  collect(draft.transmission.dominantDriver.readingRefs)
  for (const call of draft.calls) {
    collect(call.why.readingRefs)
    collect(call.counterEvidence.readingRefs)
    for (const flip of call.flipConditions) collect(flip.readingRefs)
    if (call.changeSinceLast !== undefined) collect(call.changeSinceLast.readingRefs)
  }
  return [...refs]
}

/** 把模型写的 fact 句柄换回快照内部 factId（存储/审计用同一份真实 id）。 */
export function resolveStrategyCallReferences(draft: StrategyCallDraft, context: StrategyCallValidationContext): StrategyCallDraft {
  const resolveFact = (ref: string): string => resolveFactId(ref, context) ?? ref
  return Object.freeze({
    ...draft,
    transmission: Object.freeze({
      links: draft.transmission.links.map(link => Object.freeze({
        text: link.text, readingRefs: link.readingRefs.map(resolveFact)
      })),
      dominantDriver: Object.freeze({
        text: draft.transmission.dominantDriver.text,
        readingRefs: draft.transmission.dominantDriver.readingRefs.map(resolveFact)
      })
    }),
    calls: draft.calls.map(call => Object.freeze({
      ...call,
      why: Object.freeze({ text: call.why.text, readingRefs: call.why.readingRefs.map(resolveFact) }),
      counterEvidence: Object.freeze({
        text: call.counterEvidence.text, readingRefs: call.counterEvidence.readingRefs.map(resolveFact)
      }),
      flipConditions: call.flipConditions.map(entry => Object.freeze({
        ...entry, readingRefs: entry.readingRefs.map(resolveFact)
      })),
      ...(call.changeSinceLast === undefined ? {} : {
        changeSinceLast: Object.freeze({
          ...call.changeSinceLast, readingRefs: call.changeSinceLast.readingRefs.map(resolveFact)
        })
      })
    }))
  })
}
