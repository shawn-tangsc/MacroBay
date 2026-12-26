/**
 * 编排器的依赖形状（行为中性抽离）：它只描述「谁传什么进来」，与编排逻辑无关。
 *
 * 抽出来是为了让 `analysisRuntime.ts` 回到文件体积基线以内——那个文件
 * 一度被抬到基线之上，接活动打点会直接撞门禁（只减不增）。
 */

import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { StructuredModelTaskResult } from '@platform/ai/invocation/structuredModelInvocationTypes'
import {
  MARKET_ANALYSIS_ERROR_CODES,
  type AgentFact,
  type AnalysisRun,
  type AnalysisSummary,
  type EvidenceSnapshot,
  type Prediction,
  type SnapshotChange,
  type TimelineEntry
} from '@capabilities/briefing/browser'
import { analysisProfileTexts } from '@capabilities/briefing/browser'
import { analysisInvocationPolicy as marketAnalysisInvocationPolicy, mapInvocationError } from '@platform/ai/analysis-run/run/invocationPolicy'
import type { AnalysisLinePersistDeps } from './analysisLines'
import { resolveAnalysisProfileForTrigger } from '@capabilities/briefing/browser'
import { identityRuleForCheck, newsIdentityRejectionOf, newsIdentityRuleOf, withIdentityInParagraphs, withNewsIdentityLine } from '@capabilities/intelligence'
import { defaultPushDiagnostic } from '@platform/ai/analysis-run/run/pushDiagnostics'
import { withFearGreedWork } from '@capabilities/sentiment'
import { resolveAnalysisRunFailureDetail } from '@platform/ai/analysis-run/run/failureDetail'
import type { AnalysisManualFailure } from '@platform/ai/analysis-run/run/manualFailureNotifier'
import { analysisUpstreamRetryPolicy, decideUpstreamRetry, waitForRetry } from '@platform/ai/analysis-run/run/upstreamRetry'
import { formatUnsafeOutputRedaction } from '@capabilities/market-open'
import type { AnalysisSessionInput } from '@platform/ai/analysis-run/contracts/sessionInput'
import { lineOf, type AnalysisLineContext, type AnalysisLineValidationResult } from './analysisLines'
import { sessionBriefForTriggerKey } from '@capabilities/market-open'
import { slotInstantAtOrBefore } from '@capabilities/market-open'
import type { SignificanceSignal } from '@platform/ai/analysis-run/run/significanceChangeMatcher'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { frozenRunEvidenceForRun } from '@platform/ai/analysis-run/freeze/runEvidence'
import { resolveTriggerFocus, type TriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'
import { changeValuesForPrompt } from '@platform/ai/analysis-run/validation/changeValues'
import type { FrozenAnalysisEvidence } from '@capabilities/market-open'
import { isUnchangedSnapshot, printedChangeValuePairs, withSnapshotChange } from '@platform/ai/analysis-run/freeze/snapshotChange'
import { repairMessage } from '@platform/ai/analysis-run/prompt/analysisModelRepair'
import { resolveAnalysisNewsAnchor } from '@capabilities/intelligence'
import { resolveModelForRunGate } from '@platform/ai/analysis-run/run/modelResolution'
import {
  createRunTermination as createPlatformRunTermination,
  type AnalysisOrchestratorResult as PlatformRunResult
} from '@platform/ai/analysis-run/run/termination'
import {
  analysisRunOutcomesOf,
  decideAnalysisFailureNotice,
  type AnalysisFailureNoticeDecision
} from '@platform/ai/analysis-run/run/failureNotices'
import { analysisRunLineOf, isGateExempt, type AnalysisRunLine } from './analysisTriggerSourcePolicy'
export type AnalysisRuntimeResult = PlatformRunResult
import type { AnalysisOrchestratorRepository as PlatformRunRepository } from '@platform/ai/analysis-run/run/orchestratorRepository'

export type AnalysisRuntimeRepository = PlatformRunRepository<
  AnalysisRun,
  EvidenceSnapshot,
  AnalysisSummary,
  Prediction,
  TimelineEntry
>
import { analysisAuthorFor } from '@platform/ai/analysis-run/run/authors'
import { analysisRoleForTrigger } from './analysisRoleBindings'
import { buildSessionOpenActionMessages } from '@capabilities/market-open'
import { runSessionPlanRound, sessionPlanGap } from '@capabilities/market-open'
import { previousSessionOf } from '@capabilities/market-open'
import { dialogueFailureCodeOf, dialogueFailureDetailCodeOf, runSessionOpenDialogueForRun, type SessionDialogueExecutionInput } from './analysisSessionDialogueExecution'
import { dialogueRecordOf } from './analysisSessionDialogueRecord'
import { newsRoundsWiringOf } from '@capabilities/intelligence'
import { sessionProfileIdOf, sessionProfileOf } from './analysisRoleBindings'
import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'


export type AnalysisRuntimeDeps = Readonly<{
  /** 合并后的分析词表：由产品装配注入，能力包不静态持有整表。 */
  vocabulary: import('@capabilities/shared-contracts').MarketAnalysisReadableNames
  repository: AnalysisRuntimeRepository
  /**
   * 「谁来写这一次」（可选覆盖）：命中已切模块时返回该生肖 bot 的作者（DSH）。
   * 不传时按 `analysisDshAuthors` 的进程级登记查；两处都没有就返回 undefined，
   * 引擎按 `analysis-author-not-registered` 失败，**不再回退直连模型供应商**。
   */
  authorInvocationFor?: (run: Readonly<{ triggerKey?: string; moduleId?: string | null }>) =>
    Pick<StructuredModelInvocationService, 'invoke'> | undefined
  now: () => string
  /** 读者时区：本次运行服务的开盘按它换算。 */
  timeZone: () => string
  idFactory: () => string
  /**
   * 正文语言在**提交时**读取：读者切换语言后，后续运行按新语言写，已发布结论保持原样。
   * 缺省（headless / 测试）按契约原语言处理。
   */
  getLanguage?: () => Promise<import('@platform/settings/schema/appSettings').AppLanguage>
  /**
   * 0′ notice for a failure the reader asked for.
   *
   * The reader pressed the button and is watching: this attempt always gets an answer. Only the
   * attempt itself is notified (dedupe key is the run id), and a submission that fails must not
   * change the run's outcome — the notifier swallows its own errors.
   */
  notifyManualFailure?: (input: Omit<AnalysisManualFailure, 'language'>) => Promise<void>
  /**
   * The three throttled notices (repeated failure / abandoned / recovered). Optional so the tests and
   * any caller without the notification runtime keep working; the decision itself lives in
   * `analysisFailureNotices`, not here.
   */
  notifyAnalysisNotice?: (input: Readonly<{ decision: AnalysisFailureNoticeDecision; occurredAt: string }>) => Promise<void>
  /** 辰龙那档：结论落库之后往殿里写一条指针（`recordDragonHallEntry` 已兜住写失败）。 */
  recordDragonHall?: (input: Readonly<{ run: Readonly<{ id: string; eventGroupId: string; triggerKey: string; triggerEventKey?: string | null; retryOfRunId?: string | null; attempt?: number; queuedAt: string }>; summary: Readonly<{ id: string }> }>) => void
  /** §9.45：分析成功落库后，摘要带 postCard 时调用的可选写口（无 postCard 不调用；失败只日志）。 */
  recordAnalysisPostCard?: AnalysisLinePersistDeps['recordAnalysisPostCard']
  /** 新闻线：判读落库之后的深评选题包转出（舆情·清理 那一侧）；缺省＝不转。 */
  recordNewsDeepReview?: AnalysisLinePersistDeps['recordNewsDeepReview']
  /** 判读素材行写入口（素材表归评分侧建）；缺省＝不写，写失败只记诊断。 */
  recordNewsMaterials?: AnalysisLinePersistDeps['recordNewsMaterials']
  /** 新闻线的桌面到达提醒：素材写成功后调用，读口与提交在装配侧（2026-12-19 行为修复）。 */
  notifyNewsArrivalFromMaterials?: AnalysisLinePersistDeps['notifyNewsArrivalFromMaterials']
  /**
   * N12：分析结论推送。**只在信号唤起的那一次**提交（手动、日报那次都不发），且只有一个提交点——
   * 成功写入记录之后。判定与请求构造在 `analysisConclusionNotifier`，这里只负责"什么时候"。
   */
  notifyAnalysisConclusion?: (notice: import('@capabilities/briefing').AnalysisConclusionNotice) => Promise<import('@capabilities/briefing').AnalysisConclusionPushOutcome | void>
  /**
   * 判读推送的门槛输入（用户 2026-12-13）：评分侧 GDELT 三字段的**只读读口**。
   * 库实例由装配根传进读口（`readNewsMagnitudeOf(store, {eventGroupId, itemId})`），这里只转手；
   * 缺省＝不知道，判读按不推处理并留诊断，绝不拿已作废的 strength 兜底。
   */
  newsPushMagnitudeOf?: import('./analysisLines').AnalysisLinePersistDeps['newsPushMagnitudeOf']
  /**
   * 舆情档那条新闻的身份（标题/来源/发布时间）。读不到返回 `undefined`——那时提示词不写身份，
   * 校验也不拿它当判据；**不许编一个身份**。
   */
  readTriggeredNews?: (itemId: string) => import('@capabilities/intelligence').AnalysisTriggerNews | undefined
  /**
   * 上一期的历史库读口（用户 2026-12-14 批）：**运行时建一次**、随 deps 传给判读链，判读链自己不开库。
   * 缺省＝只在当次快照里找同期观测（老行为，退回去也不报错）。
   */
  readingHistory?: import('@capabilities/intelligence').NewsReadingHistoryLookup
  /**
   * 这条新闻在评分阶段判出的事件类（`event_kind`）：时效线的放宽判断只用它（policy/enforcement/
   * corporate 是 7 天）。读不到就当未知——那时走默认 72 小时，不猜类别。
   */
  newsEventKindOf?: (itemId: string) => string | undefined
  /**
   * 申猴第一问的 13 类事件类回写（S4，2026-12-24）：把本次判出的 `event_kind` 落回
   * `news_sentiment`，下次读取（时效放宽、候选筛、详情）拿到的才是真类。缺省不写。
   */
  recordNewsEventKind?: (itemId: string, eventKind: import('@capabilities/intelligence').NewsSentimentEventKind | undefined) => void
  /**
   * 申猴第一问判出 13 类后，对候选跑一次突发交接题面，把解析结果交给写侧（A6–A9，2026-12-24）：
   * 代码按门槛写 event 交接记录与三态，模型只回字段。缺省不跑、不写。
   */
  recordNewsHandoff?: (input: import('@capabilities/intelligence').NewsHandoffWriteInput) => Promise<void> | void
  /** 丑牛 event-watch 公开读口 `queryMacroReleases`（跨源同题候选）：缺省＝没有候选，题面要求留空。 */
  queryMacroReleases?: (input: Readonly<{ from: string; to: string; asOf: string; locale?: 'zh' | 'en' }>) => Promise<unknown>
  /** 本地只做翻译后，申猴第一问评分/第 2 问事实要读回正文：按 itemId 取新闻正文文本；缺席则只给标题与摘录。 */
  newsBodyOf?: (itemId: string) => string | undefined
  /** 关注画像读口（r57 P1-3）：第一问/推送共用；缺省或 topics 空 = 与现状字节一致。 */
  readInterestProfile?: () => import('@capabilities/intelligence').NewsInterestProfile
  /** BM25 历史背景检索（r57 P1-2）：只注入判读题面背景区块；缺省/无命中不注。 */
  newsHistoryLookup?: import('@capabilities/intelligence').NewsHistoryLookup
  /** 结论推送的留痕出口；缺省写 `MI_ANALYSIS_CONCLUSION_PUSH_*` marker（见 `defaultPushDiagnostic`）。 */
  logPushDiagnostic?: (entry: Readonly<{ marker: string; runId: string; stage: string; reason?: string; error?: string }>) => void
  /**
   * 触发这次运行的信号长什么样（方向与它带的事实）；读不出来就返回空对象——
   * 没有证据说"反了"，推送只会进中心，不叫醒手机。
   */
  /**
   * 启动窗口的就绪门：启动引导阶段探一次 provider 的 `/models`，启动窗口内排队的运行等这一个
   * 标记，不各自探测。只有启动引导装配时注入；缺席（headless / 窄测试）就不等待。
   * **只覆盖启动窗口**，不是网络抖动的通用兜底——门一旦结算（ready / 超时）就不再阻塞。
   */
  networkReadiness?: Readonly<{ wait: () => Promise<'ready' | 'not-ready'> }>
  /**
   * 运行行没带模型（启动恢复补排的旧行）时，调用前解析出「读者选的那个模型」。
   *
   * 只有产品装配时注入：缺席（headless / 窄测试）保留旧行为——按平台默认模型调用，因为没有
   * 读者可问。注入了就**必须**解析出结果才允许调用；解析不出来落 `analysis-provider-not-ready`，
   * 不许把读者没选的供应商叫起来。
   */
  resolveAnalysisModel?: () => Promise<Readonly<{ providerId: string; modelId: string }> | null>
  /**
   * 供应商的地址（用来判「本机/内网」）。产品侧目前没有 provider 记录读口，装配处给不出就只按
   * 供应商分类判——不假装按地址也判过了。
   */
  providerBaseUrlOf?: (providerId: string) => string | undefined
  /**
   * 调用前把打算用的模型写回运行行：失败的那次也要留得下「用的是谁」。
   * 返回是否真的写入了（并发/已终态时可能不写）。
   */
  recordRunModel?: (id: string, model: Readonly<{ providerId: string; modelId: string }>) => boolean
  /** 记下这次是谁写的（DSH 生肖 bot 的真实 bot id）。产品侧作者不写，留空。 */
  recordRunAuthor?: (runId: string, botId: string, sessionId?: string) => boolean
  /**
   * 资金面工作记录（用户 2026-12-09 批的设计）：只记「这次工作做了什么」。
   *
   * **不是闸门**：包在 try 里调用——写记录失败不许影响读者能看的结论，也不许让运行判失败。
   * 只有 `capital` / `capital-quiet` 两档会走到它（实现里自己判档）。
   */
  onCapitalWorkCompleted?: (input: Readonly<{
    runId: string
    profileId: string
    triggerKey: string
    asOf: string
    modelCalls: number
    facts: readonly Readonly<{ metric: string; value: number | null; observedAt?: string }>[]
    narrative?: Readonly<{ direction?: string; confidence?: string }> | null
  }>) => void
  /**
   * 盘口档走五问（用户 17:3x：需要结构化的小问题只在那一问里结构化）。
   * 由装配处显式打开；测试替身不传就仍走原来的一问大 JSON。
   */
  sessionDialogue?: boolean
}>

/** 作者未登记时的终止结果：引擎与运行时共用同一码与明细，绝不回退直连模型。 */
export function authorNotRegisteredFailure(): Readonly<{
  state: 'failed'
  status: 'failed'
  errorCode: typeof MARKET_ANALYSIS_ERROR_CODES.authorNotRegistered
  detail: 'author-not-registered'
}> {
  return Object.freeze({
    state: 'failed',
    status: 'failed',
    errorCode: MARKET_ANALYSIS_ERROR_CODES.authorNotRegistered,
    detail: 'author-not-registered'
  })
}

export type FrozenRunEvidence =
  | Readonly<{
    state: 'ready'
    snapshot: EvidenceSnapshot
    withChange: EvidenceSnapshot & { change: SnapshotChange }
    facts: readonly AgentFact[]
    frozenEvidence: FrozenAnalysisEvidence
    triggerFocus: TriggerFocus
    proseLanguage: AppLanguage | undefined
  }>
  | Readonly<{ state: 'failed'; failureCode: 'analysis-snapshot-changed' | 'analysis-missing-evidence' }>

export async function frozenEvidenceForRun(input: Readonly<{
  vocabulary: import('@capabilities/shared-contracts').MarketAnalysisReadableNames
  run: Readonly<{ snapshotId: string; snapshotHash: string; eventGroupId: string }>
  repository: Readonly<{
    getSnapshot?: (id: string) => EvidenceSnapshot | undefined
    listSnapshots?: (eventGroupId: string) => readonly EvidenceSnapshot[]
  }>
  getLanguage?: () => Promise<AppLanguage> | AppLanguage
}>): Promise<FrozenRunEvidence> {
  const result = await frozenRunEvidenceForRun<EvidenceSnapshot, TriggerFocus>(input, {
    withSnapshotChange: (snapshot, previous) => withSnapshotChange(snapshot, previous),
    changeValuesForPrompt: (change, language) => changeValuesForPrompt(change as SnapshotChange | undefined, language as AppLanguage, {
      isUnchanged: isUnchangedSnapshot,
      printedValuePairs: (value, locale) => printedChangeValuePairs(value, input.vocabulary, locale)
    }),
    resolveTriggerFocus: (snapshot) => resolveTriggerFocus(snapshot)
  })
  if (result.state === 'failed') return result
  return {
    state: 'ready',
    snapshot: result.snapshot,
    withChange: result.withChange,
    facts: result.facts,
    frozenEvidence: {
      facts: result.facts,
      evidenceRefs: result.withChange.evidenceRefs,
      ...(result.frozenEvidence.changeValues === undefined ? {} : { changeValues: result.frozenEvidence.changeValues }),
      ...(result.frozenEvidence.trigger === undefined ? {} : { trigger: result.frozenEvidence.trigger })
    },
    triggerFocus: result.triggerFocus,
    proseLanguage: result.proseLanguage as AppLanguage | undefined
  }
}

export type RunTerminationDeps = Readonly<{
  repository: Readonly<{
    updateRunStatus: (input: { id: string; status: AnalysisRun['status']; completedAt?: string; failureCode?: string; failureDetailCode?: string }) => boolean
    getRun: (id: string) => AnalysisRun | undefined
    listRuns?: () => readonly AnalysisRun[]
  }>
  now: () => string
  notifyManualFailure?: (input: Omit<AnalysisManualFailure, 'language'>) => Promise<void>
  notifyAnalysisNotice?: (input: Readonly<{ decision: AnalysisFailureNoticeDecision; occurredAt: string }>) => Promise<void>
}>

export function createRunTermination(deps: RunTerminationDeps): Readonly<{
  cancel: (id: string) => AnalysisRuntimeResult
  fail: (id: string, status: 'failed' | 'invalid-output', errorCode: string, failureDetailCode?: string) => Promise<AnalysisRuntimeResult>
  announceRunOutcome: (triggerKey: string) => Promise<void>
}> {
  const platform = createPlatformRunTermination({
    repository: deps.repository,
    now: deps.now,
    isGateExempt,
    runLineOf: analysisRunLineOf,
    cancelledCode: MARKET_ANALYSIS_ERROR_CODES.cancelled,
    decideNotice: ({ runs, line }) => decideAnalysisFailureNotice({
      runs: analysisRunOutcomesOf(runs, analysisRunLineOf),
      line: line as AnalysisRunLine
    }),
    ...(deps.notifyManualFailure === undefined
      ? {}
      : {
        notifyManualFailure: (input) => deps.notifyManualFailure!({
          runId: input.runId,
          analysisKind: input.analysisKind as AnalysisRun['analysisKind'],
          failureCode: input.failureCode,
          failureDetailCode: input.failureDetailCode,
          occurredAt: input.occurredAt
        })
      }),
    ...(deps.notifyAnalysisNotice === undefined
      ? {}
      : { notifyAnalysisNotice: (input) => deps.notifyAnalysisNotice!({ decision: input.decision as AnalysisFailureNoticeDecision, occurredAt: input.occurredAt }) })
  })
  const nonFailureTerminalOf = (errorCode: string, detail: string | undefined): 'stale' | 'skipped' | undefined => {
    if (errorCode === MARKET_ANALYSIS_ERROR_CODES.eventStale) return 'stale'
    if (errorCode === MARKET_ANALYSIS_ERROR_CODES.newsScoreBelowThreshold
      && detail !== undefined && /^score=\d+$/u.test(detail)) return 'skipped'
    return undefined
  }
  return Object.freeze({
    cancel: platform.cancel,
    announceRunOutcome: platform.announceRunOutcome,
    fail: async (id, status, errorCode, failureDetailCode) => {
      const detail = failureDetailCode ?? errorCode
      const terminal = nonFailureTerminalOf(errorCode, detail)
      if (terminal === undefined) return platform.fail(id, status, errorCode, failureDetailCode)
      deps.repository.updateRunStatus({
        id, status: terminal, completedAt: deps.now(), failureCode: errorCode, failureDetailCode: detail
      })
      return { status: terminal, errorCode }
    }
  })
}
