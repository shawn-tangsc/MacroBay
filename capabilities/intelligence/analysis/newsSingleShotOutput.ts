import { parseNewsAudienceGroups, type NewsAudienceGroups } from '@capabilities/briefing/browser'
import type { NewsInterpretationDeepReview } from '@capabilities/briefing/browser'

import { NEWS_SENTIMENT_EVENT_KINDS, type NewsSentimentEventKind } from '../schema/newsSentiment'
import { synthesizeMagnitudeOf, type NewsMagnitude } from '../news-sentiment/newsSentimentMagnitude'
import { meetsDeepReviewScore } from '../news-sentiment/newsSentimentMagnitude'
import type { NewsReadingJudgement, NewsReadingOption } from './newsInterpretationRounds'
import { WEIGHTED_SCORE_ITEMS, type WeightedScoreItem } from './newsWeightedScore'

/**
 * 单次结构化输出的纯解析与形状/出处校验（#84，2026-12-26）。
 *
 * 只查结构与事实出处：JSON 形状、类型、闭集、letter→evidenceRefId 映射；
 * 不做方向词/关键词/句式/字数门禁，不按内容丢段、不截句、不改写。
 */
export const SINGLE_SHOT_SCORE_ITEMS = WEIGHTED_SCORE_ITEMS
export type SingleShotScoreItem = WeightedScoreItem

export type SingleShotParseResult =
  | Readonly<{ ok: true; value: Readonly<Record<string, unknown>> }>
  | Readonly<{ ok: false; reason: 'invalid-json' | 'not-object' }>

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** trim 后允许去掉一层代码围栏，再 JSON.parse；必须是普通对象（非 null/数组）。 */
export function parseSingleShotJson(text: string): SingleShotParseResult {
  let body = text.trim()
  const fence = /^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/iu.exec(body)
  if (fence !== null) body = fence[1]!.trim()
  try {
    const parsed: unknown = JSON.parse(body)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, reason: 'not-object' }
    }
    return { ok: true, value: parsed as Readonly<Record<string, unknown>> }
  } catch {
    return { ok: false, reason: 'invalid-json' }
  }
}

export type SingleShotScoreRead =
  | Readonly<{
    state: 'ok'
    checklist: Readonly<Record<SingleShotScoreItem, number>>
    score: number
    magnitudeValue: number
    magnitude: NewsMagnitude
    eventKind?: NewsSentimentEventKind
    /** 0–10 整数；只有值合法时才给，越界/缺/非整数 → undefined（未判，不补 0）。 */
    interestRelevance?: number
  }>
  | Readonly<{
    state: 'defect'
    container: boolean
    missingItems: readonly SingleShotScoreItem[]
    defects: readonly string[]
  }>

function scoreValueOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 3 ? value : undefined
}

export function readSingleShotScore(value: Readonly<Record<string, unknown>>): SingleShotScoreRead {
  if (!isPlainObject(value.score)) {
    return { state: 'defect', container: true, missingItems: SINGLE_SHOT_SCORE_ITEMS, defects: ['score'] }
  }
  const raw = value.score
  const missing = SINGLE_SHOT_SCORE_ITEMS.filter((item) => scoreValueOf(raw[item]) === undefined)
  if (missing.length > 0) {
    return { state: 'defect', container: false, missingItems: missing, defects: missing.map((item) => `score.${item}`) }
  }
  const checklist = Object.freeze({
    s1: scoreValueOf(raw.s1)!,
    s2: scoreValueOf(raw.s2)!,
    s3: scoreValueOf(raw.s3)!,
    s4: scoreValueOf(raw.s4)!,
    s5: scoreValueOf(raw.s5)!
  })
  const synthesized = synthesizeMagnitudeOf(checklist)
  if (synthesized === undefined) {
    return { state: 'defect', container: false, missingItems: SINGLE_SHOT_SCORE_ITEMS, defects: SINGLE_SHOT_SCORE_ITEMS.map((item) => `score.${item}`) }
  }
  const reasons: Partial<Record<string, string>> = {}
  for (const item of SINGLE_SHOT_SCORE_ITEMS) {
    const reason = raw[`${item}Reason`]
    if (typeof reason === 'string' && reason.trim() !== '') reasons[`${item}Reason`] = reason.trim().slice(0, 80)
  }
  const systemic = typeof raw.systemic === 'boolean' ? raw.systemic : undefined
  const sensitivityRaw = typeof raw.sensitivity === 'string' ? raw.sensitivity.trim().toLowerCase() : undefined
  const sensitivity = sensitivityRaw === 'high' || sensitivityRaw === 'medium' || sensitivityRaw === 'low'
    ? sensitivityRaw : undefined
  const eventKindRaw = typeof raw.eventKind === 'string' ? raw.eventKind.trim().toLowerCase() : undefined
  const eventKind = eventKindRaw !== undefined && (NEWS_SENTIMENT_EVENT_KINDS as readonly string[]).includes(eventKindRaw)
    ? eventKindRaw as NewsSentimentEventKind : undefined
  const interestRaw = raw.interestRelevance
  const interestRelevance = typeof interestRaw === 'number' && Number.isInteger(interestRaw) && interestRaw >= 0 && interestRaw <= 10
    ? interestRaw : undefined
  const magnitude: NewsMagnitude = {
    ...checklist,
    ...reasons,
    ...(systemic === undefined ? {} : { systemic }),
    ...(sensitivity === undefined ? {} : { sensitivity }),
    ...synthesized
  }
  return {
    state: 'ok',
    checklist,
    score: synthesized.score,
    magnitudeValue: synthesized.magnitude,
    magnitude,
    ...(eventKind === undefined ? {} : { eventKind }),
    ...(interestRelevance === undefined ? {} : { interestRelevance })
  }
}

export type SingleShotReadingsRead =
  | Readonly<{
    state: 'ok'
    judgements: readonly NewsReadingJudgement[]
    checks: readonly Readonly<{ evidenceRefId: string; effect: 'supports' | 'contradicts'; statement: string }>[]
    contradiction: boolean
    changeText: string
    ignoredLetters: readonly string[]
  }>
  | Readonly<{ state: 'defect'; container: boolean; defects: readonly string[] }>

/** readings 单条坏只丢该条并记 ignored；整段非数组或有效段为空且无 readingsNote → 缺陷。 */
export function readSingleShotReadings(
  value: Readonly<Record<string, unknown>>,
  options: readonly NewsReadingOption[]
): SingleShotReadingsRead {
  const raw = value.readings
  if (!Array.isArray(raw)) return { state: 'defect', container: true, defects: ['readings'] }
  const byLetter = new Map(options.map((option) => [option.letter, option]))
  const judgements: NewsReadingJudgement[] = []
  const ignored = new Set<string>()
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue
    const letterRaw = typeof entry.letter === 'string' ? entry.letter.trim().toUpperCase() : ''
    const effectRaw = typeof entry.effect === 'string' ? entry.effect.trim().toLowerCase() : ''
    const effect = effectRaw === 'supports' || effectRaw === 'contradicts' ? effectRaw : undefined
    const reason = typeof entry.reason === 'string' ? entry.reason.trim() : ''
    const option = letterRaw === '' ? undefined : byLetter.get(letterRaw)
    if (option !== undefined && effect !== undefined && reason !== '') {
      judgements.push({ letter: letterRaw, evidenceRefId: option.evidenceRefId, effect, reason })
    } else if (letterRaw !== '') {
      ignored.add(letterRaw)
    }
  }
  const readingsNote = typeof value.readingsNote === 'string' && value.readingsNote.trim() !== ''
    ? value.readingsNote.trim() : undefined
  if (judgements.length === 0 && readingsNote === undefined) {
    return { state: 'defect', container: false, defects: ['readings'] }
  }
  const changeText = judgements.length > 0
    ? judgements.map((judgement) => `${judgement.effect === 'contradicts' ? '否证' : '印证'}：${judgement.reason}`).join('；')
    : readingsNote!
  return {
    state: 'ok',
    judgements,
    checks: judgements.map((judgement) => ({
      evidenceRefId: judgement.evidenceRefId,
      effect: judgement.effect,
      statement: judgement.reason
    })),
    contradiction: judgements.some((judgement) => judgement.effect === 'contradicts'),
    changeText,
    ignoredLetters: [...ignored]
  }
}

/** 文本型可缺席字段：非字符串/空 → 空串（不编、不截句、不改写）。 */
export function trimmedSingleShotText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 受众对象 → 既有三小项形状处理（cared 12 字/去尾「的」，三项缺省/「无」记缺席）。 */
export function singleShotAudienceOf(value: unknown): Readonly<{
  groups: NewsAudienceGroups
  audienceText?: string
}> {
  if (!isPlainObject(value) || !isPlainObject(value.audience)) {
    return { groups: Object.freeze({}) as NewsAudienceGroups }
  }
  const audience = value.audience
  const partOf = (key: 'cared' | 'harmed' | 'benefited'): string =>
    typeof audience[key] === 'string' ? audience[key] as string : ''
  const groups = parseNewsAudienceGroups([partOf('cared'), partOf('harmed'), partOf('benefited')].join('|'))
  return { groups, ...(groups.cared === undefined ? {} : { audienceText: groups.cared }) }
}

/** 深评：是否采用只看分数门槛；未达档强制 {transfer:false}，达档缺/坏则缺席。 */
export function singleShotDeepReviewOf(
  value: Readonly<Record<string, unknown>>,
  score: number
): NewsInterpretationDeepReview | undefined {
  if (!meetsDeepReviewScore(score)) return { transfer: false }
  const raw = value.deepReview
  if (!isPlainObject(raw) || typeof raw.transfer !== 'boolean') return undefined
  if (!raw.transfer) return { transfer: false }
  const reason = typeof raw.reason === 'string' ? raw.reason.trim() : ''
  return reason === '' ? { transfer: true } : { transfer: true, reason }
}
