/**
 * 编排器的依赖形状（行为中性抽离）：它只描述「谁传什么进来」，与编排逻辑无关。
 *
 * 抽出来是为了让 `analysisOrchestrator.ts` 回到文件体积基线以内——那个文件
 * 一度被抬到基线之上，接活动打点会直接撞门禁（只减不增）。
 */

import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { StructuredModelTaskResult } from '@platform/ai/invocation/structuredModelInvocationTypes'
import {
  MARKET_ANALYSIS_ERROR_CODES,
  type AnalysisRun,
  type AnalysisSummary,
  type EvidenceSnapshot,
  type Prediction,
  type TimelineEntry
} from '../../../contracts/marketAnalysisContracts'
import { analysisProfileTexts } from '../../../contracts/analysisProfileTexts'
import { mapInvocationError, marketAnalysisInvocationPolicy } from './analysisInvocationPolicy'
import type { AnalysisLinePersistDeps } from './analysisLineRegistry'
import { resolveAnalysisProfileForTrigger } from '../../../contracts/analysisProfiles'
import { identityRuleForCheck, newsIdentityRejectionOf, newsIdentityRuleOf, withIdentityInParagraphs, withNewsIdentityLine } from './analysisNewsIdentityRule'
import { defaultPushDiagnostic } from './analysisPushDiagnostics'
import { withFearGreedWork } from './analysisFearGreedWork'
import { resolveAnalysisRunFailureDetail } from './analysisFailureDetail'
import { ensureAnalysisRunSession } from './analysisRunSessionEnsure'
import type { AnalysisManualFailure } from './analysisManualFailureNotifier'
import { analysisUpstreamRetryPolicy, decideUpstreamRetry, waitForRetry } from './analysisUpstreamRetry'
import { formatUnsafeOutputRedaction } from './analysisOutputValidator'
import type { AnalysisSessionInput } from './analysisModelPrompt'
import { lineFor, type AnalysisLineContext, type AnalysisLineValidationResult } from './analysisLineRegistry'
import { sessionBriefForTriggerKey } from './analysisSessionContext'
import { slotInstantAtOrBefore } from './analysisSlotCoverage'
import type { SignificanceSignal } from './significanceChangeMatcher'
import { frozenEvidenceForRun } from './analysisFrozenEvidence'
import { repairMessage } from './analysisModelRepair'
import { resolveAnalysisNewsAnchor } from './analysisNewsAnchor'
import { resolveModelForRunGate } from './analysisRunModelResolution'
import { createRunTermination, type AnalysisOrchestratorResult } from './analysisRunTermination'
import type { AnalysisFailureNoticeDecision } from './analysisFailureNotices'
import type { AnalysisOrchestratorRepository } from './analysisOrchestratorRepository'
import { dshAnalysisAuthorFor } from './analysisDshAuthors'
import { dshAnalysisRoleForTrigger } from '../../../contracts/analysisDshRoles'
import { buildSessionOpenActionMessages } from './analysisSessionPlanPrompt'
import { runSessionPlanRound, sessionPlanGap } from './analysisSessionPlanRound'
import { previousSessionOf } from './analysisPreviousSession'
import { dialogueFailureCodeOf, dialogueFailureDetailCodeOf, runSessionOpenDialogueForRun, type SessionDialogueExecutionInput } from './analysisSessionDialogueExecution'
import { dialogueRecordOf } from './analysisSessionDialogueRecord'
import { newsRoundsWiringOf } from './analysisNewsRoundsWiring'
import { dialogueTriggerInputsOf } from './analysisDialogueTriggerInputs'
import { sessionProfileIdOf, sessionProfileOf } from './analysisSessionProfiles'
import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'


export type AnalysisOrchestratorDeps = Readonly<{
  repository: AnalysisOrchestratorRepository
  structuredModelInvocation: Pick<StructuredModelInvocationService, 'invoke'>
  /**
   * 「谁来写这一次」（可选覆盖）：命中已切模块时返回该生肖 bot 的作者（DSH）。
   * 不传时按 `analysisDshAuthors` 的进程级登记查；两处都没有就仍走产品侧作者。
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
  /**
   * One conversation per run, created once the run is claimed and before the first model call — so a
   * run that fails still has a conversation the reader can open to find the archived prompt.
   */
  ensureRunSession?: (input: Readonly<{ runId: string; queuedAt: string }>) => Promise<string | undefined>
  /** The summary, appended after the run published. Never the prompt or the model's answer. */
  appendRunSummary?: (input: Readonly<{ runId: string; summary: string }>) => Promise<void>
  /** 辰龙那档：结论落库之后往殿里写一条指针（`recordDragonHallEntry` 已兜住写失败）。 */
  recordDragonHall?: (input: Readonly<{ run: Readonly<{ id: string; eventGroupId: string; triggerKey: string; triggerEventKey?: string | null; retryOfRunId?: string | null; attempt?: number; queuedAt: string }>; summary: Readonly<{ id: string }> }>) => void
  /** 新闻线：判读落库之后的深评选题包转出（舆情·清理 那一侧）；缺省＝不转。 */
  recordNewsDeepReview?: AnalysisLinePersistDeps['recordNewsDeepReview']
  /** 判读素材行写入口（素材表归评分侧建）；缺省＝不写，写失败只记诊断。 */
  recordNewsMaterials?: AnalysisLinePersistDeps['recordNewsMaterials']
  /**
   * N12：分析结论推送。**只在信号唤起的那一次**提交（手动、日报那次都不发），且只有一个提交点——
   * 成功写入记录之后。判定与请求构造在 `analysisConclusionNotifier`，这里只负责"什么时候"。
   */
  notifyAnalysisConclusion?: (notice: import('./analysisConclusionNotifier').AnalysisConclusionNotice) => Promise<import('./analysisConclusionNotifier').AnalysisConclusionPushOutcome | void>
  /**
   * 判读推送的门槛输入（用户 2026-12-13）：评分侧 GDELT 三字段的**只读读口**。
   * 库实例由装配根传进读口（`readNewsMagnitudeOf(store, {eventGroupId, itemId})`），这里只转手；
   * 缺省＝不知道，判读按不推处理并留诊断，绝不拿已作废的 strength 兜底。
   */
  newsPushMagnitudeOf?: import('./analysisLineRegistry').AnalysisLinePersistDeps['newsPushMagnitudeOf']
  /**
   * 舆情档那条新闻的身份（标题/来源/发布时间）。读不到返回 `undefined`——那时提示词不写身份，
   * 校验也不拿它当判据；**不许编一个身份**。
   */
  readTriggeredNews?: (itemId: string) => import('./analysisTriggerNews').AnalysisTriggerNews | undefined
  /**
   * 上一期的历史库读口（用户 2026-12-14 批）：**运行时建一次**、随 deps 传给判读链，判读链自己不开库。
   * 缺省＝只在当次快照里找同期观测（老行为，退回去也不报错）。
   */
  readingHistory?: import('./newsReadingBaseline').NewsReadingHistoryLookup
  /**
   * 这条新闻在评分阶段判出的事件类（`event_kind`）：时效线的放宽判断只用它（policy/enforcement/
   * corporate 是 7 天）。读不到就当未知——那时走默认 72 小时，不猜类别。
   */
  newsEventKindOf?: (itemId: string) => string | undefined
  /** 本地只做翻译后，申猴第一问评分/第 2 问事实要读回正文：按 itemId 取新闻正文文本；缺席则只给标题与摘录。 */
  newsBodyOf?: (itemId: string) => string | undefined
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
  recordRunAuthor?: (runId: string, botId: string) => boolean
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
