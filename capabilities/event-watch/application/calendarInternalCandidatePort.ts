import { eventWatchAgentRoles } from '../agents/roles'

/**
 * 丑牛内部分析产出 → 候选写口（观点池 / 素材池）的进程内回调口（技术方案 §9.45.2/§9.45.3）。
 *
 * - 候选写口归 we-media；event-watch 不 import 其内部，只留这一个回调口，由产品装配注入
 *   （`configureCalendarInternalCandidateWriter`）；
 * - 输入形状逐列对齐 we-media 的 `CandidateSubmitInput`（同一写口原样可收，字段不另起名字）；
 * - 写失败 / 未接线只记具名日志，绝不抛回播报或解读链路。
 */
export type CalendarInternalCandidatePool = 'view' | 'material'

export type CalendarInternalCandidateInput = Readonly<{
  pool: CalendarInternalCandidatePool
  contentKind: 'text'
  text: string
  title?: string
  sourceKind: 'analysis'
  sourceRef: string
  sourceLabel: string
  sourcePublishedAt: number
  providerKind: 'agent'
  providerId: string
  providerLabel: string
  eventAt: number
  idempotencyKey: string
}>

export type CalendarInternalCandidateWriteResult =
  | Readonly<{
      ok: true
      candidate: Readonly<{ id: string; status: string }>
      idempotent?: boolean
    }>
  | Readonly<{ ok: false; reason: string; detail?: string }>

export type CalendarInternalCandidateWriter = (
  input: CalendarInternalCandidateInput
) => CalendarInternalCandidateWriteResult | Promise<CalendarInternalCandidateWriteResult>

export type CalendarInternalCandidateLog = (
  level: 'info' | 'warn',
  event: string,
  fields?: Readonly<Record<string, unknown>>
) => void

/** 丑牛角色 id（`zodiac-ox`）：观点/素材卡不挂申猴渠道小标，也不冒充别的分析师。 */
export const calendarInternalAnalysisProviderId = 'zodiac-ox' as const

/** 丑牛的分析署名（本名 + 栏目）：取角色表 title（`丑牛 · 事件监听台`），不拿播报徽记顶。 */
export const calendarInternalAnalysisSourceLabel =
  eventWatchAgentRoles.find((role) => role.agentId === calendarInternalAnalysisProviderId)?.title
  ?? calendarInternalAnalysisProviderId

let writer: CalendarInternalCandidateWriter | undefined

export function configureCalendarInternalCandidateWriter(next: CalendarInternalCandidateWriter | undefined): void {
  writer = next
}

/** 只给用例：与 `configureCalendarInternalCandidateWriter(undefined)` 同义。 */
export function resetCalendarInternalCandidateWriterForTest(): void {
  writer = undefined
}

export async function submitCalendarInternalCandidate(
  input: CalendarInternalCandidateInput,
  log?: CalendarInternalCandidateLog
): Promise<void> {
  const emit: CalendarInternalCandidateLog = log ?? ((level, event, fields) => {
    console.log(JSON.stringify({ marker: event, level, ...fields }))
  })
  if (writer === undefined) {
    emit('warn', 'MI_CALENDAR_CANDIDATE_WRITE_SKIPPED', {
      pool: input.pool, sourceRef: input.sourceRef, idempotencyKey: input.idempotencyKey,
      reason: 'writer-not-wired'
    })
    return
  }
  try {
    const result = await writer(input)
    if (!result.ok) {
      emit('warn', 'MI_CALENDAR_CANDIDATE_WRITE_FAILED', {
        pool: input.pool, sourceRef: input.sourceRef, reason: result.reason,
        ...(result.detail === undefined ? {} : { detail: result.detail })
      })
      return
    }
    emit('info', 'MI_CALENDAR_CANDIDATE_WRITTEN', {
      pool: input.pool, sourceRef: input.sourceRef,
      candidateId: result.candidate.id, idempotent: result.idempotent === true
    })
  } catch (error) {
    emit('warn', 'MI_CALENDAR_CANDIDATE_WRITE_FAILED', {
      pool: input.pool, sourceRef: input.sourceRef, reason: 'threw',
      detail: error instanceof Error ? error.message : String(error)
    })
  }
}
