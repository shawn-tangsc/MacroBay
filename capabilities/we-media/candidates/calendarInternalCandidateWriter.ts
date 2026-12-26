import type { CandidatePool } from '../contracts/candidate'
import { submitInternalCandidate, type InternalCandidateWriteInput, type InternalCandidateWriteResult } from './internalCandidateWrite'

/** 丑牛（event-watch）内部候选回调口的输入/结果结构（§9.45.2）；与 event-watch 的公开回调口结构兼容，不直引其实现。 */
export type CalendarInternalCandidateWriterInput = Readonly<{
  pool: CandidatePool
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

export type CalendarInternalCandidateWriterResult =
  | Readonly<{ ok: true; candidate: Readonly<{ id: string; status: string }>; idempotent?: boolean }>
  | Readonly<{ ok: false; reason: string; detail?: string }>

export type CalendarInternalCandidateWriter = (
  input: CalendarInternalCandidateWriterInput
) => CalendarInternalCandidateWriterResult

export type CalendarInternalCandidateRole = Readonly<{ agentId: string; title: string }>

/**
 * 丑牛内部候选写口的生产适配器构造器（§9.45.2）：
 * - 署名/providerId 一律取角色表（sourceLabel/providerLabel=title，providerId=agentId），不采用输入里的旧署名；
 * - pool/text/title/sourceRef/sourcePublishedAt/eventAt 原样透传；幂等键=sourceRef 由内部写口固定；
 * - 写失败/抛错只回固定结果，由 event-watch 记日志，不抛不阻断解读/播报。
 */
export function createCalendarInternalCandidateWriter(input: Readonly<{
  resolveRole: (agentId: string) => CalendarInternalCandidateRole | undefined
  submit?: (candidate: InternalCandidateWriteInput) => InternalCandidateWriteResult
}>): CalendarInternalCandidateWriter {
  const submit = input.submit ?? submitInternalCandidate
  return (candidate) => {
    try {
      const row = input.resolveRole(candidate.providerId)
      if (row === undefined) return { ok: false, reason: 'role-not-found' }
      const result = submit({
        pool: candidate.pool,
        text: candidate.text,
        ...(candidate.title === undefined ? {} : { title: candidate.title }),
        sourceRef: candidate.sourceRef,
        sourceLabel: row.title,
        providerId: row.agentId,
        providerLabel: row.title,
        sourcePublishedAt: candidate.sourcePublishedAt,
        eventAt: candidate.eventAt
      })
      if (!result.ok) {
        return {
          ok: false,
          reason: result.reason,
          ...('detail' in result && typeof result.detail === 'string' ? { detail: result.detail } : {})
        }
      }
      return {
        ok: true,
        candidate: { id: result.candidate.id, status: result.candidate.status },
        idempotent: result.idempotent
      }
    } catch (error) {
      return { ok: false, reason: 'threw', detail: error instanceof Error ? error.message : String(error) }
    }
  }
}
