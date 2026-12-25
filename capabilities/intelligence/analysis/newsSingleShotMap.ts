import type {
  AnalysisConclusionDirection,
  NewsInterpretationBody
} from '@capabilities/briefing/browser'
import { newsAudienceGroupsEmpty } from '@capabilities/briefing/browser'

import type { NewsSentimentEventKind } from '../schema/newsSentiment'
import type { NewsMagnitude } from '../news-sentiment/newsSentimentMagnitude'
import {
  singleShotAudienceOf,
  singleShotDeepReviewOf,
  trimmedSingleShotText,
  type SingleShotReadingsRead
} from './newsSingleShotOutput'

/**
 * 单次对象 → 既有 `NewsInterpretationBody` 与三段正文（#84，不改下游契约/渲染）。
 *
 * 纯映射：字段名与形状沿用现有契约；模型自报总分/展示分不采用（magnitude 只用
 * `synthesizeMagnitudeOf` 的合成结果）；方向/立场沿用触发事实推导；不新增字段。
 */
export type SingleShotMappedInput = Readonly<{
  value: Readonly<Record<string, unknown>>
  factsText: string
  readings: Extract<SingleShotReadingsRead, { state: 'ok' }>
  magnitude: NewsMagnitude
  score: number
  direction: AnalysisConclusionDirection
  evidenceRefId: string
  asOf: string
  eventKind?: NewsSentimentEventKind
  interestRelevance?: number
  interestTopicsActive: boolean
}>

export type SingleShotMapped = Readonly<{
  paragraphs: Readonly<{ summary: string; change: string; causalChain: string }>
  body: NewsInterpretationBody
  audienceText?: string
  ignoredLetters: readonly string[]
}>

export function directionTextOf(direction: AnalysisConclusionDirection): string {
  return { bullish: '偏多', bearish: '偏空', range: '看不出方向', undecided: '看不出方向', mixed: '方向混合' }[direction]
    ?? '看不出方向'
}

export function mapSingleShotOutput(input: SingleShotMappedInput): SingleShotMapped {
  const { value, factsText, readings, direction } = input
  const market = trimmedSingleShotText(value.market)
  const invalidation = trimmedSingleShotText(value.invalidation)
  const economicImpact = trimmedSingleShotText(value.economicImpact)
  const audience = singleShotAudienceOf(value)
  const deepReview = singleShotDeepReviewOf(value, input.score)
  const causalChain = invalidation.length > 0
    ? `${directionTextOf(direction)}；${invalidation}`
    : directionTextOf(direction)
  const paragraphs = Object.freeze({
    summary: factsText,
    change: readings.changeText,
    causalChain
  })
  const stance = direction === 'bullish' ? 'bullish' : direction === 'bearish' ? 'bearish' : 'neutral'
  const body: NewsInterpretationBody = {
    analysisKind: 'news',
    schemaVersion: 1,
    what: {
      evidenceRefId: input.evidenceRefId,
      actor: '',
      action: factsText,
      whyRelated: market,
      stance
    },
    reading: {
      checks: readings.checks,
      contradiction: readings.contradiction,
      verdict: 'supports'
    },
    outlook: {
      direction,
      mechanism: market,
      watchFor: [],
      ...(invalidation.length === 0 ? {} : { invalidationText: invalidation }),
      ...(economicImpact.length === 0 ? {} : { economicImpactText: economicImpact }),
      invalidation: { refKind: 'instant', at: input.asOf }
    },
    gaps: [],
    ...(deepReview === undefined ? {} : { deepReview }),
    ...(newsAudienceGroupsEmpty(audience.groups) ? {} : { audience: audience.groups }),
    magnitude: {
      ...input.magnitude,
      ...(input.eventKind === undefined ? {} : { eventKind: input.eventKind }),
      ...(input.interestTopicsActive && input.interestRelevance !== undefined
        ? { interestRelevance: input.interestRelevance } : {})
    }
  }
  return {
    paragraphs,
    body,
    ...(audience.audienceText === undefined ? {} : { audienceText: audience.audienceText }),
    ignoredLetters: readings.ignoredLetters
  }
}
