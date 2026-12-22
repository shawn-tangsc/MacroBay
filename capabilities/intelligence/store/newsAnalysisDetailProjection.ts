import type { NewsInterpretationRecord } from '@capabilities/briefing/browser'
import type { MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import { newsWorkLogSummaryOf, type NewsWorkLogJudgement } from '../contracts/newsWorkLogContent'
import { newsReadingLabelOf } from '../analysis/newsReadingLabel'
import { newsMarketLinesOf } from './newsMarketLineSource'
import { newsScoringCompositionOf, type NewsScoringComposition } from './newsScoringComposition'
import { newsDetailExtractedOf, type NewsDetailExtracted } from './newsAnalysisDetailExtras'
import type { NewsMaterials } from './newsMaterialStore'

/**
 * 「申猴 · 新闻分析」两处共用的纯投影（R53 §9.4 WP3）：
 * - 殿抽屉按 runId 的 `newsAnalysisDetailOf`（store/newsAnalysisDetail.ts）；
 * - 本屏按 itemId 的 `readNewsAnalysisForItem`（analysis/newsAnalysisDetailRead.ts）。
 *
 * 只做投影，不判、不猜、不补话、不读界面句子；缺哪块就不带那个键。
 */

/** 快照里一条事实的形状：只取读数核对用得到的几格，其余不关心。 */
export type NewsAnalysisFact = Readonly<{
  evidenceRefId?: unknown
  subject?: unknown
  metric?: unknown
  value?: unknown
  unit?: unknown
  observedAt?: unknown
  sourceLabel?: unknown
}>

/** 判定读口带下来的同一行事实（标题 / 受众 / 市场 / 拆解）；按条读取与殿详情共用。 */
export type NewsAnalysisJudgementSource = NewsWorkLogJudgement & Readonly<{ audience?: string; markets?: readonly string[] }>

/** 量级三字段 + 清单四项（评分库 `scoring_json`）；取不到整块缺席。 */
export type NewsAnalysisMagnitudeSource = Readonly<{
  s1?: number
  s2?: number
  s3?: number
  s4?: number
  s5?: number
  score?: number
  s1Reason?: string
  s2Reason?: string
  s3Reason?: string
  s4Reason?: string
  s5Reason?: string
  magnitude?: number
  systemic?: boolean
  sensitivity?: 'high' | 'medium' | 'low'
}>

/**
 * 不碰数据库的纯投影结果：殿详情与按 itemId 读口共用这一份拼法。
 * `why` 不在这里塞 `audience`：受众只由 `audience` 一处给，殿详情旧形状在外层补回。
 */
export type NewsAnalysisCore = Readonly<{
  line?: string
  sentence?: string
  objectTitle?: string
  interpretation?: NewsInterpretationRecord
  audience?: string
  why?: Readonly<{
    s1?: number
    s2?: number
    s3?: number
    s4?: number
    s5?: number
    score?: number
    s1Reason?: string
    s2Reason?: string
    s3Reason?: string
    s4Reason?: string
    s5Reason?: string
    magnitude?: number
    systemic?: boolean
    sensitivity?: 'high' | 'medium' | 'low'
  }>
  whatText?: string
  transmission?: string
  checks: readonly Readonly<{ effect: 'supports' | 'contradicts' | 'unrelated'; label: string; value: string; observedAt?: string }>[]
  economicImpactText?: string
  invalidationText?: string
  deepReview?: Readonly<{ transfer: boolean; reason?: string }>
  extracted?: NewsDetailExtracted
  scoringComposition?: NewsScoringComposition
}>

export type NewsAnalysisCoreInput = Readonly<{
  payload: Readonly<Record<string, unknown>>
  facts: readonly NewsAnalysisFact[]
  language: 'zh-CN' | 'en-US'
  vocabulary: MarketAnalysisReadableNames
  judgementOf?: (itemId: string) => NewsAnalysisJudgementSource | undefined
  magnitudeOf?: (itemId: string) => NewsAnalysisMagnitudeSource | undefined
  materialsOf?: (itemId: string) => NewsMaterials | undefined
}>

function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

/** 值 + 单位：只做形状换算，不加任何解释性文字。 */
function formatFactValue(value: unknown, unit: unknown): string | undefined {
  const amount = typeof value === 'number' && Number.isFinite(value) ? value : undefined
  if (amount === undefined) return undefined
  const rounded = Math.abs(amount) >= 1000 ? amount.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(Math.round(amount * 100) / 100)
  const suffix = textOf(unit)
  if (suffix === undefined) return rounded
  if (suffix === 'percent') return `${rounded}%`
  return `${rounded} ${suffix}`
}

/**
 * 纯投影：把摘要载荷、这次运行的快照事实与注入的评分读口拼成两屏共用的字段。
 * 不读库、不读句子、不补占位字；缺哪块就不带那个键。
 */
export function newsAnalysisCoreOf(input: NewsAnalysisCoreInput): NewsAnalysisCore {
  const { payload, facts, language, vocabulary } = input
  const interpretation = (payload.newsInterpretation ?? undefined) as NewsInterpretationRecord | undefined
  // 条目 id：解读记录自己带最好；没有解读时从这次运行的证据引用里取（首条 `item-` 前缀那条），
  // 而不是从句子或标题里猜。
  const evidenceItem = Array.isArray(payload.evidenceRefs)
    ? payload.evidenceRefs.find((value): value is string => typeof value === 'string' && value.startsWith('item-'))
    : undefined
  const itemId = interpretation?.itemId ?? evidenceItem
  const materials = itemId === undefined ? undefined : input.materialsOf?.(itemId)
  const scoringComposition = newsScoringCompositionOf(materials, language)
  const judgement = itemId === undefined ? undefined : input.judgementOf?.(itemId)
  // 本地只做翻译后，受众由申猴第 5 问产出（判读记录/素材表），评分库那条 `audience_tag` 不再是来源。
  const audience = textOf(judgement?.audience) ?? textOf(interpretation?.audience?.cared) ?? textOf(materials?.text.audience)

  // 来源顺序与殿行同一个函数：① 这次判读自己写的「影响落在哪」那句 → ② 素材表 market 行 →
  // ③ 判定读口的 markets（老口径）。全缺才整行不画——不拿受众顶上来充当结论。
  const markets = newsMarketLinesOf({
    interpretationMarket: textOf(interpretation?.what?.whyRelated),
    materials,
    judgementMarkets: judgement?.markets
  })
  const line = markets === undefined ? undefined : newsWorkLogSummaryOf({ markets })
  const sentence = textOf((judgement as { valueLine?: unknown } | undefined)?.valueLine)
  // 标题只从判定读口来（中文优先）：没有就是没有，不拿 `conclusion.summary` 这种句子顶。
  const objectTitle = textOf(judgement?.titleZh) ?? textOf(judgement?.title)

  // —— 这次解读本身的两块 ——
  const whatText = textOf(interpretation?.what?.action)
  const transmission = textOf(interpretation?.outlook?.mechanism)
  /**
   * 一条读数只画一行：模型经常把同一条事实说好几遍（真库那条 6 条 checks 只指向 2 个事实），
   * 照抄就会在详情里出现四行一模一样的数。**按事实去重、取第一次出现的那一条判断**；
   * 重复是模型输出的问题，投影不在界面里替它改判。
   */
  const seenRefs = new Set<string>()
  const checks = (interpretation?.reading?.checks ?? []).flatMap(check => {
    if (seenRefs.has(check.evidenceRefId)) return []
    const fact = facts.find(candidate => candidate.evidenceRefId === check.evidenceRefId)
    if (fact === undefined) return []
    const value = formatFactValue(fact.value, fact.unit)
    if (value === undefined) return []
    seenRefs.add(check.evidenceRefId)
    const label = newsReadingLabelOf(
      { subject: textOf(fact.subject) ?? null, metric: textOf(fact.metric) ?? check.evidenceRefId },
      vocabulary
    )
    const observedAt = textOf(fact.observedAt)
    return [{ effect: check.effect, label, value, ...(observedAt === undefined ? {} : { observedAt }) }]
  })

  // —— 量级三字段（评分库 scoring_json）：取不到整块缺席，绝不回落 strength ——
  const grade = itemId === undefined ? undefined : input.magnitudeOf?.(itemId)
  const why = grade === undefined || (
    grade.s1 === undefined && grade.s2 === undefined && grade.s3 === undefined && grade.s4 === undefined &&
    grade.score === undefined && grade.magnitude === undefined && grade.systemic === undefined && grade.sensitivity === undefined
  )
    ? undefined
    : {
        ...(typeof grade.s1 === 'number' ? { s1: grade.s1 } : {}),
        ...(typeof grade.s2 === 'number' ? { s2: grade.s2 } : {}),
        ...(typeof grade.s3 === 'number' ? { s3: grade.s3 } : {}),
        ...(typeof grade.s4 === 'number' ? { s4: grade.s4 } : {}),
        ...(typeof grade.s5 === 'number' ? { s5: grade.s5 } : {}),
        ...(typeof grade.score === 'number' ? { score: grade.score } : {}),
        ...(grade.s1Reason === undefined ? {} : { s1Reason: grade.s1Reason }),
        ...(grade.s2Reason === undefined ? {} : { s2Reason: grade.s2Reason }),
        ...(grade.s3Reason === undefined ? {} : { s3Reason: grade.s3Reason }),
        ...(grade.s4Reason === undefined ? {} : { s4Reason: grade.s4Reason }),
        ...(grade.s5Reason === undefined ? {} : { s5Reason: grade.s5Reason }),
        ...(typeof grade.magnitude === 'number' ? { magnitude: grade.magnitude } : {}),
        ...(typeof grade.systemic === 'boolean' ? { systemic: grade.systemic } : {}),
        ...(grade.sensitivity === undefined ? {} : { sensitivity: grade.sensitivity })
      }
  // —— 什么情况下这个看法会变（只读模型写的作废句；缺席整块不画）——
  const invalidationText = textOf(interpretation?.outlook?.invalidationText)
  const economicImpactText = textOf(interpretation?.outlook?.economicImpactText)
  // —— 已转深评（没转就不出现这块）——
  const deepReviewRaw = interpretation?.deepReview
  const deepReview = deepReviewRaw === undefined
    ? undefined
    : {
        transfer: deepReviewRaw.transfer,
        ...(deepReviewRaw.transfer !== true || textOf(deepReviewRaw.reason) === undefined ? {} : { reason: textOf(deepReviewRaw.reason)! })
      }
  // —— 这条新闻拆出了什么（事件类翻人话 / 实体 / 引句）：来自判定读口带下来的同一行 ——
  const extracted = newsDetailExtractedOf(judgement, language)
  return {
    ...(line === undefined ? {} : { line }),
    ...(sentence === undefined ? {} : { sentence }),
    ...(objectTitle === undefined ? {} : { objectTitle }),
    ...(interpretation === undefined ? {} : { interpretation }),
    ...(audience === undefined ? {} : { audience }),
    ...(why === undefined ? {} : { why }),
    ...(whatText === undefined ? {} : { whatText }),
    ...(transmission === undefined ? {} : { transmission }),
    checks,
    ...(economicImpactText === undefined ? {} : { economicImpactText }),
    ...(invalidationText === undefined ? {} : { invalidationText }),
    ...(deepReview === undefined ? {} : { deepReview }),
    ...(extracted === undefined ? {} : { extracted }),
    ...(scoringComposition === undefined ? {} : { scoringComposition })
  }
}
