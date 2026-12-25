import type { AnalysisRun, AnalysisSummary, EvidenceSnapshot, NewsInterpretationParagraphs, TimelineEntry } from '@capabilities/briefing/browser'
import type {
  NewsInterpretationBody, NewsInterpretationRecord
} from '@capabilities/briefing/browser'
import type { SourceCatalogReader } from '@capabilities/data-sources'
import { sourceDisplayNameFor } from '@capabilities/data-sources'
import type { MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import { buildPublishedTimeline as platformBuildPublishedTimeline, makeAnalysisRecordId, repairableRejection } from '@platform/ai/analysis-run'
import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type { NewsLanguage } from '../contracts/newsLanguage'
import type { NewsMaterialRow } from '../contracts/newsMaterialFields'
import type { NewsMagnitude } from '../news-sentiment/newsSentimentMagnitude'
import { readInterestProfileForPipeline } from '../store/newsInterestProfileStore'
import { newsPushGateOf } from './analysisNewsPushGate'
import { newsInterpretationMaterialRowsOf } from './newsInterpretationMaterialRows'
import { newsPushBodyOf, newsTitleOf } from './newsConclusionCopy'
import { buildNewsAnalysisMessages } from './newsAnalysisPrompt'
import { toSummaryParagraphs, validateNewsInterpretation } from './newsValidation'
import { withNewsIdentityLine } from './analysisNewsIdentityRule'

const newsRecordPolicy = Object.freeze({
  summaryIdPrefix: 'mi-as-',
  predictionIdPrefix: 'mi-pr-',
  timelineIdPrefix: 'mi-tl-',
  summarySchemaVersion: 3 as const,
  predictionSchemaVersion: 1 as const,
  timelineSchemaVersion: 1 as const,
  defaultTimelineTitle: '舆情解读',
  horizonMs: {
    '0-15m': 15 * 60_000,
    '15m-2h': 2 * 60 * 60_000,
    '2h-24h': 24 * 60 * 60_000,
    '1d-3d': 3 * 24 * 60 * 60_000
  }
})

export type NewsAnalysisLineOptions = Readonly<{
  catalog: SourceCatalogReader
  vocabulary: MarketAnalysisReadableNames
  sourceAgentIdOfRun: (run: AnalysisRun) => string | undefined
}>

export type NewsAnalysisPersistDeps = Readonly<{
  repository: Readonly<{
    commitSuccessfulAnalysis: (input: Readonly<{
      runId: string
      summary: AnalysisSummary
      timeline?: TimelineEntry
      recordGroupPointer?: boolean
    }>) => void
    latestSummaryVersion?: (eventGroupId: string) => number
    recordPushOutcome?: (value: Readonly<{
      runId: string
      state: 'pushed' | 'skipped' | 'failed'
      reason?: string
      recordedAt: string
    }>) => void
  }>
  snapshot: EvidenceSnapshot
  now: string
  idFactory: () => string
  proseLanguage?: NewsLanguage
  timeZone?: string
  identityLine?: string
  paragraphs?: NewsInterpretationParagraphs
  recordNewsMaterials?: (rows: readonly NewsMaterialRow[]) => boolean | void
  notifyNewsArrivalFromMaterials?: (input: Readonly<{
    itemId: string
    headline: string
    sourceName?: string
    publishedAt: string
    timeZone: string
    now: string
  }>) => Promise<void>
  recordNewsDeepReview?: (input: Readonly<{
    run: AnalysisRun
    summary: AnalysisSummary
    itemId: string
    title?: string
    sourceUrl?: string
    snapshot?: Readonly<{ asOf?: string; factsCount?: number; evidenceCount?: number }>
  }>) => void
  notifyAnalysisConclusion?: (notice: Readonly<{
    runId: string
    triggerKey: string
    cutoff: string
    bucket: string
    moduleId?: string | null
    summary: string
    conclusionDirection: NewsInterpretationBody['outlook']['direction']
    sourceAgentId?: string
    itemId?: string
    occurredAt: string
    bodyByLanguage?: Readonly<Record<'zh-CN' | 'en-US', string>>
  }>) => Promise<Readonly<{ state: 'pushed' } | { state: 'skipped'; reason: string } | { state: 'failed'; reason: string }> | void>
  newsPushMagnitudeOf?: (input: Readonly<{ eventGroupId: string; itemId?: string }>) => NewsMagnitude | undefined
  /** 关注画像读口（r57 P1-3）：只用于新闻推送的关注门槛；缺省/关闭/空 = 与现状一致。 */
  readInterestProfile?: () => import('../store/newsInterestProfileStore').NewsInterestProfile
  logPushDiagnostic?: (entry: Readonly<{ marker: string; runId: string; stage: string; reason?: string; error?: string }>) => void
}>

export type NewsAnalysisLine = Readonly<{
  analysisKind: 'news'
  promptVersion: string
  skillVersion: string
  outputSchemaVersion: 1
  buildMessages: (
    snapshot: EvidenceSnapshot,
    significanceSignals: readonly unknown[],
    session: unknown,
    context: Readonly<{ timeZone: string; proseLanguage?: NewsLanguage; identityLine?: string; vocabulary?: MarketAnalysisReadableNames }>
  ) => StructuredModelMessage[]
  validate: (
    raw: string,
    evidence: Parameters<typeof validateNewsInterpretation>[1],
    focus: unknown,
    context: Readonly<{ timeZone: string; proseLanguage?: NewsLanguage; identityLine?: string }>
  ) => ReturnType<typeof validateNewsInterpretation>
  repairableRejections: ReadonlySet<string>
  persist: (run: AnalysisRun, output: unknown, deps: NewsAnalysisPersistDeps) => Promise<void>
}>

/**
 * 新闻线（R39 C）。
 *
 * 自己的契约（`NewsInterpretation`）、13 条校验与三段式提示词；与市场线共用冻结快照、
 * 运行状态机、单飞、传输重试、通知投递与 IO 用量。
 *
 * 写库副作用与市场线不同：**没有**预测行、时间轴、组当前结论指针、会话摘要——
 * `recordGroupPointer: false` 是必须的：组指针是「这个组当前的市场结论」，`getWorkspaceBinding`
 * 靠它绑工作区。
 *
 * 结论推送在 2026-12-01 接上（产品经理 B′、Chief 第 5 笔）：新闻线落库之后走**同一个**构造器与
 * 同一个 notifier，判据、去重键、档位与市场线一致；不新造判定路径、不重算阈值。
 */
/** 新闻线提示词与技能版本：档位声明（`analysis/hooks.ts`）与运行行写同一份。 */
export const NEWS_ANALYSIS_PROMPT_VERSION = 'news-analysis-v6'
export const NEWS_ANALYSIS_SKILL_VERSION = 'news-analysis-v1'

export function createNewsAnalysisLine(options: NewsAnalysisLineOptions): NewsAnalysisLine {
  const { catalog, vocabulary, sourceAgentIdOfRun } = options
  return Object.freeze({
  analysisKind: 'news',
  // C 的提示词与输出契约都换了，版本跟着走；新闻契约的 schemaVersion 从 1 起，与市场的 3 不是一个序列。
  // v3（2026-12-07）：加「合格判据」（五个问题 + 三条一票否决 + 长度 + 说不出来也要说），
  // 新闻线与热点线共用一份文本；只改提示词，不改校验判据。
  promptVersion: NEWS_ANALYSIS_PROMPT_VERSION,
  skillVersion: NEWS_ANALYSIS_SKILL_VERSION,
  outputSchemaVersion: 1,

  buildMessages(snapshot, significanceSignals, session, context) {
    return buildNewsAnalysisMessages(snapshot, significanceSignals, session, {
      ...context,
      vocabulary: context.vocabulary ?? vocabulary
    })
  },

  validate(raw, evidence, _focus, context) {
    // 新闻线只认自己的 13 条：不跑市场线的方向/情景/背离校验（记录里没有那些块）。
    return validateNewsInterpretation(raw, evidence, {
      catalog,
      timeZone: context.timeZone,
      ...(context.proseLanguage === undefined ? {} : { proseLanguage: context.proseLanguage }),
      ...(context.identityLine === undefined ? {} : { identityLine: context.identityLine })
    })
  },

  repairableRejections: repairableRejection,

  async persist(run, output, deps) {
    const body = output as NewsInterpretationBody
    // 三段只算一次：校验已经把身份行拼进去、随 `deps.paragraphs` 流下来，发布侧原样落库。
    // 在这里重算（再拼一次身份行）就是「拼进去的和校验要的不是同一句」——2026-12-07 那次
    // 运行跑了 15 秒被判 news-identity-prefix-missing，起因就是这条链上有两份。
    const mapped = toSummaryParagraphs(body, deps.proseLanguage ?? 'zh-CN')
    const paragraphs = deps.paragraphs ?? (deps.identityLine === undefined
      ? mapped
      : { ...mapped, summary: withNewsIdentityLine(mapped.summary, deps.identityLine) })
    const summaryText = paragraphs.summary
    // 落库前三段非空：空段会被渲染侧静默丢掉，等于少一段（映射是唯一实现，这里只做关口）。
    // 失败码必须说「没有内容可写」，不是「写库失败」：2026-12-11 的 25 条都记成
    // `analysis-storage-failed`，把排查引向了数据库，真实原因却是第二段被拼成了空串。
    if (!summaryText.trim() || !paragraphs.change.trim() || !paragraphs.causalChain.trim()) {
      const missing = [
        ...(summaryText.trim() ? [] : ['summary']),
        ...(paragraphs.change.trim() ? [] : ['change']),
        ...(paragraphs.causalChain.trim() ? [] : ['causalChain'])
      ].join(',')
      throw new Error(`news-no-output:${missing}`)
    }
    const itemId = deps.snapshot.trigger?.itemId
    if (!itemId) throw new Error('news-interpretation-item-missing')
    const id = makeAnalysisRecordId(newsRecordPolicy.summaryIdPrefix, deps.idFactory())
    const record: NewsInterpretationRecord = {
      ...body,
      id, runId: run.id, itemId, createdAt: deps.now,
      ...(deps.proseLanguage === undefined ? {} : { proseLanguage: deps.proseLanguage })
    }
    // 组指针只记市场摘要；新闻记录按行取最大版本，否则同一条新闻的第二次解读会撞唯一键。
    const version = (deps.repository.latestSummaryVersion?.(run.eventGroupId) ?? 0) + 1
    const summary: AnalysisSummary = {
      id, schemaVersion: 1, analysisKind: 'news', analysisRunId: run.id, eventGroupId: run.eventGroupId, version,
      ...(deps.proseLanguage === undefined ? {} : { proseLanguage: deps.proseLanguage }),
      createdAt: deps.now,
      conclusion: {
        direction: body.outlook.direction,
        summary: summaryText,
        change: paragraphs.change,
        causalChain: paragraphs.causalChain,
        conditions: [], macro: null, evidenceStrength: null, dataGaps: []
      },
      // 市场线的记录字段在新闻记录里没有意义：留空数组，读者与任何市场面都不读它们。
      knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
      scenarios: [], directions: [], nextCatalysts: [], dataCaveats: [],
      evidenceRefs: [...new Set([body.what.evidenceRefId, ...body.reading.checks.map(check => check.evidenceRefId)])],
      newsInterpretation: record
    }
    // 触发这一条新闻在快照里的两件东西：**标题**（行标题要用它，否则殿里只有一句市场线模板）
    // 与**原文链接**（推送要附，读者能点开核对原话）。快照缺它就不编——标题回落线名，链接不印。
    // 事实 id 以快照里的指针为准（`trigger.factId` 是写入时记下的那一处）；老快照没带它时才拼。
    const trigger = deps.snapshot.trigger
    const triggeredFact = trigger === undefined
      ? undefined
      : deps.snapshot.facts.find(fact => fact.factId === (trigger.factId ?? `triggered-news:${trigger.itemId}`))
    // 标题优先用**中文译文**：同一条新闻在快照里可能既有英文触发事实、又有带中文标题的同证据
    // 事实（2026-12-13 截图：有 `title_zh` 却印了英文）。取法一处实现在 `newsConclusionCopy`，
    // 与推送正文共用，避免「殿上一套、手机一套」。
    const newsTitle = newsTitleOf(deps.snapshot)
    const newsUrl = triggeredFact?.sourceUrl
      ?? deps.snapshot.evidenceRefs.find(ref => ref.evidenceRefId === triggeredFact?.evidenceRefId)?.sourceUrl
    // 到达提醒要的是这条新闻的发布时刻（与身份行同一出处：证据引用里的 `publishedAt`；
    // 取不到才退触发事实的观测时刻）。两样都没有就不发——不知道发布时刻就判不了 6 小时新鲜度。
    const publishedAt = deps.snapshot.evidenceRefs.find(ref => ref.evidenceRefId === triggeredFact?.evidenceRefId)?.publishedAt
      ?? (typeof triggeredFact?.observedAt === 'string' ? triggeredFact.observedAt : undefined)
    // 来源名与推送同一份（语言感知；未登记返回 `undefined` → 通知不发，内部 slug 不上屏）。
    const sourceName = typeof triggeredFact?.sourceId === 'string'
      ? sourceDisplayNameFor(triggeredFact.sourceId, deps.proseLanguage ?? 'zh-CN', catalog)
      : undefined
    // 时间轴要写（用户 2026-12-07）：十二生肖殿读的就是时间轴，不写就等于把申猴干的活藏起来。
    // 市场面那三件仍不碰——预测、组当前结论指针、会话摘要（`recordGroupPointer: false`）。
    const timeline = platformBuildPublishedTimeline(run, summary, deps.idFactory, newsRecordPolicy,
      newsTitle === undefined || newsTitle.length === 0 ? '舆情解读' : newsTitle)
    deps.repository.commitSuccessfulAnalysis({ runId: run.id, summary, timeline, recordGroupPointer: false })
    // 素材行（用户 2026-12-13）：按字段存，深评取素材直接 select，不再从整段原文里解析。
    // 写失败只记一行诊断——素材是附加物，不许把一次成功的判读变成失败。
    let materialsWritten = false
    let firstInterpretation = false
    if (deps.recordNewsMaterials !== undefined) {
      try {
        firstInterpretation = deps.recordNewsMaterials(newsInterpretationMaterialRowsOf(record, deps.now)) === true
        materialsWritten = true
      } catch (error) {
        console.log(JSON.stringify({
          marker: 'MI_NEWS_MATERIAL_WRITE_FAILED',
          runId: run.id,
          message: error instanceof Error ? error.message : String(error)
        }))
      }
    }
    /**
     * 桌面到达提醒（2026-12-19 行为修复）：原来的触发点在评分落库、读 `record.impactGrade`，
     * 而那一格没有写入点，提醒恒不触发。现在改在素材真的写下去之后：读口从 `news_material`
     * 取量级（装配侧），这里只交这一条的身份；写失败不发，抛错不影响已经成功的判读。
     */
    if (materialsWritten && firstInterpretation && deps.notifyNewsArrivalFromMaterials !== undefined
      && publishedAt !== undefined && newsTitle !== undefined && newsTitle.length > 0) {
      try {
        await deps.notifyNewsArrivalFromMaterials({
          itemId,
          headline: newsTitle,
          ...(sourceName === undefined ? {} : { sourceName }),
          publishedAt,
          timeZone: deps.timeZone ?? 'UTC',
          now: deps.now
        })
      } catch (error) {
        console.log(JSON.stringify({
          marker: 'MI_NEWS_ARRIVAL_NOTICE_FAILED',
          runId: run.id,
          itemId,
          message: error instanceof Error ? error.message : String(error)
        }))
      }
    }
    // 深评选题包（Chief 2026-12-12）：判读落库之后，申猴判「转深评」就把这条选题打成包交给巳蛇线。
    // 转出是记录的附加物：抛错只留一行诊断，不改这次判读已经成功的事实。
    if (deps.recordNewsDeepReview !== undefined) {
      try {
        deps.recordNewsDeepReview({
          run,
          summary,
          itemId,
          ...(newsTitle === undefined || newsTitle.length === 0 ? {} : { title: newsTitle }),
          ...(newsUrl === undefined ? {} : { sourceUrl: newsUrl }),
          snapshot: {
            asOf: deps.snapshot.asOf,
            factsCount: deps.snapshot.facts.length,
            evidenceCount: deps.snapshot.evidenceRefs.length
          }
        })
      } catch (error) {
        console.log(JSON.stringify({
          marker: 'MI_NEWS_DEEP_REVIEW_TRANSFER_FAILED',
          runId: run.id,
          message: error instanceof Error ? error.message : String(error)
        }))
      }
    }
    /**
     * 推送门槛（用户 2026-12-13）：一条新闻最多一条推送，唯一路径是申猴判读。
     * 自动分析：判据＝`deservesPush(magnitude, sensitivity)`（阈值只在 NEWS_GATE_THRESHOLDS 一处）。
     * 三字段今天还没落进这一条 → **不推 + 一行诊断**；绝不拿已作废的 strength 兜底。
     *
     * 手动按条解读（`news.manual`）**不走这道量级闸**（用户 2026-12-16：手动触发的分析完就推）：
     * 读者自己点名要这一条，量级不够不该把结果吞掉。notifier 自己的去重/日上限/免打扰照旧。
     */
    // 权重评分（2026-12-16）：新判读用申猴第一问自己打出的量级；旧路径/缺省才回落评分库读口。
    // 关注画像读失败不得静默当空画像：Helper 记内部日志，本次按「未启用」处理（不应用相关度门槛）。
    const interestProfile = readInterestProfileForPipeline(deps.readInterestProfile, 'analysis-line')
    const interestGate = interestProfile !== undefined && interestProfile.enabled === true && interestProfile.topics.length > 0
      ? { relevance: body.magnitude?.interestRelevance, threshold: interestProfile.threshold }
      : undefined
    const pushGate = run.triggerKey === 'news.manual'
      ? { push: true as const }
      : newsPushGateOf(
          body.magnitude ?? deps.newsPushMagnitudeOf?.({ eventGroupId: run.eventGroupId, itemId }),
          interestGate
        )
    if (!pushGate.push) {
      deps.logPushDiagnostic?.({
        marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED',
        runId: run.id, stage: 'news-gate', reason: pushGate.reason
      })
      deps.repository.recordPushOutcome?.({ runId: run.id, state: 'skipped', reason: pushGate.reason, recordedAt: deps.now })
      return
    }
    // N12：新闻线落库之后与市场线**同一套**推送（同一个构造器、同一个 notifier）。
    // **去向不看触发入口**（用户 2026-12-07「都统一」）：系统自动跑的和读者点的一样，都推。
    // 保护另有一套，就在 notifier 里（同一故事每天一条、模块每天 30 条、去重、免打扰），
    // 那是闸，不是「手动不推」这种按来源开的豁免——把豁免写在入口上，两条入口就会慢慢长出两套。
    if (deps.notifyAnalysisConclusion === undefined) {
      // 没装通知口 ≠ 没发生：与市场线同一个码（`wiring` / `notifier-not-wired`），
      // 并落一行「这次没推，为什么」——静默 return 就是「查不出来」的来源（2026-12-09）。
      deps.logPushDiagnostic?.({
        marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: run.id, stage: 'wiring', reason: 'notifier-not-wired'
      })
      deps.repository.recordPushOutcome?.({ runId: run.id, state: 'skipped', reason: 'notifier-not-wired', recordedAt: deps.now })
      return
    }
    // 推送正文按**五段模板**渲（用户 2026-12-07 定的最终形状），一处实现：
    // `renderNewsInterpretationText` 也是提示词读的那一份，这里只把代码该填的三项交进去——
    // 真实时刻（读者时区）、来源名、原文链接。段 2/3/4 从这份结构化记录取，不自造句子。
    // 段 1 第二行是**事件发生时间**（新闻里那件事何时发生），不是发布时间——发布时间在原文链接里，
    // 写了等于废话，更不许拿它顶替（用户 2026-12-07 口径）。正文没写就由模板印固定句。
    // 正文（标题、来源、五段、作废条件）只在 `newsConclusionCopy` 算一次：验收时拿真数据
    // 跑的就是同一个函数，不是另写一份演示。
    const pushBodyOf = (language: 'zh-CN' | 'en-US'): string => newsPushBodyOf({
      snapshot: deps.snapshot, body, language, timeZone: deps.timeZone ?? 'UTC', catalog
    })
    const noticeBody = { 'zh-CN': pushBodyOf('zh-CN'), 'en-US': pushBodyOf('en-US') } as const
    try {
      const sourceAgentId = sourceAgentIdOfRun(run)
      const outcome = await deps.notifyAnalysisConclusion({
        runId: run.id,
        triggerKey: run.triggerKey,
        // 去重桶只按**故事**（事件组）：同一条新闻今天被自动跑一次、读者又点一次，是同一件事，
        // 只该响一次手机。写成「原因码 + 组」会让两个入口各占一个桶、同一条新闻推两遍。
        bucket: run.eventGroupId,
        moduleId: run.moduleId ?? null,
        // 谁发的这次运行：手机回复这条推送要落到那个角色（取不到就不传）。
        ...(sourceAgentId === undefined ? {} : { sourceAgentId }),
        // 哪条素材（2026-12-14）：结构化存进通知记录，手机回复时按它取原文，不再认正文那行字。
        itemId,
        cutoff: deps.snapshot.asOf,
        summary: summaryText,
        // 正文交给模板那一份：链接、段序、标题都在里面，这里不再拼一遍。
        bodyByLanguage: noticeBody,

        conclusionDirection: body.outlook.direction,
        occurredAt: deps.now
      })
      // 与市场线同一张表：`pushed` / `skipped + 原因` / `failed + 原因`（2026-12-09）。
      if (outcome !== undefined) {
        deps.repository.recordPushOutcome?.({
          runId: run.id,
          ...(outcome.state === 'pushed' ? { state: 'pushed' as const } : { state: outcome.state, reason: outcome.reason }),
          recordedAt: deps.now
        })
      }
    } catch (error) {
      // 通知是记录的附加物：发不出去不许把一次成功的分析变成失败。
      const reason = error instanceof Error ? `${error.name}:${error.message}` : String(error)
      deps.repository.recordPushOutcome?.({ runId: run.id, state: 'failed', reason, recordedAt: deps.now })
    }
  }
  })
}

/**
 * 来源 id → 读者能读的名字。查不到返回 `undefined`（**不回落成 id**：内部 slug 不上屏）。
 *
 * 出处与新闻列表一致（`getIntelligenceSourceDefinition().displayName`），不另建一张名字表。
 * 注意：注册表里的名字是英文（`Binance Square news`）；中文短名目前只在桌面文案表里，
 * 服务侧读不到——要中文名得往注册表加一个中文短名字段，那是注册表的事，不在本处硬编码。
 */
function sourceNameOf(sourceId: string | undefined, language: 'zh-CN' | 'en-US', catalog: SourceCatalogReader): string | undefined {
  return sourceDisplayNameFor(sourceId, language, catalog)
}
