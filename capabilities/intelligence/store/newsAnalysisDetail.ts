import type { DatabaseSync } from 'node:sqlite'

import { sourceDisplayNameFor, type SourceCatalogReader } from '@capabilities/data-sources'
import type { MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import { newsWorkLogSummaryOf, type NewsWorkLogJudgement } from '../contracts/newsWorkLogContent'
import type { NewsInterpretationRecord } from '@capabilities/briefing/browser'
import { analysisCallCountOf } from '@platform/agent-hall/read/workLogRunTokens'
import { newsReadingLabelOf } from '../analysis/newsReadingLabel'
import { formatShellInstant } from '@platform/ui/time/shellTimeFormat'
import { newsMarketLinesOf } from './newsMarketLineSource'
import { newsAnalysisIoQuestionsOf, type AnalysisQuestionAnswer } from './newsAnalysisIoReader'
import { newsScoringCompositionOf, type NewsScoringComposition } from './newsScoringComposition'
import { newsDetailExtractedOf, newsDetailTriggerOf, type NewsDetailExtracted, type NewsDetailTrigger, type NewsTriggerRuleNames } from './newsAnalysisDetailExtras'
import type { NewsMaterials } from './newsMaterialStore'

/**
 * 殿抽屉里「申猴 · 新闻分析」那一页要的数据（用户 2026-12-12，Chief 派）。
 *
 * 只做投影：**把库里已有的事实拼成界面吃的那个对象**，不判、不猜、不补话。
 * 四块来源各一处：
 * 1. `verdict`：判定读口（方向 / 强度 / 判定句）+ 这次解读的三段；
 * 2. `whatText` / `transmission` / `checks`：这次运行自己的 `newsInterpretation`；
 * 3. 读数行：`reading.checks[].evidenceRefId` 回这次运行**自己的快照**取事实（人话名/值/时点）；
 * 4. `usage` / `triggerReason`：调用次数与逐次用量、触发原因（人话，永不印内部 id）。
 *
 * 三条硬规矩：**读不到就整块缺席**（不写「暂无」，不拿 0 或空串顶上）；**不读句子**（不解析模型
 * 写的散文，读数行只从结构化事实来）；**同一件事只在一处算**（方向词的拼法用 `newsWorkLogContent`，
 * 人话名用 `newsReadingLabelOf`，别处不再各拼一遍）。
 */

/** 界面那一页的形状（与 `NewsAnalysisDetailContent` 的入参逐字一致；服务层先有，桌面侧按结构吃）。 */
export type NewsAnalysisDetail = Readonly<{
  /**
   * 结论那一行：**与殿行、推送同一份拼法**（`newsWorkLogSummaryOf` = 影响哪些市场 · 谁最关心）。
   * 方向与强度已按用户 2026-12-12 的最新口径退出对外（`29288204e`），这里不另拼一份；
   * 拼不出来就整个字段缺席，不画空行。
   */
  verdict?: Readonly<{ line: string; sentence?: string }>
  /** 对象：那条新闻的标题。拿不到标题就整个字段缺席——**不拿正文句子顶标题**。 */
  object?: Readonly<{ title: string; meta?: string; url?: string }>
  /**
   * 为什么值得分析：GDELT 三字段（量级 N/10、是否系统节点、市场敏感度）+ 谁最关心。
   * 旧「强度 N/5」已于 2026-12-13 整体退役，这里不再有 strength。
   */
  why?: Readonly<{
    /** 清单四项（2026-12-15 起量级的来源，详情页要能逐项列出来）。 */
    s1?: number
    s2?: number
    s3?: number
    s4?: number
    s5?: number
    /** 清单总分 0–30：闸门判据的单位。 */
    score?: number
    /** 每项依据（模型原话）：「为什么是这一项分」。 */
    s1Reason?: string
    s2Reason?: string
    s3Reason?: string
    s4Reason?: string
    s5Reason?: string
    magnitude?: number
    systemic?: boolean
    sensitivity?: 'high' | 'medium' | 'low'
    audience?: string
  }>
  /** 谁最关心：`audience_tag` 原值，单独一块（不再只当结论行里的标签）。 */
  audienceText?: string
  /** 经济影响（第七问）：涉及多少钱 / 影响谁的账本 / 持续多久；模型没写就整块不画。 */
  economicImpactText?: string
  /** 什么情况下这个看法会变：模型写的作废句；没有就整块不画。 */
  invalidationText?: string
  /** 已转深评：没转就不出现这个字段。 */
  deepReview?: Readonly<{ transfer: boolean; reason?: string }>
  /**
   * 这条新闻拆出了什么：事件类（**已翻成人话**）、实体标签、原文引句。
   * 三样都取自评分库同一行；全缺时整个字段缺席（不画空块），翻不过去的类只缺那一项。
   */
  extracted?: NewsDetailExtracted
  /** 这次判读的六问原文（用户点名要看）：每问一行名字 + 模型原文答复。 */
  io?: readonly AnalysisQuestionAnswer[]
  whatText?: string
  transmission?: string
  checks?: readonly Readonly<{ effect: 'supports' | 'contradicts' | 'unrelated'; label: string; value: string; observedAt?: string }>[]
  gaps?: readonly string[]
  /** 评分组成（用户 2026-12-13）：素材表里的解析值 + 三档闸门判定；没有评分素材就整块缺席。 */
  scoringComposition?: NewsScoringComposition
  meta?: Readonly<{
    asOf?: string
    facts?: number
    evidence?: number
    missingDomains?: readonly string[]
    /** 数据警示条数与来源健康条数：只给数量，不给内部清单。 */
    caveats?: number
    sources?: number
    model?: string
    calls?: number
    tokens?: Readonly<{ input?: number; output?: number; cached?: number; calls?: number }>
    /**
     * 触发依据：哪条信号（人话名）/ 严重度 / 当时带的量级。
     * 只读这一行自己的账本证据；手工发起与定时任务没有账本行，于是这三项不出现。
     */
    triggerSignal?: string
    triggerSeverity?: string
    triggerMagnitude?: number
    triggerReason?: string
  }>
}>

type Fact = Readonly<{ evidenceRefId?: unknown; subject?: unknown; metric?: unknown; value?: unknown; unit?: unknown; observedAt?: unknown; sourceLabel?: unknown }>

/** 触发原因的人话（中英各一份）：查不到规则名就用中性那一档，任何情况都不回显触发键。 */
const triggerModeCopy = Object.freeze({
  'zh-CN': Object.freeze({ schedule: '定时任务触发', manual: '手动触发', unnamed: '系统按计划触发' }),
  'en-US': Object.freeze({ schedule: 'Scheduled run', manual: 'Requested manually', unnamed: 'Routine system run' })
} as const)

export function triggerReasonTextOf(triggerKey: string, language: 'zh-CN' | 'en-US', ruleNames: NewsTriggerRuleNames): string {
  const copy = triggerModeCopy[language]
  const names = ruleNames[language]
  const parts = triggerKey.split('.').filter(part => part !== '')
  if (parts[0] === 'signal' && parts.length >= 3) {
    const ruleId = parts.slice(2).join('.')
    return (names.rule as Record<string, string>)[ruleId] ?? names.ruleUnnamed
  }
  if (parts[0] === 'schedule') return copy.schedule
  if (parts[0] === 'manual' || parts[0] === 'news') return copy.manual
  return copy.unnamed
}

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

function factsOf(database: DatabaseSync, snapshotId: string): readonly Fact[] {
  try {
    const row = database.prepare('select facts_json from mi_analysis_snapshots where id=?').get(snapshotId) as { facts_json?: unknown } | undefined
    const raw = row?.facts_json
    if (typeof raw !== 'string') return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as Fact[]) : []
  } catch {
    return []
  }
}

type SnapshotRow = Readonly<{
  asOf?: string
  missingDomains?: readonly string[]
  caveats?: number
  sources?: number
  trigger?: Readonly<{ factId?: string }>
  evidenceRefs: readonly Readonly<{ itemId?: string; sourceId?: string; publishedAt?: string; sourceUrl?: string }>[]
}>

function snapshotRowOf(database: DatabaseSync, snapshotId: string): SnapshotRow | undefined {
  try {
    const row = database
      .prepare('select as_of, missing_domains_json, caveats_json, source_health_json, trigger_json, evidence_refs_json from mi_analysis_snapshots where id=?')
      .get(snapshotId) as Record<string, unknown> | undefined
    if (row === undefined) return undefined
    const list = <T,>(raw: unknown): T[] | undefined => {
      if (typeof raw !== 'string' || raw.trim() === '') return undefined
      try {
        const parsed: unknown = JSON.parse(raw)
        return Array.isArray(parsed) ? (parsed as T[]) : undefined
      } catch {
        return undefined
      }
    }
    const triggerRaw = typeof row.trigger_json === 'string' && row.trigger_json.trim() !== '' ? JSON.parse(row.trigger_json) as Record<string, unknown> : undefined
    return {
      asOf: typeof row.as_of === 'string' ? row.as_of : undefined,
      missingDomains: list<string>(row.missing_domains_json),
      caveats: list<unknown>(row.caveats_json)?.length,
      sources: list<unknown>(row.source_health_json)?.length,
      ...(triggerRaw === undefined ? {} : { trigger: { factId: typeof triggerRaw.factId === 'string' ? triggerRaw.factId : undefined } }),
      evidenceRefs: list<Record<string, unknown>>(row.evidence_refs_json)?.map(ref => ({
        ...(typeof ref.itemId === 'string' ? { itemId: ref.itemId } : {}),
        ...(typeof ref.sourceId === 'string' ? { sourceId: ref.sourceId } : {}),
        ...(typeof ref.publishedAt === 'string' ? { publishedAt: ref.publishedAt } : {}),
        ...(typeof ref.sourceUrl === 'string' ? { sourceUrl: ref.sourceUrl } : {})
      })) ?? []
    }
  } catch {
    return undefined
  }
}

export function newsAnalysisDetailOf(
  database: DatabaseSync,
  runId: string,
  options: Readonly<{
    /** 来源目录读口：对象行来源名由装配注入。 */
    catalog: SourceCatalogReader
    /** 读数人话名用的合并词表：装配注入。 */
    vocabulary: MarketAnalysisReadableNames
    /** 触发规则名表：装配注入（能力包不 import 其它能力的规则名表）。 */
    triggerRuleNames: NewsTriggerRuleNames
    language?: 'zh-CN' | 'en-US'
    /** 读者时区：对象行那枚时刻按它格式化；缺省 UTC。 */
    timeZone?: string
    /**
     * 判定读口（在评分库）：标题、受众（`audience_tag`）、影响哪些市场（若读口给得出）。
     * 不注入就只给正文那几块，`verdict`/`object` 缺席。
     */
    judgementOf?: (itemId: string) => NewsWorkLogJudgement & Readonly<{ audience?: string; markets?: readonly string[] }> | undefined
    /** 量级三字段读口（评分库 `scoring_json`）；取不到就整块缺席，绝不回落 strength。 */
    magnitudeOf?: (itemId: string) => Readonly<{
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
    }> | undefined
    /** 这一行工作记录里的用量（写点已经落下）；没有就缺席。 */
    tokens?: Readonly<{ input?: number; output?: number; cached?: number; calls?: number }>
    /** 按条目读素材（评分组成只从素材字段取）；读不到就整块缺席。 */
    materialsOf?: (itemId: string) => NewsMaterials | undefined
  }>
): NewsAnalysisDetail | undefined {
  const language = options?.language ?? 'zh-CN'
  let run: Record<string, unknown> | undefined
  try {
    run = database.prepare('select trigger_key,snapshot_id,model_id,started_at from mi_analysis_runs where id=?').get(runId) as Record<string, unknown> | undefined
  } catch {
    return undefined
  }
  if (run === undefined) return undefined

  let payload: Record<string, unknown> | undefined
  try {
    const row = database
      .prepare('select payload_json from mi_analysis_summaries where analysis_run_id=? order by version desc limit 1')
      .get(runId) as { payload_json?: unknown } | undefined
    const raw = row?.payload_json
    if (typeof raw === 'string' && raw.trim() !== '') payload = JSON.parse(raw) as Record<string, unknown>
  } catch {
    payload = undefined
  }
  if (payload === undefined) return undefined

  const interpretation = (payload.newsInterpretation ?? undefined) as NewsInterpretationRecord | undefined
  const conclusion = (payload.conclusion ?? undefined) as Record<string, unknown> | undefined
  // 条目 id：解读记录自己带最好；没有解读时从这次运行的证据引用里取（首条 `item-` 前缀那条），
  // 而不是从句子或标题里猜。
  const evidenceItem = Array.isArray(payload.evidenceRefs)
    ? payload.evidenceRefs.find((value): value is string => typeof value === 'string' && value.startsWith('item-'))
    : undefined
  const itemId = interpretation?.itemId ?? evidenceItem
  const materials = itemId === undefined ? undefined : options?.materialsOf?.(itemId)
  const scoringComposition = newsScoringCompositionOf(materials, language)
  const judgement = itemId === undefined ? undefined : options?.judgementOf?.(itemId)
  // 本地只做翻译后，受众由申猴第 5 问产出（判读记录/素材表），评分库那条 `audience_tag` 不再是来源。
  const audience = textOf(judgement?.audience) ?? textOf(interpretation?.audience?.cared) ?? textOf(materials?.text.audience)

  // —— 结论：与殿行同一份拼法，但**只留「影响哪些市场」**：受众已有专块，两处各说一遍是重复。
  // 来源顺序与殿行同一个函数：① 这次判读自己写的「影响落在哪」那句 → ② 素材表 market 行 →
  // ③ 判定读口的 markets（老口径）。全缺才整行不画——不拿受众顶上来充当结论。
  const markets = newsMarketLinesOf({
    interpretationMarket: textOf(interpretation?.what?.whyRelated),
    materials,
    judgementMarkets: judgement?.markets
  })
  const line = markets === undefined ? undefined : newsWorkLogSummaryOf({ markets })
  const sentence = textOf((judgement as { valueLine?: unknown } | undefined)?.valueLine)
  // —— 对象：中文标题优先；没有读口就退回解读里的原文标题 ——
  // 标题只从判定读口来（中文优先）：没有就是没有，不拿 `conclusion.summary` 这种句子顶。
  const objectTitle = textOf(judgement?.titleZh) ?? textOf(judgement?.title)
  if (line === undefined && objectTitle === undefined && interpretation === undefined) return undefined

  // —— 这次解读本身的钱四块 ——
  const whatText = textOf(interpretation?.what?.action)
  const transmission = textOf(interpretation?.outlook?.mechanism)
  const snapshotId = textOf(run.snapshot_id)
  const facts = snapshotId === undefined ? [] : factsOf(database, snapshotId)
  /**
   * 一条读数只画一行：模型经常把同一条事实说好几遍（真库那条 6 条 checks 只指向 2 个事实，
   * 第一处是全部 20 条的形态之一），照抄就会在抽屉里出现四行一模一样的数。
   * **按事实去重、取第一次出现的那一条判断**；重复是模型输出的问题，投影不在界面里替它改判。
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
      options.vocabulary
    )
    const observedAt = textOf(fact.observedAt)
    return [{ effect: check.effect, label, value, ...(observedAt === undefined ? {} : { observedAt }) }]
  })

  // —— 量级三字段（评分库 scoring_json）：取不到整块缺席，绝不回落 strength ——
  const grade = itemId === undefined ? undefined : options?.magnitudeOf?.(itemId)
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
        ...(grade.sensitivity === undefined ? {} : { sensitivity: grade.sensitivity }),
        ...(audience === undefined ? {} : { audience })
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
  // —— 触发依据（信号 / 严重度 / 当时量级）：只读这一行自己的账本证据，不重算 ——
  const trigger = newsDetailTriggerOf(database, runId, language, options.triggerRuleNames)
  // —— 六问原文（一次调用一行；解压失败或没答复的那一问缺席）——
  const io = newsAnalysisIoQuestionsOf(database, runId)
  // —— 快照统计与对象行需要的来源/发布时刻/原文链接 ——
  const snapshot = snapshotId === undefined ? undefined : snapshotRowOf(database, snapshotId)
  const triggerFactId = textOf(snapshot?.trigger?.factId)
  const triggeredRef = triggerFactId === undefined
    ? undefined
    : (snapshot?.evidenceRefs ?? []).find(ref => `triggered-news:${String(ref.itemId ?? '')}` === triggerFactId || `news:${String(ref.itemId ?? '')}` === triggerFactId)
  const sourceLabel = sourceDisplayNameFor(textOf(triggeredRef?.sourceId), language, options.catalog)
  const publishedAt = textOf(triggeredRef?.publishedAt)
  const objectMeta = [sourceLabel, publishedAt === undefined ? undefined : formatShellInstant(publishedAt, { timeZone: options?.timeZone ?? 'UTC' })]
    .filter((value): value is string => value !== undefined).join(' · ')
  const objectUrl = textOf(triggeredRef?.sourceUrl)

  // 调用次数只认真正的行数：0 行是「没记录」，不是「一次都没调」——不写 0。
  const recordedCalls = analysisCallCountOf(database, runId)
  const calls = recordedCalls !== undefined && recordedCalls > 0 ? recordedCalls : undefined
  const triggerReason = triggerReasonTextOf(textOf(run.trigger_key) ?? '', language, options.triggerRuleNames)

  const missingDomains = snapshot?.missingDomains
  const meta = {
    ...(textOf(snapshot?.asOf) === undefined ? {} : { asOf: textOf(snapshot?.asOf)! }),
    ...(snapshot === undefined ? {} : { facts: facts.length, evidence: snapshot.evidenceRefs?.length ?? 0 }),
    ...(missingDomains === undefined || missingDomains.length === 0 ? {} : { missingDomains }),
    ...(snapshot?.caveats === undefined ? {} : { caveats: snapshot.caveats }),
    ...(snapshot?.sources === undefined ? {} : { sources: snapshot.sources }),
    ...(calls === undefined ? {} : { calls }),
    ...(options?.tokens === undefined ? {} : { tokens: options.tokens }),
    ...(textOf(run.model_id) === undefined ? {} : { model: textOf(run.model_id) }),
    ...(trigger?.signal === undefined ? {} : { triggerSignal: trigger.signal }),
    ...(trigger?.severity === undefined ? {} : { triggerSeverity: trigger.severity }),
    ...(trigger?.magnitude === undefined ? {} : { triggerMagnitude: trigger.magnitude }),
    triggerReason
  }
  return {
    ...(line === undefined ? {} : { verdict: { line, ...(sentence === undefined ? {} : { sentence }) } }),
    ...(objectTitle === undefined
      ? {}
      : { object: { title: objectTitle, ...(objectMeta === '' ? {} : { meta: objectMeta }), ...(objectUrl === undefined ? {} : { url: objectUrl }) } }),
    ...(why === undefined ? {} : { why }),
    ...(whatText === undefined ? {} : { whatText }),
    ...(transmission === undefined ? {} : { transmission }),
    ...(checks.length === 0 ? {} : { checks }),
    ...(audience === undefined ? {} : { audienceText: audience }),
    ...(economicImpactText === undefined ? {} : { economicImpactText }),
    ...(invalidationText === undefined ? {} : { invalidationText }),
    ...(deepReview === undefined ? {} : { deepReview }),
    ...(extracted === undefined ? {} : { extracted }),
    ...(io === undefined ? {} : { io }),
    ...(scoringComposition === undefined ? {} : { scoringComposition }),
    // 用量与触发原因同一块（技术元数据折叠里）：有哪样给哪样，触发原因是人话、永远有。
    meta
  }
}
