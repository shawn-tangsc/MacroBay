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
import type { AnalysisLinePersistDeps } from './analysisLineRegistry'
import { resolveAnalysisProfileForTrigger } from '@capabilities/briefing/browser'
import { identityRuleForCheck, newsIdentityRejectionOf, newsIdentityRuleOf, withIdentityInParagraphs, withNewsIdentityLine } from '@capabilities/intelligence'
import { defaultPushDiagnostic } from '@platform/ai/analysis-run/run/pushDiagnostics'
import { withFearGreedWork } from '@capabilities/sentiment'
import { resolveAnalysisRunFailureDetail } from '@platform/ai/analysis-run/run/failureDetail'
import type { AnalysisManualFailure } from '@platform/ai/analysis-run/run/manualFailureNotifier'
import { analysisUpstreamRetryPolicy, decideUpstreamRetry, waitForRetry } from '@platform/ai/analysis-run/run/upstreamRetry'
import { formatUnsafeOutputRedaction } from './analysisOutputValidator'
import type { AnalysisSessionInput } from './analysisModelPrompt'
import { lineFor, type AnalysisLineContext, type AnalysisLineValidationResult } from './analysisLineRegistry'
import { sessionBriefForTriggerKey } from '@capabilities/market-open'
import { slotInstantAtOrBefore } from '@capabilities/market-open'
import type { SignificanceSignal } from './significanceChangeMatcher'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { frozenRunEvidenceForRun } from '@platform/ai/analysis-run/freeze/runEvidence'
import { resolveTriggerFocus, type TriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'
import { changeValuesForPrompt } from '@platform/ai/analysis-run/validation/changeValues'
import type { FrozenAnalysisEvidence } from './analysisOutputValidator'
import { analysisModelVocabulary } from './analysisModelVocabulary'
import { isUnchangedSnapshot, printedChangeValuePairs, withSnapshotChange } from '@platform/ai/analysis-run/freeze/snapshotChange'
import { repairMessage } from '@platform/ai/analysis-run/prompt/analysisModelRepair'
import { resolveAnalysisNewsAnchor } from '@capabilities/intelligence'
import { resolveModelForRunGate } from '@platform/ai/analysis-run/run/modelResolution'
import {
  createRunTermination as createPlatformRunTermination,
  type AnalysisOrchestratorResult
} from '@platform/ai/analysis-run/run/termination'
import {
  analysisRunOutcomesOf,
  decideAnalysisFailureNotice,
  type AnalysisFailureNoticeDecision
} from '@platform/ai/analysis-run/run/failureNotices'
import { analysisRunLineOf, isGateExempt, type AnalysisRunLine } from './analysisTriggerSourcePolicy'
export type { AnalysisOrchestratorResult }
import type { AnalysisOrchestratorRepository as PlatformAnalysisOrchestratorRepository } from '@platform/ai/analysis-run/run/orchestratorRepository'

export type AnalysisOrchestratorRepository = PlatformAnalysisOrchestratorRepository<
  AnalysisRun,
  EvidenceSnapshot,
  AnalysisSummary,
  Prediction,
  TimelineEntry
>
import { dshAnalysisAuthorFor } from '@platform/ai/analysis-run/run/dshAuthors'
import { dshAnalysisRoleForTrigger } from '@products/market-intelligence/service/intelligence/analysis/analysisDshRoles'
import { buildSessionOpenActionMessages } from '@capabilities/market-open'
import { runSessionPlanRound, sessionPlanGap } from '@capabilities/market-open'
import { previousSessionOf } from '@capabilities/market-open'
import { dialogueFailureCodeOf, dialogueFailureDetailCodeOf, runSessionOpenDialogueForRun, type SessionDialogueExecutionInput } from './analysisSessionDialogueExecution'
import { dialogueRecordOf } from './analysisSessionDialogueRecord'
import { newsRoundsWiringOf } from '@capabilities/intelligence'
import { sessionProfileIdOf, sessionProfileOf } from './analysisSessionProfiles'
import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type {
  AnalysisCapabilityHookContribution,
  AnalysisCapabilityHooks,
  AnalysisTriggerInput
} from '@platform/ai/analysis-run/contracts/hooks'
import { mergeAnalysisHookSlots } from '@platform/ai/analysis-run/run/hookRegistry'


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
  /** 辰龙那档：结论落库之后往殿里写一条指针（`recordDragonHallEntry` 已兜住写失败）。 */
  recordDragonHall?: (input: Readonly<{ run: Readonly<{ id: string; eventGroupId: string; triggerKey: string; triggerEventKey?: string | null; retryOfRunId?: string | null; attempt?: number; queuedAt: string }>; summary: Readonly<{ id: string }> }>) => void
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
      printedValuePairs: (value, locale) => printedChangeValuePairs(value, analysisModelVocabulary, locale)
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
  cancel: (id: string) => AnalysisOrchestratorResult
  fail: (id: string, status: 'failed' | 'invalid-output', errorCode: string, failureDetailCode?: string) => Promise<AnalysisOrchestratorResult>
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

/** 各能力分析的 canonical 身份（capabilityId / analysisKind / analysisId）；产品装配按它建基础钩子。 */
export type AnalysisCapabilityIdentity = Readonly<{
  capabilityId: string
  analysisKind: 'market' | 'news'
  analysisId: string
}>

const identityOf = (
  capabilityId: string,
  analysisKind: 'market' | 'news',
  analysisId: string
): AnalysisCapabilityIdentity => Object.freeze({ capabilityId, analysisKind, analysisId })

export const ANALYSIS_CAPABILITY_IDENTITIES: readonly AnalysisCapabilityIdentity[] = Object.freeze([
  identityOf('market-open', 'market', 'session-open'),
  identityOf('market-watch', 'market', 'market-state'),
  identityOf('funds-ledger', 'market', 'capital'),
  identityOf('derivatives', 'market', 'open-interest'),
  identityOf('derivatives', 'market', 'funding-rate'),
  identityOf('sentiment', 'market', 'fear-greed'),
  identityOf('macro-research', 'market', 'ust-rates'),
  identityOf('event-watch', 'market', 'macro-calendar'),
  identityOf('intelligence', 'market', 'news-sentiment'),
  identityOf('intelligence', 'news', 'news-sentiment')
])

function identityKey(identity: AnalysisCapabilityIdentity): string {
  return `${identity.capabilityId}/${identity.analysisKind}/${identity.analysisId}`
}

const IDENTITY_BY_KEY = new Map(ANALYSIS_CAPABILITY_IDENTITIES.map(identity => [identityKey(identity), identity]))

const MODULE_IDENTITY_KEY: Readonly<Record<string, string>> = Object.freeze({
  'market-state': 'market-watch/market/market-state',
  'ust-rates': 'macro-research/market/ust-rates',
  'macro-calendar': 'event-watch/market/macro-calendar',
  'fear-greed': 'sentiment/market/fear-greed',
  capital: 'funds-ledger/market/capital',
  'etf-flows': 'funds-ledger/market/capital',
  'open-interest': 'derivatives/market/open-interest',
  'funding-rate': 'derivatives/market/funding-rate',
  'news-sentiment': 'intelligence/market/news-sentiment'
})

/** 触发输入 → canonical 身份；认不出返回 undefined（不猜）。 */
export function analysisCapabilityIdentityOfTrigger(input: AnalysisTriggerInput): AnalysisCapabilityIdentity | undefined {
  if (input.analysisKind === 'news' || input.triggerKey.startsWith('news.')) {
    return IDENTITY_BY_KEY.get('intelligence/news/news-sentiment')
  }
  const triggerKey = input.triggerKey
  const moduleId = input.moduleId
    ?? (triggerKey.startsWith('signal.') ? triggerKey.split('.')[1] : undefined)
  if (moduleId !== undefined) {
    const mapped = MODULE_IDENTITY_KEY[moduleId]
    if (mapped !== undefined) return IDENTITY_BY_KEY.get(mapped)
  }
  if (triggerKey.startsWith('schedule.')) return IDENTITY_BY_KEY.get('market-open/market/session-open')
  if (triggerKey.startsWith('calendar.')) return IDENTITY_BY_KEY.get('event-watch/market/macro-calendar')
  if (triggerKey.startsWith('manual.')) return IDENTITY_BY_KEY.get('market-open/market/session-open')
  return undefined
}

/** 这个基础钩子的身份是否承接本次触发（canonical 表优先，能力声明的前缀/自定义分类补充）。 */
export function isAnalysisCapabilityIdentityMatch(
  identity: AnalysisCapabilityIdentity,
  input: AnalysisTriggerInput,
  contribution: AnalysisCapabilityHookContribution | undefined
): boolean {
  const resolved = analysisCapabilityIdentityOfTrigger(input)
  if (resolved !== undefined && identityKey(resolved) === identityKey(identity)) return true
  if (contribution?.slots.triggerKeys?.some(declaration =>
    input.triggerKey === declaration.prefix || input.triggerKey.startsWith(declaration.prefix))) return true
  if (contribution?.slots.triggerOrigin?.(input) !== undefined) return true
  return false
}

/** 同身份的贡献只有一条；重复即装配错，直接拒绝。 */
export function analysisCapabilityContributionFor(
  identity: AnalysisCapabilityIdentity,
  contributions: readonly AnalysisCapabilityHookContribution[]
): AnalysisCapabilityHookContribution | undefined {
  const matching = contributions.filter(item =>
    item.capabilityId === identity.capabilityId
    && item.analysisKind === identity.analysisKind
    && item.analysisId === identity.analysisId)
  if (matching.length > 1) {
    throw new Error(`analysis-hook-contribution-duplicate: ${identityKey(identity)}`)
  }
  return matching[0]
}

/** 把各能力贡献合并进同身份的基础钩子；贡献指向未知身份即 fail-closed。 */
export function mergeAnalysisCapabilityHookContributions(
  baseHooks: readonly AnalysisCapabilityHooks[],
  contributions: readonly AnalysisCapabilityHookContribution[]
): readonly AnalysisCapabilityHooks[] {
  const known = new Set(baseHooks.map(hooks => `${hooks.capabilityId}/${hooks.analysisKind}/${hooks.analysisId}`))
  for (const contribution of contributions) {
    const key = `${contribution.capabilityId}/${contribution.analysisKind}/${contribution.analysisId}`
    if (!known.has(key)) throw new Error(`analysis-hook-contribution-unknown-identity: ${key}`)
    if (contributions.filter(item => `${item.capabilityId}/${item.analysisKind}/${item.analysisId}` === key).length > 1) {
      throw new Error(`analysis-hook-contribution-duplicate: ${key}`)
    }
  }
  return baseHooks.map((hooks) => {
    const contribution = contributions.find(item =>
      item.capabilityId === hooks.capabilityId
      && item.analysisKind === hooks.analysisKind
      && item.analysisId === hooks.analysisId)
    return contribution === undefined ? hooks : mergeAnalysisHookSlots(hooks, contribution)
  })
}
