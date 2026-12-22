import { useState } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import type { ReactElement } from 'react'

import { newsInterpretationTemplateText } from '../../../contracts/newsInterpretationTemplateText'
import { NewsAnalysisDetailContent, type NewsAnalysisDetailData, type NewsAnalysisDetailText } from './NewsAnalysisDetailContent'

/**
 * 服务层投影到界面数据的窄形状：只列本槽位读取的字段，完整投影仍由产品 store 产出。
 * 结构上与产品 `NewsAnalysisDetail` 兼容，能力 UI 因而不必 import 产品类型。
 */
export type NewsAnalysisDetailProjection = Readonly<{
  verdict?: NewsAnalysisDetailData['verdict']
  object?: NewsAnalysisDetailData['object']
  why?: NewsAnalysisDetailData['why']
  audienceText?: string
  economicImpactText?: string
  extracted?: NewsAnalysisDetailData['extracted']
  whatText?: string
  transmission?: string
  checks?: NewsAnalysisDetailData['checks']
  invalidationText?: string
  deepReview?: NewsAnalysisDetailData['deepReview']
  io?: NewsAnalysisDetailData['io']
  meta?: NewsAnalysisDetailData['meta']
}>

export type NewsAnalysisDetailSlotDetail = Readonly<{
  newsAnalysisDetail?: NewsAnalysisDetailProjection
}>

/**
 * 殿详情里的「申猴 · 新闻分析」插槽（用户 2026-12-12 拍定，v2 于 2026-12-13 按原型重做）。
 *
 * 三条边界：
 * 1. **只做取数与拼装**：`detail.newsAnalysisDetail` 是服务层投影好的对象，这里不判、不猜、不补话；
 * 2. **没有投影就回落默认块**：`newsAnalysisDetail` 缺席、或连结论和对象都没有时返回 `undefined`，
 *    由注册表的默认内容接着画——宁可少画，也不画半页空标题；
 * 3. 折叠态是**这个抽屉自己的本地状态**，不进库、不跨条记忆。
 */

const KEY = 'pages.intelligence.portal.dashboard.workLog.hall'

const textKeys = {
  why: `${KEY}.naWhy`,
  magnitude: `${KEY}.naMagnitude`,
  systemic: `${KEY}.naSystemic`,
  sensitivity: `${KEY}.naSensitivity`,
  ofTen: `${KEY}.naOfTen`,
  yes: `${KEY}.naYes`,
  no: `${KEY}.naNo`,
  high: `${KEY}.naHigh`,
  medium: `${KEY}.naMedium`,
  low: `${KEY}.naLow`,
  transmission: `${KEY}.naTransmission`,
  reads: `${KEY}.naReads`,
  invalidation: `${KEY}.naInvalidation`,
  deepReviewTitle: `${KEY}.naDeepReview`,
  deepReviewYes: `${KEY}.naDeepReviewYes`,
  deepReviewNo: `${KEY}.naDeepReviewNo`,
  qaTitle: `${KEY}.naQaTitle`,
  qaCount: `${KEY}.naQaCount`,
  qaAsk: `${KEY}.naQaAsk`,
  qaAnswer: `${KEY}.naQaAnswer`,
  metaTitle: `${KEY}.naMetaTitle`,
  metaAsOf: `${KEY}.naAsOf`,
  metaFacts: `${KEY}.naFacts`,
  metaEvidence: `${KEY}.naEvidence`,
  metaMissing: `${KEY}.naMissing`,
  metaModel: `${KEY}.naModel`,
  metaCalls: `${KEY}.naCalls`,
  metaUsage: `${KEY}.naUsage`,
  metaInput: `${KEY}.usageInput`,
  metaOutput: `${KEY}.usageOutput`,
  metaCached: `${KEY}.usageCached`,
  metaTrigger: `${KEY}.triggerTitle`,
  audienceTitle: `${KEY}.naAudienceTitle`,
  economicTitle: `${KEY}.naEconomicTitle`,
  extractedTitle: `${KEY}.naExtractedTitle`,
  eventKind: `${KEY}.naEventKind`,
  entities: `${KEY}.naEntities`,
  quotes: `${KEY}.naQuotes`,
  dataTitle: `${KEY}.naDataTitle`,
  caveats: `${KEY}.naCaveats`,
  sources: `${KEY}.naSources`,
  scoringTitle: `${KEY}.naScoringTitle`,
  scoringCount: `${KEY}.naScoringCount`,
  parsedLabel: `${KEY}.naParsedLabel`,
  mismatchLabel: `${KEY}.naMismatchLabel`,
  gateTitle: `${KEY}.naGateTitle`,
  gatePass: `${KEY}.naGatePass`,
  gateFail: `${KEY}.naGateFail`,
  s1: `${KEY}.naS1`,
  s2: `${KEY}.naS2`,
  s3: `${KEY}.naS3`,
  s4: `${KEY}.naS4`,
  s5: `${KEY}.naS5`,
  scoreFormula: `${KEY}.naScoreFormula`,
  triggerSignal: `${KEY}.naTriggerSignal`,
  sepColon: `${KEY}.naSepColon`,
  sepDot: `${KEY}.naSepDot`,
  listSeparator: `${KEY}.naListSeparator`,
  emptyAll: `${KEY}.naEmptyAll`,
  unreadable: `${KEY}.naUnreadable`,
  emptyGroup: `${KEY}.naEmptyGroup`,
  missingField: `${KEY}.naMissingField`,
  severity: `${KEY}.naSeverity`,
  factsUnit: `${KEY}.naCountUnit`,
  evidenceUnit: `${KEY}.naCountUnit`,
  callsUnit: `${KEY}.naTimesUnit`
} as const

type Resolve = (key: string, params?: Record<string, string | number>) => string

export function newsAnalysisDetailTextOf(resolve: Resolve, language: 'zh-CN' | 'en-US'): NewsAnalysisDetailText {
  return {
    why: resolve(textKeys.why),
    magnitude: resolve(textKeys.magnitude),
    systemic: resolve(textKeys.systemic),
    sensitivity: resolve(textKeys.sensitivity),
    ofTen: resolve(textKeys.ofTen),
    yes: resolve(textKeys.yes),
    no: resolve(textKeys.no),
    high: resolve(textKeys.high),
    medium: resolve(textKeys.medium),
    low: resolve(textKeys.low),
    // 「发生了什么」与推送同一份来源（contracts 的五段标题），不在这里另写一个名字。
    what: newsInterpretationTemplateText.sectionTitles[language].what,
    transmission: resolve(textKeys.transmission),
    reads: resolve(textKeys.reads),
    invalidation: resolve(textKeys.invalidation),
    deepReviewTitle: resolve(textKeys.deepReviewTitle),
    deepReviewYes: resolve(textKeys.deepReviewYes),
    deepReviewNo: resolve(textKeys.deepReviewNo),
    qaTitle: resolve(textKeys.qaTitle),
    qaCount: resolve(textKeys.qaCount),
    qaAsk: resolve(textKeys.qaAsk),
    qaAnswer: resolve(textKeys.qaAnswer),
    metaTitle: resolve(textKeys.metaTitle),
    metaAsOf: resolve(textKeys.metaAsOf),
    metaFacts: resolve(textKeys.metaFacts),
    metaEvidence: resolve(textKeys.metaEvidence),
    metaMissing: resolve(textKeys.metaMissing),
    metaModel: resolve(textKeys.metaModel),
    metaCalls: resolve(textKeys.metaCalls),
    metaUsage: resolve(textKeys.metaUsage),
    metaInput: resolve(textKeys.metaInput),
    metaOutput: resolve(textKeys.metaOutput),
    metaCached: resolve(textKeys.metaCached),
    metaTrigger: resolve(textKeys.metaTrigger),
    audienceTitle: resolve(textKeys.audienceTitle),
    economicTitle: resolve(textKeys.economicTitle),
    extractedTitle: resolve(textKeys.extractedTitle),
    eventKind: resolve(textKeys.eventKind),
    entities: resolve(textKeys.entities),
    quotes: resolve(textKeys.quotes),
    dataTitle: resolve(textKeys.dataTitle),
    caveats: resolve(textKeys.caveats),
    sources: resolve(textKeys.sources),
    scoringTitle: resolve(textKeys.scoringTitle),
    scoringCount: resolve(textKeys.scoringCount),
    parsedLabel: resolve(textKeys.parsedLabel),
    mismatchLabel: resolve(textKeys.mismatchLabel),
    gateTitle: resolve(textKeys.gateTitle),
    gatePass: resolve(textKeys.gatePass),
    gateFail: resolve(textKeys.gateFail),
    s1: resolve(textKeys.s1),
    s2: resolve(textKeys.s2),
    s3: resolve(textKeys.s3),
    s4: resolve(textKeys.s4),
    s5: resolve(textKeys.s5),
    scoreFormula: resolve(textKeys.scoreFormula),
    triggerSignal: resolve(textKeys.triggerSignal),
    sepColon: resolve(textKeys.sepColon),
    sepDot: resolve(textKeys.sepDot),
    listSeparator: resolve(textKeys.listSeparator),
    emptyAll: resolve(textKeys.emptyAll),
    unreadable: resolve(textKeys.unreadable),
    emptyGroup: resolve(textKeys.emptyGroup),
    missingField: resolve(textKeys.missingField),
    severity: resolve(textKeys.severity),
    factsUnit: resolve(textKeys.factsUnit),
    evidenceUnit: resolve(textKeys.evidenceUnit),
    callsUnit: resolve(textKeys.callsUnit)
  }
}

/** 标题按设计带「」；投影给的是裸标题，这里只加引号，不改字。 */
function quoted(title: string): string {
  const trimmed = title.trim()
  if (trimmed === '' || trimmed.startsWith('「')) return trimmed
  return `「${trimmed}」`
}

export function newsAnalysisDetailDataOf(detail: NewsAnalysisDetailSlotDetail): NewsAnalysisDetailData | undefined {
  const projected: NewsAnalysisDetailProjection | undefined = detail.newsAnalysisDetail
  // 只吃服务层投影：没有投影、或连结论和对象都没有 → 回落注册表的默认块，不在这里造半页。
  if (projected === undefined) return undefined

  return {
    ...(projected.verdict === undefined ? {} : { verdict: projected.verdict }),
    ...(projected.object === undefined ? {} : { object: { ...projected.object, title: quoted(projected.object.title) } }),
    ...(projected.why === undefined ? {} : { why: projected.why }),
    ...(projected.audienceText === undefined ? {} : { audienceText: projected.audienceText }),
    ...(projected.economicImpactText === undefined ? {} : { economicImpactText: projected.economicImpactText }),
    ...(projected.extracted === undefined ? {} : { extracted: projected.extracted }),
    ...(projected.whatText === undefined ? {} : { whatText: projected.whatText }),
    ...(projected.transmission === undefined ? {} : { transmission: projected.transmission }),
    ...(projected.checks === undefined ? {} : { checks: projected.checks }),
    ...(projected.invalidationText === undefined ? {} : { invalidationText: projected.invalidationText }),
    ...(projected.deepReview === undefined ? {} : { deepReview: projected.deepReview }),
    ...(projected.io === undefined ? {} : { io: projected.io }),
    ...(projected.meta === undefined ? {} : { meta: projected.meta })
  }
}

export function NewsAnalysisDetailSlot(props: Readonly<{
  detail: NewsAnalysisDetailSlotDetail
  resolveText: Resolve
}>): ReactElement | null {
  const language = useShellLanguage() === 'en-US' ? 'en-US' : 'zh-CN'
  const [openFold, setOpenFold] = useState<'qa' | 'meta' | 'data' | 'scoring' | null>(null)
  const data = newsAnalysisDetailDataOf(props.detail)
  if (data === undefined) return null
  return (
    <NewsAnalysisDetailContent
      data={data}
      openFold={openFold}
      resolveText={props.resolveText}
      onToggleFold={(fold) => setOpenFold((current) => (current === fold ? null : fold))}
      text={newsAnalysisDetailTextOf(props.resolveText, language)}
    />
  )
}
