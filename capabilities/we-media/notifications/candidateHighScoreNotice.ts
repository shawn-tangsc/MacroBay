/**
 * §9.48.3/#111 高分候选推手机：通知内容构建（纯函数，句子来自产品通知文案表，代码不写文案字面量）。
 *
 * 只在首次 gate accept 且实际入池后由 candidateToolPorts 异步触发；本模块只做：
 * 阈值 85、池别 bodyVariant、标题/首句截断 ≤120（纯展示不改记录）、来源只取 sourceLabel/providerLabel、
 * why 只取真实初评理由；缺任何一项返回 skip 原因，由调用方记具名日志且不推，不编造。
 */
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import type { CandidatePool } from '../contracts/candidate'

export const CANDIDATE_HIGH_SCORE_THRESHOLD = 85
export const CANDIDATE_HIGH_SCORE_HEADLINE_MAX_CHARS = 120

export type CandidateHighScoreNotificationDraft = Omit<NotificationSubmitRequest, 'eventTypeId' | 'producerId'>

export type CandidateHighScoreNoticeInput = Readonly<{
  candidateId: string
  pool: CandidatePool | string
  score?: number
  title?: string
  text: string
  sourceLabel?: string
  providerLabel?: string
  why?: string
  occurredAt: string
}>

export type CandidateHighScoreNoticeResult =
  | Readonly<{ ok: true; draft: CandidateHighScoreNotificationDraft }>
  | Readonly<{
      ok: false
      reason:
        | 'pool-unavailable'
        | 'score-unavailable'
        | 'below-threshold'
        | 'why-unavailable'
        | 'headline-unavailable'
        | 'source-unavailable'
    }>

function cleanLineOf(raw: string): string {
  return raw
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
    .replace(/^\s{0,3}#{1,6}\s*/gmu, '')
    .replace(/\*\*(.+?)\*\*/gu, '$1')
    .replace(/__(.+?)__/gu, '$1')
    .replace(/^\s{0,3}>\s?/gmu, '')
    .replace(/`+/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

function truncateHeadlineOf(value: string): string | undefined {
  const cleaned = cleanLineOf(value)
  if (cleaned === '') return undefined
  const chars = Array.from(cleaned)
  return chars.length > CANDIDATE_HIGH_SCORE_HEADLINE_MAX_CHARS
    ? `${chars.slice(0, CANDIDATE_HIGH_SCORE_HEADLINE_MAX_CHARS - 1).join('')}…`
    : cleaned
}

/** 标题优先；无标题取正文第一行/首句（去 Markdown/换行、≤120 字，纯展示）。 */
export function candidateHighScoreHeadlineOf(input: Readonly<{ title?: string; text: string }>): string | undefined {
  const title = cleanLineOf(input.title ?? '')
  if (title !== '') return truncateHeadlineOf(title)
  const firstLine = input.text.split(/\r?\n/u).map((line) => cleanLineOf(line)).find((line) => line !== '')
  return firstLine === undefined ? undefined : truncateHeadlineOf(firstLine)
}

/** 来源只取展示名（sourceLabel 优先、否则 providerLabel），绝不拿 sourceRef/URL/候选 id 顶上。 */
export function candidateHighScoreSourceOf(input: Readonly<{ sourceLabel?: string; providerLabel?: string }>): string | undefined {
  const sourceLabel = (input.sourceLabel ?? '').trim()
  if (sourceLabel !== '') return sourceLabel
  const providerLabel = (input.providerLabel ?? '').trim()
  return providerLabel === '' ? undefined : providerLabel
}

export function candidateHighScoreNoticeOf(input: CandidateHighScoreNoticeInput): CandidateHighScoreNoticeResult {
  if (input.pool !== 'material' && input.pool !== 'view') return Object.freeze({ ok: false, reason: 'pool-unavailable' })
  if (typeof input.score !== 'number' || !Number.isFinite(input.score)) {
    return Object.freeze({ ok: false, reason: 'score-unavailable' })
  }
  if (input.score < CANDIDATE_HIGH_SCORE_THRESHOLD) return Object.freeze({ ok: false, reason: 'below-threshold' })
  const why = (input.why ?? '').trim()
  if (why === '') return Object.freeze({ ok: false, reason: 'why-unavailable' })
  const headline = candidateHighScoreHeadlineOf({
    ...(input.title === undefined ? {} : { title: input.title }),
    text: input.text
  })
  if (headline === undefined) return Object.freeze({ ok: false, reason: 'headline-unavailable' })
  const source = candidateHighScoreSourceOf({
    ...(input.sourceLabel === undefined ? {} : { sourceLabel: input.sourceLabel }),
    ...(input.providerLabel === undefined ? {} : { providerLabel: input.providerLabel })
  })
  if (source === undefined) return Object.freeze({ ok: false, reason: 'source-unavailable' })
  const draft: CandidateHighScoreNotificationDraft = {
    dedupeVars: { builder: 'template', vars: { candidateId: input.candidateId } },
    bodyVariant: input.pool,
    bodyParams: {
      score: String(input.score),
      headline,
      source,
      why
    },
    actions: [],
    occurredAt: input.occurredAt
  }
  return Object.freeze({ ok: true, draft: Object.freeze(draft) })
}
