/**
 * 酉鸡盘中复判单次结构化输出（`intradayReview`）的形状契约与纯校验（技术契约 §2.6）。
 *
 * 只查形状与引用存在：四段必填、`readingRefs` 是本次复判快照的 fact 句柄（`factRef`/`f#`）、
 * `standing` 逐只覆盖该版有 24 小时判断的标的（今天不判断的不出现）。
 * 不查措辞、不做内容门禁；不改判断记录、不写「已失效/已不算数」、不出新版本。
 */

import type { IntradayReviewOutput, StandingValue, VerdictInstrument } from '../contracts/verdictRecord'
import { analysisPostCardDefect } from './analysisPostCard'

export const intradayStandingValues = Object.freeze(['holds', 'not-holds', 'unclear'] as const)
export type IntradayStandingValue = StandingValue
export type IntradayReviewInstrument = VerdictInstrument

export type IntradayReviewStanding = Readonly<{ instrument: IntradayReviewInstrument; value: IntradayStandingValue }>

export type IntradayReviewDraft = IntradayReviewOutput

export type IntradayReviewValidationContext = Readonly<{
  /** 该版有 24 小时判断的标的（今天不判断的不在此列）。 */
  instruments: readonly string[]
  /** 模型看到的 fact 句柄 → 快照内部 factId（也接受直接写内部 id）。 */
  factIdByHandle: ReadonlyMap<string, string>
}>

export type IntradayReviewParseResult =
  | Readonly<{ ok: true; value: IntradayReviewDraft }>
  | Readonly<{ ok: false; defect: string }>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const exactKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const actual = Object.keys(value)
  return actual.length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key))
}

const nonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0

function resolveFactId(ref: string, context: IntradayReviewValidationContext): string | undefined {
  if ([...context.factIdByHandle.values()].includes(ref)) return ref
  return context.factIdByHandle.get(ref.trim().toLowerCase())
}

function readingRefList(refs: unknown): refs is readonly string[] {
  return Array.isArray(refs) && refs.every(ref => typeof ref === 'string' && ref.trim().length > 0)
}

export function intradayReviewDefectOf(output: unknown): string | undefined {
  if (!isRecord(output)) return 'shape:intradayReview'
  if (Object.keys(output).some(key => key !== 'intradayReview' && key !== 'postCard')) return 'shape:intradayReview'
  if (!isRecord(output.intradayReview)) return 'shape:intradayReview'
  return analysisPostCardDefect(output.postCard)
}

export function parseIntradayReviewOutput(output: unknown, context: IntradayReviewValidationContext): IntradayReviewParseResult {
  const topDefect = intradayReviewDefectOf(output)
  if (topDefect !== undefined) return { ok: false, defect: topDefect }
  const raw = (output as { intradayReview: Record<string, unknown> }).intradayReview
  if (!exactKeys(raw, ['schemaVersion', 'happened', 'implication', 'standing', 'watchNext'])) {
    return { ok: false, defect: 'shape:intradayReview' }
  }
  if (raw.schemaVersion !== 1) return { ok: false, defect: 'shape:intradayReview.schemaVersion' }

  if (!isRecord(raw.happened) || !exactKeys(raw.happened, ['text', 'readingRefs'])) {
    return { ok: false, defect: 'shape:intradayReview.happened' }
  }
  if (!nonEmptyString(raw.happened.text)) return { ok: false, defect: 'shape:intradayReview.happened' }
  if (!readingRefList(raw.happened.readingRefs) || raw.happened.readingRefs.length === 0) {
    return { ok: false, defect: 'shape:intradayReview.happened' }
  }

  if (!isRecord(raw.implication) || !exactKeys(raw.implication, ['text', 'readingRefs'])) {
    return { ok: false, defect: 'shape:intradayReview.implication' }
  }
  if (!nonEmptyString(raw.implication.text)) return { ok: false, defect: 'shape:intradayReview.implication' }
  if (!readingRefList(raw.implication.readingRefs) || raw.implication.readingRefs.length === 0) {
    return { ok: false, defect: 'shape:intradayReview.implication' }
  }

  if (!Array.isArray(raw.standing) || raw.standing.length !== context.instruments.length) {
    return { ok: false, defect: 'shape:intradayReview.standing' }
  }
  const standing: IntradayReviewStanding[] = []
  const seen = new Set<string>()
  for (const entry of raw.standing) {
    if (!isRecord(entry) || !exactKeys(entry, ['instrument', 'value'])) {
      return { ok: false, defect: 'shape:intradayReview.standing' }
    }
    if (!nonEmptyString(entry.instrument) || !context.instruments.includes(entry.instrument)) {
      return { ok: false, defect: 'shape:intradayReview.standing' }
    }
    if (seen.has(entry.instrument)) return { ok: false, defect: 'shape:intradayReview.standing' }
    if (typeof entry.value !== 'string' || !(intradayStandingValues as readonly string[]).includes(entry.value)) {
      return { ok: false, defect: 'shape:intradayReview.standing' }
    }
    seen.add(entry.instrument)
    standing.push(Object.freeze({ instrument: entry.instrument as IntradayReviewInstrument, value: entry.value as IntradayStandingValue }))
  }
  if (!context.instruments.every(instrument => seen.has(instrument))) {
    return { ok: false, defect: 'shape:intradayReview.standing' }
  }

  if (!isRecord(raw.watchNext) || !exactKeys(raw.watchNext, ['text'])) {
    return { ok: false, defect: 'shape:intradayReview.watchNext' }
  }
  if (!nonEmptyString(raw.watchNext.text)) return { ok: false, defect: 'shape:intradayReview.watchNext' }

  return {
    ok: true,
    value: Object.freeze({
      schemaVersion: 1 as const,
      happened: Object.freeze({ text: raw.happened.text, readingRefs: raw.happened.readingRefs as readonly string[] }),
      implication: Object.freeze({ text: raw.implication.text, readingRefs: raw.implication.readingRefs as readonly string[] }),
      standing,
      watchNext: Object.freeze({ text: raw.watchNext.text })
    })
  }
}

/** 事实核对（不判形状失败）：收集所有无法解析到本次快照的 fact 句柄。 */
export function intradayReviewUnknownReadingRefs(draft: IntradayReviewDraft, context: IntradayReviewValidationContext): readonly string[] {
  const refs = new Set<string>()
  for (const ref of [...draft.happened.readingRefs, ...draft.implication.readingRefs]) {
    if (resolveFactId(ref, context) === undefined) refs.add(ref)
  }
  return [...refs]
}

export function resolveIntradayReviewReferences(draft: IntradayReviewDraft, context: IntradayReviewValidationContext): IntradayReviewDraft {
  const resolveFact = (ref: string): string => resolveFactId(ref, context) ?? ref
  return Object.freeze({
    ...draft,
    happened: Object.freeze({ text: draft.happened.text, readingRefs: draft.happened.readingRefs.map(resolveFact) }),
    implication: Object.freeze({ text: draft.implication.text, readingRefs: draft.implication.readingRefs.map(resolveFact) })
  })
}
