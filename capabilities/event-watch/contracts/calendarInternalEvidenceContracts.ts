/**
 * 内部分析证据读口（PRD v71/A130 · 技术方案 §9.45.4）：给 we-media 开单 / 初读只读核证据用。
 *
 * 形状对齐 we-media 的 `PostAnalysisEvidence`（`status/reason/title/publishedAt/fetchedAt/content/data`），
 * 但本包不 import we-media 类型——跨能力只走契约结构；固定 reason 只许下面这几个闭集值。
 */
export const CALENDAR_INTERNAL_EVIDENCE_REASONS = [
  'not-found',
  'snapshot-missing',
  'snapshot-hash-mismatch',
  'archive-unavailable',
  'invalid-shape'
] as const

export type CalendarInternalEvidenceReason = (typeof CALENDAR_INTERNAL_EVIDENCE_REASONS)[number]

export type CalendarInternalEvidenceStatus = 'ok' | 'unavailable' | 'failed'

export type CalendarInternalEvidence = Readonly<{
  sourceRef: string
  status: CalendarInternalEvidenceStatus
  reason: CalendarInternalEvidenceReason | null
  title: string | null
  publishedAt: string | null
  fetchedAt: string
  content: string | null
  data: Readonly<Record<string, unknown>> | null
}>

export type CalendarInterpretationEvidenceInput = Readonly<{
  eventKey: string
  dataKey: string
  locale: 'zh-CN'
}>

export type CalendarBroadcastEvidenceInput = Readonly<{
  eventKey: string
  scheduledAt: string
}>

/** event-watch 经 `readPorts.get('event-watch')` 公开给 we-media 的两个只读证据函数。 */
export type CalendarInternalEvidenceReadPort = Readonly<{
  readCalendarInterpretationEvidence?: (
    input: CalendarInterpretationEvidenceInput
  ) => CalendarInternalEvidence | Promise<CalendarInternalEvidence>
  readCalendarBroadcastEvidence?: (
    input: CalendarBroadcastEvidenceInput
  ) => CalendarInternalEvidence | Promise<CalendarInternalEvidence>
}>
