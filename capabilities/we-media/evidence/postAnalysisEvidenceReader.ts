import {
  POST_ANALYSIS_EVIDENCE_STATUSES,
  type PostAnalysisEvidence,
  type PostAnalysisEvidenceEventWatchPort,
  type PostAnalysisEvidenceReader,
  type PostAnalysisEvidenceStatus
} from '../contracts/postAnalysisEvidence'
import { POST_SOURCE_PACK_REASONS, type PostSourcePackReason } from '../contracts/postSourcePack'

type RecordLike = Readonly<Record<string, unknown>>

function asRecord(value: unknown): RecordLike | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as RecordLike
    : undefined
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function arrayOf<T = unknown>(value: unknown): readonly T[] | null {
  return Array.isArray(value) ? Object.freeze([...value]) as readonly T[] : null
}

function failure(
  sourceRef: string,
  status: Exclude<PostAnalysisEvidenceStatus, 'ok'>,
  reason: PostSourcePackReason,
  fetchedAt: string
): PostAnalysisEvidence {
  return Object.freeze({
    sourceRef,
    status,
    reason,
    title: null,
    publishedAt: null,
    fetchedAt,
    content: null,
    data: null
  })
}

export function analysisEvidenceUnavailableOf(
  sourceRef: string,
  reason: PostSourcePackReason = 'archive-unavailable',
  fetchedAt: string = new Date().toISOString()
): PostAnalysisEvidence {
  return failure(sourceRef, 'unavailable', reason, fetchedAt)
}

const reasonSet = new Set<string>(POST_SOURCE_PACK_REASONS)

function normalizeEvidence(sourceRef: string, raw: unknown, fetchedAt: string): PostAnalysisEvidence {
  const source = asRecord(raw)
  if (source === undefined) return failure(sourceRef, 'failed', 'invalid-shape', fetchedAt)
  const statusRaw = typeof source.status === 'string' ? source.status : ''
  if (!(POST_ANALYSIS_EVIDENCE_STATUSES as readonly string[]).includes(statusRaw)) {
    return failure(sourceRef, 'failed', 'invalid-shape', fetchedAt)
  }
  const status = statusRaw as PostAnalysisEvidenceStatus
  if (status === 'ok') {
    const data = asRecord(source.data)
    if (data === undefined || textOf(source.content) === null) {
      return failure(sourceRef, 'failed', 'invalid-shape', fetchedAt)
    }
    return Object.freeze({
      sourceRef,
      status,
      reason: null,
      title: textOf(source.title),
      publishedAt: textOf(source.publishedAt),
      fetchedAt,
      content: source.content as string,
      data: Object.freeze({ ...data })
    })
  }
  const reasonRaw = typeof source.reason === 'string' ? source.reason : ''
  const reason: PostSourcePackReason = reasonSet.has(reasonRaw)
    ? reasonRaw as PostSourcePackReason
    : 'unknown'
  return Object.freeze({
    sourceRef,
    status,
    reason,
    title: null,
    publishedAt: textOf(source.publishedAt),
    fetchedAt,
    content: null,
    data: null
  })
}

function invalidationTextOf(value: unknown): string | null {
  if (typeof value === 'string' && value.trim() !== '') return value
  const record = asRecord(value)
  return record === undefined ? null : textOf(record.text ?? record.statement)
}

function readableTextOf(summary: RecordLike, snapshot: RecordLike): string {
  const lines: string[] = []
  const conclusion = asRecord(summary.conclusion)
  if (conclusion !== undefined) {
    if (textOf(conclusion.summary) !== null) lines.push(`结论：${conclusion.summary as string}`)
    if (textOf(conclusion.change) !== null) lines.push(`变化：${conclusion.change as string}`)
    if (textOf(conclusion.causalChain) !== null) lines.push(`传导：${conclusion.causalChain as string}`)
    const conditions = arrayOf<string>(conclusion.conditions)
    if (conditions !== null && conditions.length > 0) lines.push(`成立条件：${conditions.join('；')}`)
    if (textOf(conclusion.macro) !== null) lines.push(`宏观：${conclusion.macro as string}`)
    if (textOf(conclusion.evidenceStrength) !== null) lines.push(`证据强弱：${conclusion.evidenceStrength as string}`)
    const gaps = arrayOf<string>(conclusion.dataGaps)
    if (gaps !== null && gaps.length > 0) lines.push(`数据缺口：${gaps.join('；')}`)
  }
  const knownFacts = arrayOf<RecordLike>(summary.knownFacts)
  if (knownFacts !== null && knownFacts.length > 0) {
    for (const fact of knownFacts) {
      if (textOf(fact.statement) !== null) lines.push(`已核事实：${fact.statement as string}`)
    }
  }
  const invalidation = arrayOf<RecordLike>(summary.invalidation)
  if (invalidation !== null && invalidation.length > 0) {
    for (const item of invalidation) {
      const text = invalidationTextOf(item)
      if (text !== null) lines.push(`失效条件：${text}`)
    }
  }
  const catalysts = arrayOf<RecordLike>(summary.nextCatalysts)
  if (catalysts !== null && catalysts.length > 0) {
    for (const item of catalysts) {
      if (textOf(item.statement) !== null) lines.push(`接下来看：${item.statement as string}`)
    }
  }
  const facts = arrayOf<RecordLike>(snapshot.facts)
  if (facts !== null && facts.length > 0) {
    for (const fact of facts) {
      const subject = textOf(fact.subjectLabel) ?? textOf(fact.subject) ?? textOf(fact.domain)
      const metric = textOf(fact.metric)
      const unit = textOf(fact.unit)
      const rawValue = fact.value === null || fact.value === undefined ? null : String(fact.value)
      if (rawValue === null) continue
      const value = unit === null || rawValue.trim().endsWith(unit) ? rawValue : `${rawValue}${unit}`
      const observed = textOf(fact.observedAt) ?? textOf(fact.asOf)
      const source = textOf(fact.sourceLabel) ?? textOf(fact.sourceId)
      const extra = [
        observed === null ? null : `截至 ${observed}`,
        source === null ? null : `来源 ${source}`,
        textOf(fact.comparability) === null ? null : `口径 ${fact.comparability as string}`,
        textOf(fact.freshness) === null ? null : `新鲜度 ${fact.freshness as string}`
      ].filter((entry): entry is string => entry !== null)
      lines.push(`读数：${subject === null ? '' : `${subject} · `}${metric ?? '未记指标'}：${value}${extra.length === 0 ? '' : `（${extra.join('；')}）`}`)
    }
  }
  const missingDomains = arrayOf<string>(snapshot.missingDomains)
  if (missingDomains !== null && missingDomains.length > 0) lines.push(`缺失域：${missingDomains.join('、')}`)
  const caveats = arrayOf<string>(snapshot.caveats)
  if (caveats !== null && caveats.length > 0) lines.push(`快照注意：${caveats.join('；')}`)
  const dataCaveats = arrayOf<string>(summary.dataCaveats)
  if (dataCaveats !== null && dataCaveats.length > 0) lines.push(`数据注意：${dataCaveats.join('；')}`)
  return lines.join('\n')
}

function summaryOfWorkLog(detail: unknown): RecordLike | undefined {
  const record = asRecord(detail)
  const items = record === undefined ? undefined : arrayOf<RecordLike>(record.items)
  if (items === undefined || items === null) return undefined
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const payload = asRecord(items[index]?.payload)
    const summary = payload === undefined ? undefined : asRecord(payload.analysisSummary)
    if (summary !== undefined) return summary
  }
  return undefined
}

export type PostAnalysisEvidenceAnalysisRepositoryPort = Readonly<{
  getRun?: (id: string) => unknown
  getSnapshot?: (id: string) => unknown
  getSummaryForRun?: (runId: string) => unknown
}>

export type PostAnalysisEvidenceWorkLogPort = Readonly<{
  detail: (workKey: string) => unknown
}>

export type PostAnalysisEvidenceReaderDeps = Readonly<{
  analysisRepository?: PostAnalysisEvidenceAnalysisRepositoryPort
  workLog?: PostAnalysisEvidenceWorkLogPort
  eventWatch?: () => PostAnalysisEvidenceEventWatchPort | undefined
  now?: () => string
}>

function readAnalysisRun(
  sourceRef: string,
  runId: string,
  deps: PostAnalysisEvidenceReaderDeps,
  fetchedAt: string
): PostAnalysisEvidence {
  let run: RecordLike | undefined
  let snapshot: RecordLike | undefined
  try {
    run = asRecord(deps.analysisRepository?.getRun?.(runId))
    if (run === undefined || run.status !== 'succeeded') return failure(sourceRef, 'unavailable', 'not-found', fetchedAt)
    const snapshotId = textOf(run.snapshotId)
    if (snapshotId === null) return failure(sourceRef, 'unavailable', 'snapshot-missing', fetchedAt)
    snapshot = asRecord(deps.analysisRepository?.getSnapshot?.(snapshotId))
    if (snapshot === undefined) return failure(sourceRef, 'unavailable', 'snapshot-missing', fetchedAt)
  } catch {
    return failure(sourceRef, 'unavailable', 'archive-unavailable', fetchedAt)
  }
  const runHash = textOf(run.snapshotHash)
  const snapshotHash = textOf(snapshot.snapshotHash)
  if (runHash === null || snapshotHash === null || runHash !== snapshotHash) {
    return failure(sourceRef, 'failed', 'snapshot-hash-mismatch', fetchedAt)
  }
  let summary: RecordLike | undefined
  // §9.45.9：结论以分析仓的 getSummaryForRun(runId) 为准——戌狗/酉鸡的工作记录键是
  // `trigger:mi-ledger-…`（只有 detailRef.runId），不能只按 `run:<runId>` 去找。
  if (typeof deps.analysisRepository?.getSummaryForRun === 'function') {
    try {
      summary = asRecord(deps.analysisRepository.getSummaryForRun(runId))
    } catch {
      summary = undefined
    }
  }
  if (summary === undefined) {
    try {
      summary = summaryOfWorkLog(deps.workLog?.detail(`run:${runId}`))
    } catch {
      summary = undefined
    }
  }
  if (summary === undefined) return failure(sourceRef, 'unavailable', 'archive-unavailable', fetchedAt)
  const content = readableTextOf(summary, snapshot)
  if (content.trim() === '') return failure(sourceRef, 'unavailable', 'archive-unavailable', fetchedAt)
  return Object.freeze({
    sourceRef,
    status: 'ok',
    reason: null,
    title: null,
    publishedAt: textOf(summary.createdAt),
    fetchedAt,
    content,
    data: Object.freeze({
      kind: 'analysis-run',
      snapshotHash,
      asOf: textOf(snapshot.asOf),
      dataCutoff: textOf(snapshot.dataCutoff),
      facts: arrayOf(snapshot.facts) ?? [],
      evidenceRefs: arrayOf(snapshot.evidenceRefs) ?? [],
      missingDomains: arrayOf(snapshot.missingDomains) ?? [],
      caveats: arrayOf(snapshot.caveats) ?? [],
      conclusion: asRecord(summary.conclusion) ?? null,
      invalidation: arrayOf(summary.invalidation) ?? [],
      nextCatalysts: arrayOf(summary.nextCatalysts) ?? [],
      knownFacts: arrayOf(summary.knownFacts) ?? [],
      dataCaveats: arrayOf(summary.dataCaveats) ?? []
    })
  })
}

async function readCalendarInterpretation(
  sourceRef: string,
  rest: string,
  deps: PostAnalysisEvidenceReaderDeps,
  fetchedAt: string
): Promise<PostAnalysisEvidence> {
  if (!rest.endsWith(':zh-CN')) return failure(sourceRef, 'failed', 'invalid-shape', fetchedAt)
  const head = rest.slice(0, -':zh-CN'.length)
  const split = head.indexOf(':')
  if (split <= 0 || split === head.length - 1) return failure(sourceRef, 'failed', 'invalid-shape', fetchedAt)
  const eventKey = head.slice(0, split)
  const dataKey = head.slice(split + 1)
  if (eventKey === '' || dataKey === '') return failure(sourceRef, 'failed', 'invalid-shape', fetchedAt)
  const port = deps.eventWatch?.()
  if (port?.readCalendarInterpretationEvidence === undefined) {
    return failure(sourceRef, 'unavailable', 'archive-unavailable', fetchedAt)
  }
  try {
    return normalizeEvidence(sourceRef, await port.readCalendarInterpretationEvidence({ eventKey, dataKey, locale: 'zh-CN' }), fetchedAt)
  } catch {
    return failure(sourceRef, 'unavailable', 'archive-unavailable', fetchedAt)
  }
}

async function readCalendarBroadcast(
  sourceRef: string,
  rest: string,
  deps: PostAnalysisEvidenceReaderDeps,
  fetchedAt: string
): Promise<PostAnalysisEvidence> {
  const split = rest.indexOf(':')
  if (split <= 0 || split === rest.length - 1) return failure(sourceRef, 'failed', 'invalid-shape', fetchedAt)
  const eventKey = rest.slice(0, split)
  const scheduledAt = rest.slice(split + 1)
  const port = deps.eventWatch?.()
  if (port?.readCalendarBroadcastEvidence === undefined) {
    return failure(sourceRef, 'unavailable', 'archive-unavailable', fetchedAt)
  }
  try {
    return normalizeEvidence(sourceRef, await port.readCalendarBroadcastEvidence({ eventKey, scheduledAt }), fetchedAt)
  } catch {
    return failure(sourceRef, 'unavailable', 'archive-unavailable', fetchedAt)
  }
}

export function createPostAnalysisEvidenceReader(
  deps: PostAnalysisEvidenceReaderDeps
): PostAnalysisEvidenceReader {
  return async (sourceRef: string): Promise<PostAnalysisEvidence> => {
    const fetchedAt = deps.now?.() ?? new Date().toISOString()
    if (sourceRef.startsWith('analysis-run:')) {
      const runId = sourceRef.slice('analysis-run:'.length)
      if (runId === '' || runId.includes(':')) return failure(sourceRef, 'failed', 'invalid-shape', fetchedAt)
      return readAnalysisRun(sourceRef, runId, deps, fetchedAt)
    }
    if (sourceRef.startsWith('calendar-interpretation:')) {
      return readCalendarInterpretation(sourceRef, sourceRef.slice('calendar-interpretation:'.length), deps, fetchedAt)
    }
    if (sourceRef.startsWith('calendar-broadcast:')) {
      return readCalendarBroadcast(sourceRef, sourceRef.slice('calendar-broadcast:'.length), deps, fetchedAt)
    }
    return failure(sourceRef, 'unavailable', 'not-found', fetchedAt)
  }
}
