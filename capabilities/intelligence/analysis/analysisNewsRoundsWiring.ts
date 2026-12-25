import type { AnalysisRun } from '@capabilities/briefing/browser'
import type { EvidenceSnapshot } from '@capabilities/briefing/browser'
import type { MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import { beginAnalysisToolLedger, endAnalysisToolLedger } from '@platform/ai/agent/capabilities/runtime'
import { beginAnalysisRun, endAnalysisRun } from '@platform/ai/agent/capabilities/runtime'
import { newsSourceLabelOf } from './analysisNewsIdentityLine'
import { newsAuthorAllowedToolsOfRun } from './analysisAllowedTools'
import {
  runNewsInterpretationRounds,
  type NewsMacroReleaseLookup,
  type NewsRoundInvokeText
} from './newsInterpretationRoundsRun'
import type { NewsReadingHistoryLookup } from './newsReadingBaseline'
import type { NewsHistoryLookup } from './newsHistoryBm25'
import type { NewsInterestProfile } from '../store/newsInterestProfileStore'
import { analysisToolBudgetPolicy } from '@platform/ai/analysis-run'
import type { SourceCatalogReader } from '@capabilities/data-sources'

/**
 * 编排器把新闻运行接到单次结构化判读的那一小段（#84，2026-12-26）：
 * 判据不在这一层——怎么问、怎么解析/修复/映射都在 `newsInterpretationRoundsRun`。
 *
 * 触发条件只有一条：这条运行是 `news` 线，且作者提供了纯文本调用面（`invokeText`）。
 * 没有就返回 `undefined`，编排器照旧走原来的结构化路径（历史回放、产品侧作者）。
 */
export type NewsRoundsWiring = Readonly<{
  ok: true
  /** 直接交给 persist 的三段（已由代码拼好，含身份行）。 */
  paragraphs: Readonly<{ summary: string; change: string; causalChain: string }>
  body: unknown
  audienceText?: string
  /** 成品五段（代码按模板渲染好的那一份）：work 表按它落 `paragraphs_json`。 */
  renderedText: string
  /** 这次运行实际用了几次 `invokeText`（正常 1、一次形状修复后 2）。 */
  calls: number
}> | Readonly<{ ok: false; errorCode: string; detailCode?: string }>

/** 会话车道（§H）：把一次工作整段交出去，同会话串行、跨会话并行。 */
type LaneRunner = <T>(workKey: string, task: () => Promise<T>) => Promise<T>

export async function newsRoundsWiringOf(input: Readonly<{
  run: Pick<AnalysisRun, 'id' | 'analysisKind'> & Readonly<{ assignedAuthorAgentId?: string | null }>
  catalog: SourceCatalogReader
  authorInvocation: unknown
  /** 编排器已经握住这条会话的车道：这里不再二次排队（同一车道重入会被拒）。 */
  holdsConversationLane?: boolean
  snapshot: EvidenceSnapshot & { trigger?: Readonly<{ factId?: string }> }
  proseLanguage?: 'zh-CN' | 'en-US'
  timeoutMs: number
  signal?: AbortSignal
  /** 上一期的历史库读口：运行时创建一次、由装配根随 deps 传下来（缺席＝只在快照里找同期观测）。 */
  readingHistory?: NewsReadingHistoryLookup
  /** 评分阶段判出的事件类（`event_kind`）：时效线的放宽判断只用它，不再问一次模型。 */
  eventKind?: string
  /** 第一问判出的 `event_kind` 回写（S4）：写回 `news_sentiment`，让后续读取拿到真类。 */
  recordNewsEventKind?: (itemId: string, eventKind: import('../schema/newsSentiment').NewsSentimentEventKind | undefined) => void
  /** 候选新闻的突发交接写侧（A6–A9）：模型只回字段，代码按门槛写 event 记录与三态。 */
  recordNewsHandoff?: (input: import('./monkeyHandoffWrite').NewsHandoffWriteInput) => Promise<void> | void
  /** 丑牛 event-watch 公开读口 `queryMacroReleases`（跨源同题候选）：缺省＝没有候选，题面要求留空。 */
  queryMacroReleases?: NewsMacroReleaseLookup
  /** 关注画像读口（r57 P1-3）：启用且 topics 非空时第一问多问一行；缺省/空 = 与现状字节一致。 */
  readInterestProfile?: () => NewsInterestProfile
  /** BM25 历史背景检索（r57 P1-2）：只注入判读题面背景区块。 */
  newsHistoryLookup?: NewsHistoryLookup
  /** 本地只做翻译后，申猴要读原文做第一问评分与事实摘取：按 itemId 取正文文本。 */
  readArticleText?: (itemId: string) => string | undefined
  /** 装配注入的合并词表（读数题面用）；缺省只按裸标识符显示。 */
  vocabulary?: MarketAnalysisReadableNames
}>): Promise<NewsRoundsWiring | undefined> {
  if (input.run.analysisKind !== 'news') return undefined
  const invokeText = (input.authorInvocation as { invokeText?: NewsRoundInvokeText } | undefined)?.invokeText
  if (invokeText === undefined) return undefined
  // 生肖作者自带车道；产品侧作者没有会话可串，照旧直接跑。
  const runInLane = input.holdsConversationLane === true
    ? undefined
    : (input.authorInvocation as { runInConversationLane?: LaneRunner } | undefined)?.runInConversationLane
  const facts = input.snapshot.facts ?? []
  const triggerFact = facts.find(fact => fact.factId === input.snapshot.trigger?.factId)
  // 发布时刻：事件时间取不到时当上限。证据引用里那条最准（就是这条新闻的发布时刻），
  // 取不到才退到触发事实的观测时刻——两样都没有就不带，判据那边按「未知」处理。
  const publishedAt = (input.snapshot.evidenceRefs ?? []).find(ref => ref.evidenceRefId === input.snapshot.trigger?.evidenceRefId)?.publishedAt
    ?? (typeof triggerFact?.observedAt === 'string' ? triggerFact.observedAt : undefined)
  const triggerItemId = input.snapshot.trigger?.itemId
  const articleText = triggerItemId === undefined ? undefined : input.readArticleText?.(triggerItemId)
  /**
   * 整条多问链是一段不可打断的工作（§H）：**先在车道上排到位置，再开账、再换 part、再问**。
   * 账本与换 part 的登记都是进程级的，排队期间提前 `begin` 会覆盖正在跑的那一单。
   */
  const runWork = async (): Promise<Awaited<ReturnType<typeof runNewsInterpretationRounds>>> => {
    /**
     * 工具预算的硬挡（用户 2026-12-12）：走我们 MCP 的那些工具按这次运行记账，第 4 次直接拒。
     * 账本只覆盖「这一跑」——`finally` 一定撤，失败/超时也不留一本脏账给下一单。
     * 预算数字仍只在 `analysisToolBudgetPolicy` 一处，平台侧只收参数、不复制 3/2/1。
     */
    /**
     * 2026-12-25 用户：预算账不能是全局闸——MCP 共享连接拿不到调用者身份，
     * 所以按本次分析的工具范围开账：只对申猴分析档允许的工具（+ ask_bot/联网）计数与拒绝，
     * 其它 bot 调用的写工具/候选工具一律透传（事后已由 incident 证实会误伤候选重评）。
     */
    beginAnalysisToolLedger({
      runId: input.run.id,
      budget: analysisToolBudgetPolicy,
      allowedTools: newsAuthorAllowedToolsOfRun(input.run)
    })
    // 整条判读链的边界：换 part 只允许在本链开始后、首次模型调用前发生一次，链中途不换。
    // 平台的车道包装也会登记同一 runId（幂等）；这里保留给直接调用 rounds 的路径。
    beginAnalysisRun(input.run.id)
    try {
      return await runNewsInterpretationRounds({
        runId: input.run.id,
        snapshot: input.snapshot,
        invokeText,
        language: input.proseLanguage ?? 'zh-CN',
        ...(typeof triggerFact?.sourceId === 'string' ? { sourceLabel: newsSourceLabelOf(triggerFact.sourceId, input.catalog) } : {}),
        ...(typeof triggerFact?.sourceUrl === 'string' ? { sourceUrl: triggerFact.sourceUrl } : {}),
        timeoutMs: input.timeoutMs,
        ...(input.readingHistory === undefined ? {} : { readingHistory: input.readingHistory }),
        ...(input.eventKind === undefined ? {} : { eventKind: input.eventKind }),
        ...(input.recordNewsEventKind === undefined ? {} : { recordNewsEventKind: input.recordNewsEventKind }),
        ...(input.recordNewsHandoff === undefined ? {} : { recordNewsHandoff: input.recordNewsHandoff }),
        ...(input.queryMacroReleases === undefined ? {} : { queryMacroReleases: input.queryMacroReleases }),
        ...(input.readInterestProfile === undefined ? {} : { readInterestProfile: input.readInterestProfile }),
        ...(input.newsHistoryLookup === undefined ? {} : { newsHistoryLookup: input.newsHistoryLookup }),
        ...(publishedAt === undefined ? {} : { publishedAt }),
        ...(articleText === undefined ? {} : { articleText }),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        ...(input.vocabulary === undefined ? {} : { vocabulary: input.vocabulary })
      })
    } finally {
      endAnalysisRun(input.run.id)
      endAnalysisToolLedger(input.run.id)
    }
  }
  const rounds = runInLane === undefined
    ? await runWork()
    : await runInLane(input.run.id, runWork)
  if (!rounds.ok) {
    return { ok: false, errorCode: rounds.errorCode, ...(rounds.detailCode === undefined ? {} : { detailCode: rounds.detailCode }) }
  }
  return {
    ok: true, paragraphs: rounds.paragraphs, body: rounds.body, calls: rounds.calls,
    // 工作记录里的正文仍是「判断段」（方向 + 会错的条件）；`mechanism` 已经改成只放传导，不能再取它。
    renderedText: rounds.paragraphs.causalChain,
    ...(rounds.audienceText === undefined ? {} : { audienceText: rounds.audienceText })
  }
}

/** 存 work 记录的那两个入口（舆情 0201b88b8 提供）：只调，不碰 SQL。 */
export type MonkeyWorkSink = Readonly<{
  publish: (work: never) => void
  fail: (input: never) => void
}>

/**
/**
 * 发布成功后写一行（一次触发一行）。**写 work 失败不许影响发布**：只留一行日志，
 * 读者拿到的正文照发——这条记录是给复盘用的，不能反过来当发行的门。
 */
export function publishMonkeyWork(sink: MonkeyWorkSink | undefined, input: Readonly<{
  run: Readonly<{ id: string; triggerKey: string; queuedAt: string; startedAt: string | null }>
  itemId: string; asOf: string; now: string; rounds: Readonly<{ renderedText: string; audienceText?: string; calls: number }>
}>): void {
  if (sink === undefined) return
  try {
    sink.publish({
      workId: `mw-${input.run.id}`, runId: input.run.id,
      trigger: input.run.triggerKey === 'news.manual' ? 'manual' : 'auto',
      itemId: input.itemId, asOf: input.asOf, queuedAt: input.run.queuedAt,
      ...(input.run.startedAt === null ? {} : { startedAt: input.run.startedAt }),
      finishedAt: input.now, factState: 'absent', readsState: 'absent',
      paragraphsJson: JSON.stringify({ text: input.rounds.renderedText }), paragraphsState: 'published',
      ...(input.rounds.audienceText === undefined ? {} : { audienceTag: input.rounds.audienceText }),
      status: 'published', modelCalls: input.rounds.calls
    } as never)
  } catch (error) {
    console.log(JSON.stringify({ marker: 'MI_MONKEY_WORK_WRITE_FAILED', runId: input.run.id, stage: 'publish', message: error instanceof Error ? error.message : String(error) }))
  }
}

/** 运行失败：只写 `failed + failure_code`，正文留空、`paragraphs_state=no-output`。 */
export function failMonkeyWork(sink: MonkeyWorkSink | undefined, input: Readonly<{
  run: Readonly<{ id: string; triggerKey: string }>
  itemId: string; failureCode: string; now: string
}>): void {
  if (sink === undefined) return
  try {
    sink.fail({
      workId: `mw-${input.run.id}`, runId: input.run.id,
      trigger: input.run.triggerKey === 'news.manual' ? 'manual' : 'auto',
      itemId: input.itemId, failureCode: input.failureCode, finishedAt: input.now
    } as never)
  } catch (error) {
    console.log(JSON.stringify({ marker: 'MI_MONKEY_WORK_WRITE_FAILED', runId: input.run.id, stage: 'fail', message: error instanceof Error ? error.message : String(error) }))
  }
}
