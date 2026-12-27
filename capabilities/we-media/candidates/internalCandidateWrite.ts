import type { CandidatePool } from '../contracts/candidate'
import type { CandidateSubmitResult } from '../contracts/candidateWrite'
import { currentCandidateToolPort } from './candidateToolPorts'
import { packInternalAnalysisSeriesOf } from './internalAnalysisFamily'

/**
 * 内部候选写口（§9.45.2）：辰龙/戌狗/酉鸡/丑牛的候选只从这一处进来。
 *
 * 固定形状由写口钉死，调用方不能改：`contentKind='text'`、`sourceKind='analysis'`、
 * `providerKind='agent'`、`idempotencyKey=sourceRef`；`sourceRef`/`sourceLabel`/`providerId`
 * 必填，`providerId` 不得是申猴（热点与渠道小标仍归申猴）。只进 `pending_gate`，不直通、不自动发。
 */
export type InternalCandidateWriteInput = Readonly<{
  pool: CandidatePool
  text: string
  sourceRef: string
  sourceLabel: string
  providerId: string
  /** 默认取 sourceLabel（署名）；调用方给了就原样存。 */
  providerLabel?: string
  title?: string
  sourcePublishedAt?: number
  eventAt?: number
}>

export type InternalCandidateWriteResult =
  | CandidateSubmitResult
  | Readonly<{ ok: false; reason: 'candidates-not-wired' }>

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function failure(detail: string): InternalCandidateWriteResult {
  return Object.freeze({ ok: false, reason: 'invalid-shape', detail })
}

export function submitInternalCandidate(input: InternalCandidateWriteInput): InternalCandidateWriteResult {
  const sourceRef = nonEmpty(input.sourceRef)
  if (sourceRef === undefined) return failure('sourceRef')
  const sourceLabel = nonEmpty(input.sourceLabel)
  if (sourceLabel === undefined) return failure('sourceLabel')
  const providerId = nonEmpty(input.providerId)
  if (providerId === undefined) return failure('providerId')
  if (providerId === 'zodiac-monkey' || providerId.startsWith('zodiac-monkey-')) return failure('providerId')
  if (input.pool !== 'material' && input.pool !== 'view') return failure('pool')
  if (typeof input.text !== 'string' || input.text.trim() === '') return failure('text')
  const providerLabel = nonEmpty(input.providerLabel) ?? sourceLabel
  const sourcePublishedAt = optionalNumber(input.sourcePublishedAt)
  const eventAt = optionalNumber(input.eventAt)
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' } as const)
  // §9.56：戌狗观点自动打包成系列候选（最新 postCard 原文在前 + 最近 24h 历史原文）；单条/取不到元数据时原样单 run。
  const packed = packInternalAnalysisSeriesOf({
    providerId, pool: input.pool, sourceRef, text: input.text, sourceLabel,
    ...(sourcePublishedAt === undefined ? {} : { sourcePublishedAt })
  })
  const finalSourceRef = packed?.sourceRef ?? sourceRef
  const finalText = packed?.text ?? input.text
  return port.submitCandidate({
    pool: input.pool,
    contentKind: 'text',
    text: finalText,
    ...(nonEmpty(input.title) === undefined ? {} : { title: nonEmpty(input.title)! }),
    sourceKind: 'analysis',
    sourceRef: finalSourceRef,
    sourceLabel,
    ...(sourcePublishedAt === undefined ? {} : { sourcePublishedAt }),
    providerKind: 'agent',
    providerId,
    providerLabel,
    ...(eventAt === undefined ? {} : { eventAt }),
    idempotencyKey: finalSourceRef
  })
}
