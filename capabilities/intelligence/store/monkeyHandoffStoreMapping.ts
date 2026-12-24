/**
 * 申猴 → 辰龙 交接记录库的行校验与映射（从 monkeyHandoffStore.ts 抽出，store 控在体积门禁内）。
 */
import {
  MONKEY_HANDOFF_CONFIRMATIONS,
  MONKEY_HANDOFF_DECISIONS,
  MONKEY_HANDOFF_REASON_CODES,
  MONKEY_HANDOFF_SOURCE_KINDS,
  MONKEY_HANDOFF_TYPES,
  isMonkeyHandoffInPool,
  type EventHandoffRecord,
  type EventHandoffWrite,
  type LeadHandoffRecord,
  type LeadHandoffWrite,
  type MonkeyHandoffDeliveries,
  type MonkeyHandoffInstrument,
  type MonkeyHandoffRecord,
  type MonkeyHandoffSource,
  type MonkeyHandoffWriteRecord
} from '../contracts/monkeyHandoff'

export type Row = Record<string, unknown>
type Clock = () => string

export function isoOrThrow(value: unknown, field: string): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw new Error(`monkey-handoff-invalid-${field}`)
  }
  return new Date(value).toISOString()
}

export function textOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

export function instrumentsOrThrow(value: unknown): readonly MonkeyHandoffInstrument[] {
  if (!Array.isArray(value)) throw new Error('monkey-handoff-invalid-instruments')
  const seen = new Set<string>()
  const out: MonkeyHandoffInstrument[] = []
  for (const item of value) {
    if (item === null || typeof item !== 'object') throw new Error('monkey-handoff-invalid-instruments')
    const entry = item as { symbol?: unknown; kind?: unknown }
    if (typeof entry.symbol !== 'string' || (entry.kind !== 'crypto' && entry.kind !== 'equity')) {
      throw new Error('monkey-handoff-invalid-instruments')
    }
    if (!isMonkeyHandoffInPool(entry.symbol, entry.kind)) {
      throw new Error(`monkey-handoff-instrument-out-of-pool:${entry.symbol}`)
    }
    const symbol = entry.symbol.trim().toUpperCase()
    const key = `${entry.kind}:${symbol}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(Object.freeze({ symbol, kind: entry.kind }))
  }
  return Object.freeze(out)
}

export function sourcesOf(value: unknown): readonly MonkeyHandoffSource[] {
  if (!Array.isArray(value)) throw new Error('monkey-handoff-invalid-sources')
  const out: MonkeyHandoffSource[] = []
  for (const source of value) {
    if (source === null || typeof source !== 'object') throw new Error('monkey-handoff-invalid-sources')
    const entry = source as Record<string, unknown>
    if (typeof entry.name !== 'string' || entry.name.length === 0) throw new Error('monkey-handoff-invalid-sources')
    out.push(Object.freeze({
      name: entry.name,
      ...(typeof entry.url === 'string' ? { url: entry.url } : {}),
      ...(typeof entry.sourceId === 'string' ? { sourceId: entry.sourceId } : {}),
      ...(typeof entry.publishedAt === 'string' ? { publishedAt: entry.publishedAt } : {})
    }))
  }
  return Object.freeze(out)
}

export function stringsOf(value: unknown, field: string): readonly string[] {
  if (value === undefined) return Object.freeze([])
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`monkey-handoff-invalid-${field}`)
  }
  return Object.freeze([...value])
}

export function validateWrite(record: MonkeyHandoffWriteRecord): void {
  const value = record as unknown as Record<string, unknown>
  if (typeof record.handoffId !== 'string' || record.handoffId.trim().length === 0) throw new Error('monkey-handoff-invalid-handoffId')
  if (typeof record.title !== 'string' || record.title.length === 0) throw new Error('monkey-handoff-invalid-title')
  isoOrThrow(record.firstSeenAt, 'firstSeenAt')
  isoOrThrow(record.dataCutoff, 'dataCutoff')
  instrumentsOrThrow(record.affectedInstruments)
  if (record.handoffKind === 'event') {
    if (typeof record.messageId !== 'string' || record.messageId.length === 0) throw new Error('monkey-handoff-invalid-messageId')
    if (!MONKEY_HANDOFF_TYPES.includes(record.type)) throw new Error('monkey-handoff-invalid-type')
    if (!MONKEY_HANDOFF_CONFIRMATIONS.includes(record.confirmation)) throw new Error('monkey-handoff-invalid-confirmation')
    if (record.magnitude !== 'high' && record.magnitude !== 'medium' && record.magnitude !== 'low') throw new Error('monkey-handoff-invalid-magnitude')
    if (record.sensitivity !== 'high' && record.sensitivity !== 'medium' && record.sensitivity !== 'low') throw new Error('monkey-handoff-invalid-sensitivity')
    if (!MONKEY_HANDOFF_DECISIONS.includes(record.handoffDecision)) throw new Error('monkey-handoff-invalid-decision')
    if (record.reasonCode !== undefined && !MONKEY_HANDOFF_REASON_CODES.includes(record.reasonCode)) {
      throw new Error('monkey-handoff-invalid-reasonCode')
    }
    if (record.confirmedAt !== null && record.confirmedAt !== undefined) isoOrThrow(record.confirmedAt, 'confirmedAt')
    if (record.relatedReleaseKey !== undefined
      && (typeof record.relatedReleaseKey !== 'string' || record.relatedReleaseKey.trim().length === 0)) {
      throw new Error('monkey-handoff-invalid-relatedReleaseKey')
    }
    sourcesOf(record.sources)
    stringsOf(record.gaps, 'gaps')
    return
  }
  // lead 不带 event 字段（判别联合的类型约束另加运行时守卫，防止 JS/强转写入假值）。
  for (const forbidden of ['confirmation', 'handoffDecision', 'type', 'magnitude', 'sensitivity', 'relatedReleaseKey']) {
    if (value[forbidden] !== undefined) throw new Error(`monkey-handoff-lead-has-event-field:${forbidden}`)
  }
  if (!MONKEY_HANDOFF_SOURCE_KINDS.includes(record.sourceKind)) throw new Error('monkey-handoff-invalid-sourceKind')
  const sourceRef = record.sourceRef
  if (sourceRef === null || typeof sourceRef !== 'object' || Array.isArray(sourceRef)) {
    throw new Error('monkey-handoff-invalid-sourceRef')
  }
  if (typeof record.reason !== 'string' || record.reason.trim().length === 0) throw new Error('monkey-handoff-invalid-reason')
  stringsOf(record.gaps, 'gaps')
}

export function parseJson(value: unknown, fallback: unknown): unknown {
  if (typeof value !== 'string' || value.length === 0) return fallback
  try {
    return JSON.parse(value) as unknown
  } catch {
    return fallback
  }
}

export function deliveriesOf(value: unknown, fallback: MonkeyHandoffDeliveries): MonkeyHandoffDeliveries {
  const parsed = parseJson(value, undefined)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
  const record = parsed as Record<string, unknown>
  const reader = record.reader === 'delivered' || record.reader === 'not-delivered' ? record.reader : fallback.reader
  const yishe = record.yishe === 'delivered' || record.yishe === 'not-delivered' ? record.yishe : fallback.yishe
  const chenlong = ['handoff', 'pending', 'not-handoff', 'lead', 'not-delivered'].includes(String(record.chenlong))
    ? record.chenlong as MonkeyHandoffDeliveries['chenlong']
    : fallback.chenlong
  return Object.freeze({ reader, yishe, chenlong })
}

export function toRecord(row: Row): MonkeyHandoffRecord | undefined {
  if (typeof row.event_key !== 'string' || typeof row.handoff_id !== 'string' || typeof row.title !== 'string') return undefined
  const kind = row.handoff_kind === 'lead' ? 'lead' : row.handoff_kind === 'event' ? 'event' : undefined
  if (kind === undefined) return undefined
  const firstSeenAt = typeof row.first_seen_at === 'string' ? row.first_seen_at : undefined
  const dataCutoff = typeof row.data_cutoff === 'string' ? row.data_cutoff : undefined
  const createdAt = typeof row.created_at === 'string' ? row.created_at : undefined
  const updatedAt = typeof row.updated_at === 'string' ? row.updated_at : undefined
  if (firstSeenAt === undefined || dataCutoff === undefined || createdAt === undefined || updatedAt === undefined) return undefined
  const affected = instrumentsOfLenient(row.affected_instruments_json)
  const base = {
    handoffId: row.handoff_id,
    eventKey: row.event_key,
    title: row.title,
    ...(textOrUndefined(row.subject) === undefined ? {} : { subject: textOrUndefined(row.subject)! }),
    firstSeenAt,
    dataCutoff,
    affectedInstruments: affected,
    revision: typeof row.revision === 'number' ? row.revision : 1,
    createdAt,
    updatedAt
  }
  if (kind === 'lead') {
    const sourceKind = row.source_kind
    if (!MONKEY_HANDOFF_SOURCE_KINDS.includes(sourceKind as never)) return undefined
    const sourceRef = parseJson(row.source_ref_json, undefined)
    if (sourceRef === null || typeof sourceRef !== 'object' || Array.isArray(sourceRef)) return undefined
    const reason = textOrUndefined(row.reason)
    if (reason === undefined) return undefined
    const deliveries = deliveriesOf(row.deliveries_json, {
      reader: 'delivered', yishe: 'delivered', chenlong: 'lead'
    })
    const record: LeadHandoffRecord = {
      ...base,
      handoffKind: 'lead',
      ...(textOrUndefined(row.message_id) === undefined ? {} : { messageId: textOrUndefined(row.message_id)! }),
      sourceKind: sourceKind as LeadHandoffRecord['sourceKind'],
      sourceRef: sourceRef as Record<string, unknown>,
      reason,
      ...(textOrUndefined(row.fact) === undefined ? {} : { fact: textOrUndefined(row.fact)! }),
      ...(Array.isArray(parseJson(row.gaps_json, [])) && (parseJson(row.gaps_json, []) as unknown[]).length > 0
        ? { gaps: stringsOf(parseJson(row.gaps_json, []), 'gaps') }
        : {}),
      deliveries
    }
    return Object.freeze(record)
  }
  const decision = row.handoff_decision
  if (!MONKEY_HANDOFF_DECISIONS.includes(decision as never)) return undefined
  const confirmation = row.confirmation
  if (!MONKEY_HANDOFF_CONFIRMATIONS.includes(confirmation as never)) return undefined
  const type = row.type
  if (!MONKEY_HANDOFF_TYPES.includes(type as never)) return undefined
  const deliveries = deliveriesOf(row.deliveries_json, {
    reader: 'delivered', yishe: 'delivered', chenlong: decision as MonkeyHandoffDeliveries['chenlong']
  })
  const record: EventHandoffRecord = {
    ...base,
    handoffKind: 'event',
    messageId: typeof row.message_id === 'string' ? row.message_id : '',
    type: type as EventHandoffRecord['type'],
    confirmation: confirmation as EventHandoffRecord['confirmation'],
    confirmedAt: typeof row.confirmed_at === 'string' ? row.confirmed_at : null,
    magnitude: row.magnitude_tier === 'high' || row.magnitude_tier === 'medium' || row.magnitude_tier === 'low' ? row.magnitude_tier : 'low',
    sensitivity: row.sensitivity === 'high' || row.sensitivity === 'medium' || row.sensitivity === 'low' ? row.sensitivity : 'low',
    sources: sourcesOfLenient(row.sources_json),
    gaps: Array.isArray(parseJson(row.gaps_json, [])) ? stringsOf(parseJson(row.gaps_json, []), 'gaps') : [],
    ...(textOrUndefined(row.related_release_key) === undefined ? {} : { relatedReleaseKey: textOrUndefined(row.related_release_key)! }),
    ...(textOrUndefined(row.fact) === undefined ? {} : { fact: textOrUndefined(row.fact)! }),
    ...(textOrUndefined(row.interpretation_summary) === undefined ? {} : { interpretationSummary: textOrUndefined(row.interpretation_summary)! }),
    handoffDecision: decision as EventHandoffRecord['handoffDecision'],
    ...(row.reason_code !== null && typeof row.reason_code === 'string' && MONKEY_HANDOFF_REASON_CODES.includes(row.reason_code as never)
      ? { reasonCode: row.reason_code as EventHandoffRecord['reasonCode'] }
      : {}),
    deliveries
  }
  return Object.freeze(record)
}

export function instrumentsOfLenient(value: unknown): readonly MonkeyHandoffInstrument[] {
  const parsed = parseJson(value, [])
  if (!Array.isArray(parsed)) return Object.freeze([])
  const out: MonkeyHandoffInstrument[] = []
  for (const item of parsed) {
    if (item === null || typeof item !== 'object') continue
    const entry = item as { symbol?: unknown; kind?: unknown }
    if (typeof entry.symbol === 'string' && (entry.kind === 'crypto' || entry.kind === 'equity')) {
      out.push(Object.freeze({ symbol: entry.symbol, kind: entry.kind }))
    }
  }
  return Object.freeze(out)
}

export function sourcesOfLenient(value: unknown): readonly MonkeyHandoffSource[] {
  const parsed = parseJson(value, [])
  if (!Array.isArray(parsed)) return Object.freeze([])
  const out: MonkeyHandoffSource[] = []
  for (const item of parsed) {
    if (item === null || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>
    if (typeof entry.name !== 'string' || entry.name.length === 0) continue
    out.push(Object.freeze({
      name: entry.name,
      ...(typeof entry.url === 'string' ? { url: entry.url } : {}),
      ...(typeof entry.sourceId === 'string' ? { sourceId: entry.sourceId } : {}),
      ...(typeof entry.publishedAt === 'string' ? { publishedAt: entry.publishedAt } : {})
    }))
  }
  return Object.freeze(out)
}

export function mergeSources(
  previous: readonly MonkeyHandoffSource[],
  incoming: readonly MonkeyHandoffSource[]
): readonly MonkeyHandoffSource[] {
  const seen = new Set<string>()
  const out: MonkeyHandoffSource[] = []
  for (const source of [...previous, ...incoming]) {
    const key = `${source.name}|${source.url ?? ''}|${source.sourceId ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(source)
  }
  return Object.freeze(out)
}

export function clampLimit(value: unknown): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : 50
  return Math.max(1, Math.min(200, numeric))
}
