import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { AnalysisIoStore } from '../store/marketAnalysisIoStore'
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
import { resolveAnalysisProfileForTrigger } from '../../../contracts/analysisProfiles'
import { newsIdentityRejectionOf, newsIdentityRuleOf } from './analysisNewsIdentityRule'
import { defaultPushDiagnostic } from './analysisPushDiagnostics'
import { resolveAnalysisRunFailureDetail } from './analysisFailureDetail'
import { ensureAnalysisRunSession } from './analysisRunSessionEnsure'
import { resolveTriggerFocus, type TriggerFocus } from './analysisTriggerFocus'
import type { AnalysisManualFailure } from './analysisManualFailureNotifier'
import { analysisRunLineOf, analysisTriggerSourcePolicy, isGateExempt } from './analysisTriggerSourcePolicy'
import { analysisRunOutcomesOf, decideAnalysisFailureNotice, type AnalysisFailureNoticeDecision } from './analysisFailureNotices'
import { analysisUpstreamRetryPolicy, decideUpstreamRetry, waitForRetry } from './analysisUpstreamRetry'
import { formatUnsafeOutputRedaction } from './analysisOutputValidator'
import type { AnalysisSessionInput } from './analysisModelPrompt'
import { lineFor, type AnalysisLineContext, type AnalysisLineValidationResult } from './analysisLineRegistry'
import { sessionBriefForTriggerKey } from './analysisSessionContext'
import { slotInstantAtOrBefore } from './analysisSlotCoverage'
import type { SignificanceSignal } from './significanceChangeMatcher'
import { frozenEvidenceForRun } from './analysisFrozenEvidence'
import { repairableRejection, repairMessage } from './analysisModelRepair'
import { resolveAnalysisNewsAnchor } from './analysisNewsAnchor'

type Repository = Readonly<{
  getRun: (id: string) => AnalysisRun | undefined
  /** 每次模型调用一行的原文存档：提示词在调用之前落盘，回答在回来后回填。 */
  analysisIo?: AnalysisIoStore
  /** The recent runs, for the failure-notice decision. Absent in narrow test doubles. */
  listRuns?: () => readonly AnalysisRun[]
  /** 断流重试的当日额度与占用；缺席时（窄测试替身）就不重试。 */
  retry?: Readonly<{
    usedOn: (triggerKey: string, nowIso: string) => string | null
    claim: (runId: string, nowIso: string) => boolean
    record: (runId: string, result: 'succeeded' | 'failed' | 'cancelled') => void
  }>
  getSnapshot?: (id: string) => EvidenceSnapshot | undefined
  listSnapshots?: (eventGroupId: string) => readonly EvidenceSnapshot[]
  getEventGroup: (id: string) => { id: string; currentSummaryId: string | null } | undefined
  getSummary?: (id: string) => { version: number } | undefined
  /** 这次运行为什么跑（判定行的原因码）：自动结论推送按它决定要不要进判定。 */
  triggerReasonOf?: (runId: string) => string | undefined
  /**
   * 这次运行对应的账本行（`change_hash` + 原因码）：舆情档要用它取触发那条新闻的锚点。
   * 没有行回答 `undefined`，**读失败向上抛**——两者在调用方是两种结果。
   */
  triggerOf?: (runId: string) => Readonly<{ changeHash: string; reasonCode: string }> | undefined
  claimRun: (id: string, startedAt: string) => boolean
  updateRunStatus: (input: { id: string; status: AnalysisRun['status']; completedAt?: string; failureCode?: string; failureDetailCode?: string }) => boolean
  commitSuccessfulAnalysis: (input: {
    runId: string; summary: AnalysisSummary; predictions: readonly Prediction[]; timeline?: TimelineEntry; recordGroupPointer?: boolean
  }) => void
  /** 新闻线算记录版本用；市场线走组指针。 */
  latestSummaryVersion?: (eventGroupId: string) => number
}>

type InvocationResult = StructuredModelTaskResult<unknown>

// The market snapshot can contain a bounded historical ETF/funding window. The
// owner of this policy keeps the model and job budgets aligned with that input
// size; changing either value requires updating the corresponding regression
// tests and job policy.
//
// The budget has to cover the *whole* answer, not the first token: the call is one non-streamed
// request that must return the complete structured JSON (see `requestOpenAiCompatibleChatCompletion`).
// At 120s a reasoning model that spends a minute thinking and then emits the schema had no room to
// finish, and every such run was published as `analysis-timeout`. Four minutes covers a thinking
// model on this input size while still ending a genuinely hung connection; a real timeout still
// surfaces, it just no longer arrives before the model could have answered.
/**
 * 冷启动时「这次运行该用哪个模型」的解析边界。
 *
 * 运行行入队时本该带着模型（`modelProviderId` / `modelId`），但启动恢复补排的运行是旧行，
 * 没有这两个字段。调用前必须把它们解析出来；解析不到就**不发调用**——退回「第一个可用供应商」
 * 会把读者没选的模型叫起来（本机冷启动就是这样落到 Silicon 的 401 上，界面再把它说成「检查连接」）。
 *
 * 第一次解析为空时等一小会儿再问一次就够了：模型选择读的是本地设置，不存在慢网络，
 * `retryDelayMs` 不是网络兜底，只是覆盖「刚启动、第一次读还没回来」这一个窗口。
 */
export const analysisModelResolutionPolicy = Object.freeze({
  attempts: 2,
  retryDelayMs: 250
})

export const marketAnalysisInvocationPolicy = Object.freeze({
  modelTimeoutMs: 240_000,
  /**
   * One immediate repair attempt after a contract rejection, inside the same run.
   *
   * A reply outside the schema is usually a sampling accident, not a broken prompt: the same
   * reader pressed the button again and the second answer was published. Re-asking in place keeps
   * the frozen snapshot and the run row, and the reader never sees a failure they have to act on.
   * The enclosing job budget (`marketAnalysisJobPolicy.runTimeoutMs`) must cover both attempts.
   */
  maxModelAttempts: 2
})

export type AnalysisOrchestratorResult = Readonly<{
  status: 'succeeded' | 'failed' | 'invalid-output' | 'cancelled'
  errorCode?: string
}>

export function createAnalysisOrchestrator(deps: Readonly<{
  repository: Repository
  structuredModelInvocation: Pick<StructuredModelInvocationService, 'invoke'>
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
  /**
   * N12：分析结论推送。**只在信号唤起的那一次**提交（手动、日报那次都不发），且只有一个提交点——
   * 成功写入记录之后。判定与请求构造在 `analysisConclusionNotifier`，这里只负责"什么时候"。
   */
  notifyAnalysisConclusion?: (notice: import('./analysisConclusionNotifier').AnalysisConclusionNotice) => Promise<void>
  /**
   * 舆情档那条新闻的身份（标题/来源/发布时间）。读不到返回 `undefined`——那时提示词不写身份，
   * 校验也不拿它当判据；**不许编一个身份**。
   */
  readTriggeredNews?: (itemId: string) => import('./analysisTriggerNews').AnalysisTriggerNews | undefined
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
   * 调用前把打算用的模型写回运行行：失败的那次也要留得下「用的是谁」。
   * 返回是否真的写入了（并发/已终态时可能不写）。
   */
  recordRunModel?: (id: string, model: Readonly<{ providerId: string; modelId: string }>) => boolean
}>): Readonly<{ run: (input: { analysisRunId: string; signal?: AbortSignal; significanceSignals?: readonly unknown[] }) => Promise<AnalysisOrchestratorResult> }> {
  /**
   * The model this run will call, resolved **before** the call: the run row's snapshot first, then
   * (for runs queued without one) the reader's selection, with one bounded retry.
   * `null` means "nothing usable": the caller must not invoke.
   */
  async function resolveModelForRun(
    runRecord: AnalysisRun
  ): Promise<Readonly<{ providerId: string; modelId: string }> | null> {
    if (runRecord.modelProviderId && runRecord.modelId) {
      return { providerId: runRecord.modelProviderId, modelId: runRecord.modelId }
    }
    if (!deps.resolveAnalysisModel) return null
    for (let attempt = 1; attempt <= analysisModelResolutionPolicy.attempts; attempt += 1) {
      try {
        const resolved = await deps.resolveAnalysisModel()
        if (resolved?.providerId && resolved.modelId) return resolved
      } catch {
        // 读设置失败与「还没选」一样都再问一次；两次都拿不到就判未就绪，不拿默认供应商顶上。
      }
      if (attempt < analysisModelResolutionPolicy.attempts) {
        await new Promise<void>(resolve => setTimeout(resolve, analysisModelResolutionPolicy.retryDelayMs))
      }
    }
    return null
  }

  async function run(input: { analysisRunId: string; signal?: AbortSignal; significanceSignals?: readonly unknown[] }): Promise<AnalysisOrchestratorResult> {
    const runRecord = deps.repository.getRun(input.analysisRunId)
    if (!runRecord || !deps.repository.claimRun(runRecord.id, deps.now())) return { status: 'failed', errorCode: 'analysis-run-not-available' }
    // 会话在「认领成功、还没调模型」之间建：失败那次也要有会话，否则最需要查原文的那种恰好没有。
    // 建会话失败不影响这次分析——它是记录的附加物，不是分析的前提。
    // 建不出来不许静默（F1 / 架构师条件）：端口缺失、窄查抛错、create 失败都留一条 marker。
    await ensureAnalysisRunSession({
      runId: runRecord.id,
      queuedAt: runRecord.queuedAt,
      ...(deps.ensureRunSession ? { ensure: deps.ensureRunSession } : {})
    })
    if (input.signal?.aborted) return cancel(runRecord.id)
    const signal = input.signal ?? new AbortController().signal
    // 启动引导探到网络通之前排队的运行在这里等。门已结算时立即返回，所以这段只覆盖启动窗口：
    // 它不是网络抖动的通用兜底，超时也不能冒充 `connect-failed`——那会把「还没就绪」说成「断了」。
    // 注意：门说 ready 只证明**端点答得出 HTTP 响应**，不证明**这次运行有模型可调**；下一段才是
    // 「有没有模型」的判断，两者都不许省。
    if (deps.networkReadiness) {
      const readiness = await deps.networkReadiness.wait()
      if (readiness === 'not-ready') {
        return fail(runRecord.id, 'failed', MARKET_ANALYSIS_ERROR_CODES.providerError, 'network-not-ready')
      }
    }
    // 调用前必须有模型：运行行没带（启动恢复补排的旧行）就从设置里解析一次，解析不到就不发调用。
    const runModel = await resolveModelForRun(runRecord)
    if (!runModel) {
      // 只有注入了解析器（产品装配）才把「解析不出来」当成失败；headless/窄测试没有读者可问，
      // 继续按平台默认模型调用，这是文档写明的缺省而不是放行。
      if (deps.resolveAnalysisModel) {
        return fail(runRecord.id, 'failed', MARKET_ANALYSIS_ERROR_CODES.providerNotReady, 'model-not-selected')
      }
    } else if (runRecord.modelProviderId !== runModel.providerId || runRecord.modelId !== runModel.modelId) {
      deps.recordRunModel?.(runRecord.id, runModel)
    }

    // 冻结证据的构造（快照哈希、可用事实、变更摘要里的数、语言）在 `analysisFrozenEvidence` 一处。
    const frozen = await frozenEvidenceForRun({
      run: runRecord,
      repository: deps.repository,
      ...(deps.getLanguage ? { getLanguage: deps.getLanguage } : {})
    })
    if (frozen.state === 'failed') return fail(runRecord.id, 'failed', frozen.failureCode)
    const { snapshot, withChange, facts, frozenEvidence, triggerFocus, proseLanguage } = frozen

    // The run's own trigger key says which open it serves; recovery runs and manual runs keep the
    // prompt they had.
    const brief = sessionBriefForTriggerKey(runRecord.triggerKey)
    const openInstant = brief ? slotInstantAtOrBefore(brief.slot, new Date(runRecord.queuedAt), deps.timeZone()) : null
    const session: AnalysisSessionInput | undefined = brief && openInstant ? { brief, openInstant } : undefined
    // The run carries the model it was queued for, so the analysis calls exactly the model the
    // reader chose instead of whatever provider happens to be first in the store. A run without a
    // recorded model resolves it above and writes it back before the first call.
    const model = runModel ? { providerId: runModel.providerId, modelId: runModel.modelId } : {}
    // 全仓唯一的选择点：按 run 行上的类别取线，不按触发键猜。`run.analysisKind` 从库里读，
    // 恢复、重放、别的入口都绕不过去。
    const line = lineFor(runRecord.analysisKind)
    // 导读按这次的触发键解析：模块信号取模块 id 段，定时盘口与读者重跑取触发方式；
    // 认不出就按共用骨架跑（不传），装配错（给了档却没有正文）在这里抛，不静默降级。
    // 路由也需要运行行自己的 `moduleId`：signal 键的分类只看它（不再从键里解析模块段）。
    const profile = resolveAnalysisProfileForTrigger(runRecord.triggerKey, analysisProfileTexts, runRecord.moduleId ?? null)
    // 舆情档的触发锚点：三种结果分开（取到 / 没有锚点 / 读不到），读不到按运行失败的具名原因处理。
    const anchorResolution = resolveAnalysisNewsAnchor(deps.repository, runRecord)
    if (anchorResolution.state === 'unreadable') {
      return fail(runRecord.id, 'failed', MARKET_ANALYSIS_ERROR_CODES.triggerLedgerUnreadable, 'trigger-ledger-unreadable')
    }
    const newsAnchor = anchorResolution.anchor
    // 舆情档：把「哪条新闻」一起带进提示词与校验（用户 2026-12-02 连问三次的那件事）。
    // 身份读侧解析（账本 story 键 → itemId → 新闻文档），与详情那行同一份数据，不做第二份。
    const triggeredNews = newsAnchor?.state === 'anchor'
      ? deps.readTriggeredNews?.(newsAnchor.itemId)
      : undefined

    const lineContext: AnalysisLineContext = {
      timeZone: deps.timeZone(),
      ...(proseLanguage === undefined ? {} : { proseLanguage }),
      ...(profile === undefined ? {} : { profile }),
      // 触发来源只取这一次运行自己的两列（不做回退、不反查账本取别的行）：校验分档拿它当唯一依据。
      trigger: {
        ...(runRecord.moduleId === undefined ? {} : { moduleId: runRecord.moduleId }),
        triggerKey: runRecord.triggerKey,
        ...(runRecord.triggerEventKey === undefined ? {} : { triggerEventKey: runRecord.triggerEventKey })
      },
      ...(newsAnchor === undefined ? {} : { newsAnchor }),
      ...(triggeredNews === undefined ? {} : { triggeredNews })
    }
    // 舆情档：那条新闻的身份（代码拼好的一句）与五段顺序进系统规则；其余八档一行不加。
    const newsRule = newsIdentityRuleOf(withChange.facts ?? [], deps.timeZone(), proseLanguage ?? 'zh-CN')
    let messages = line.buildMessages({ ...withChange, facts }, (input.significanceSignals ?? []) as readonly SignificanceSignal[], session, {
      ...lineContext,
      ...(newsRule === undefined ? {} : { systemRules: [newsRule.rule], changeRule: newsRule.changeRule })
    })
    let invocation: InvocationResult | undefined
    let validated: AnalysisLineValidationResult | undefined
    // One immediate repair attempt, inside the same run and against the same frozen snapshot.
    // A model that answers outside the contract once is not a failed analysis: the previous
    // product required the reader to press "Analyze now" again (which is exactly what they did,
    // and the second answer was published). Asking again in place costs one call and no re-freeze.
    // 每次调用属于哪一类，显式给出：初次 / 修复 / 传输重试。用一个计数器兼顾三种，重试和修复
    // 就会叠出第四次调用，而额度是按调用算的。
    let callsSpent = 0
    let nextCallKind: 'initial' | 'repair' | 'transport-retry' = 'initial'
    let retried = false
    let repaired = false
    while (callsSpent < analysisUpstreamRetryPolicy.maximumCallsPerRun) {
      if (signal.aborted) return cancel(runRecord.id)
      callsSpent += 1
      const callKind = nextCallKind
      // 先写提示词再调用：进程在超时中被杀掉时，最该留的那份仍然在库里。
      const ioRecord = deps.repository.analysisIo?.begin({
        analysisRunId: runRecord.id,
        callIndex: callsSpent,
        callKind,
        prompt: messages,
        modelProviderId: runModel?.providerId ?? null,
        modelId: runModel?.modelId ?? null,
        timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs
      })
      try {
        invocation = await deps.structuredModelInvocation.invoke({
          taskId: runRecord.id,
          messages,
          timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs,
          abortSignal: signal,
          ...model,
          parse: value => value
        })
      } catch {
        // The invocation contract reports failures as results, so a throw here means the call never
        // reached it. That is a provider fault we can name no further than "other".
        if (ioRecord) deps.repository.analysisIo?.complete({ id: ioRecord.id, outputStatus: 'transport-error', failureDetailCode: 'provider-other' })
        return fail(runRecord.id, 'failed', MARKET_ANALYSIS_ERROR_CODES.providerError, 'provider-other')
      }
      if (ioRecord) {
        deps.repository.analysisIo?.complete({
          id: ioRecord.id,
          outputStatus: invocation.ok
            ? 'answered'
            : invocation.errorCode === 'cancelled' ? 'cancelled'
              : invocation.errorCode === 'invalid-json' ? 'invalid-json'
                : 'transport-error',
          ...(invocation.ok ? { output: invocation.output } : { failureDetailCode: invocation.errorCode })
        })
      }
      // A cancelled invocation never spent its budget: the caller ended it (the window closed, the
      // job was cancelled, the app is shutting down). Recording that as a timeout told the reader the
      // model was slow when nothing had gone wrong with the model at all.
      if (!invocation.ok) {
        if (invocation.errorCode === 'cancelled') return cancel(runRecord.id)
        const failureCode = mapInvocationError(invocation.errorCode)
        // The detail is what tells a cut call apart from a rate limit or a dead connection; the
        // coarse code alone made every provider fault read the same.
        const failureDetailCode = resolveAnalysisRunFailureDetail({
          failureCode, providerFailure: {
            errorCode: invocation.errorCode,
            durationMs: invocation.trace.durationMs,
            ...(invocation.httpStatus === undefined ? {} : { httpStatus: invocation.httpStatus }),
            ...(invocation.transportErrorKind === undefined ? {} : { transportErrorKind: invocation.transportErrorKind })
          }
        })
        // 断流重试：同一次运行内、先占后跑、每 UTC 日一次。取消就当场结束，认定这一次仍没成。
        if (failureDetailCode === 'upstream-aborted' && !retried && deps.repository.retry) {
          const decision = decideUpstreamRetry({
            failureDetailCode,
            callsSpent,
            lastRetryAt: deps.repository.retry.usedOn(runRecord.triggerKey, deps.now()),
            now: deps.now()
          })
          if (decision.retry && deps.repository.retry.claim(runRecord.id, deps.now())) {
            retried = true
            const waited = await waitForRetry(analysisUpstreamRetryPolicy.backoffMs, signal)
            if (waited === 'cancelled') {
              deps.repository.retry.record(runRecord.id, 'cancelled')
              return cancel(runRecord.id)
            }
            if (!ioRecord) { /* 没有存档时也照常重试 */ }
            nextCallKind = 'transport-retry'
            continue
          }
        }
        const repairable = invocation.errorCode === 'invalid-json'
        if (!repairable || repaired || callsSpent >= analysisUpstreamRetryPolicy.maximumCallsPerRun) {
          if (retried) deps.repository.retry?.record(runRecord.id, 'failed')
          return fail(runRecord.id, 'failed', failureCode, failureDetailCode)
        }
        repaired = true
        // 修复调用是**另一次调用**：存档里要和首答分开，否则事后只能看到三行「initial」，
        // 看不出哪一行是首答、哪两行是被丢掉的重写。
        nextCallKind = 'repair'
        messages = [...messages, ...repairMessage({ errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidJson })]
        continue
      }
      validated = line.validate(JSON.stringify(invocation.output), frozenEvidence, triggerFocus, lineContext)
      if (validated.ok) break
      if (repaired || callsSpent >= analysisUpstreamRetryPolicy.maximumCallsPerRun || !line.repairableRejections.has(validated.errorCode)) break
      nextCallKind = 'repair'
      messages = [...messages, ...repairMessage(validated, invocation.output)]
    }
    if (!invocation?.ok || !validated) return fail(runRecord.id, 'failed', MARKET_ANALYSIS_ERROR_CODES.providerError, 'provider-other')

    // 舆情档的两条硬判据（只查事实与结构），判据与失败码都在 `newsIdentityRejectionOf` 一处。
    const newsProblem = validated.ok ? newsIdentityRejectionOf(newsRule, validated.value) : undefined
    if (newsProblem !== undefined) return fail(runRecord.id, 'failed', newsProblem.code, newsProblem.detail)

    if (!validated.ok) {
      // The coarse code is what the reader sees; the rule (and, for the probability rule, which
      // part of it failed) is what the next investigation needs. Three different defects used to
      // arrive as one "missing evidence" message.
      console.log(JSON.stringify({
        marker: 'MI_ANALYSIS_OUTPUT_REJECTED',
        analysisRunId: runRecord.id,
        errorCode: validated.errorCode,
        rule: validated.rule ?? null,
        detail: validated.detail ?? null
      }))
      return fail(runRecord.id, 'invalid-output', validated.errorCode, validated.detail ?? validated.rule ?? validated.errorCode)
    }
    // A removed prohibited value is recorded rather than silently dropped: the
    // conclusion stays usable, and the run says what was taken out and where.
    if (validated.redactions.length > 0) console.log(formatUnsafeOutputRedaction(runRecord.id, validated.redactions))
    // 「不适用」也要留痕：规则这次没判（无腿的规则、快照里没有这条腿），静默放过等于把
    // 「没判」画成「判过了」。
    if (validated.notApplicable !== undefined && validated.notApplicable.length > 0) {
      console.log(JSON.stringify({
        marker: 'MI_ANALYSIS_RULE_NOT_APPLICABLE',
        analysisRunId: runRecord.id,
        rules: validated.notApplicable
      }))
    }
    if (signal.aborted) return cancel(runRecord.id)

    try {
      await line.persist(runRecord, validated.value, {
        repository: deps.repository,
        snapshot,
        now: deps.now(),
        idFactory: deps.idFactory,
        ...(proseLanguage === undefined ? {} : { proseLanguage }),
        ...(deps.appendRunSummary === undefined ? {} : { appendRunSummary: deps.appendRunSummary }),
        ...(deps.notifyAnalysisConclusion === undefined ? {} : { notifyAnalysisConclusion: deps.notifyAnalysisConclusion }),
        // 结论推送的具名留痕：缺省落到 console 的 MI_* marker（与本文件其它诊断同一形态）。
        logPushDiagnostic: deps.logPushDiagnostic ?? defaultPushDiagnostic
      })
    } catch (error) {
      // 原因不许吞：从前这里是裸 `catch {`，于是「写库失败」在库里只剩一个笼统码，读者与诊断都
      // 不知道是唯一键、外键还是别的（2026-11-29：一个版本号撞唯一键，查了两轮才定位）。
      console.log(JSON.stringify({
        marker: 'MI_ANALYSIS_STORAGE_FAILED',
        analysisRunId: runRecord.id,
        message: error instanceof Error ? error.message : String(error)
      }))
      return fail(runRecord.id, 'failed', MARKET_ANALYSIS_ERROR_CODES.storageFailed)
    }
    if (retried) deps.repository.retry?.record(runRecord.id, 'succeeded')
    // A success may end a failure episode; the decision is made once, from the same rows the notices
    // are judged from, so "recovered" and "still failing" can never both be true.
    await announceRunOutcome(runRecord.triggerKey)
    return { status: 'succeeded' }
  }

  /** One place that turns "this run just ended" into at most one notice. */
  async function announceRunOutcome(triggerKey: string): Promise<void> {
    if (!deps.notifyAnalysisNotice || !deps.repository.listRuns) return
    try {
      const decision = decideAnalysisFailureNotice({
        runs: analysisRunOutcomesOf(deps.repository.listRuns()),
        line: analysisRunLineOf(triggerKey)
      })
      if (decision.kind === 'none') return
      await deps.notifyAnalysisNotice({ decision, occurredAt: deps.now() })
    } catch {
      // A notice is an addition to the record; it must never turn a finished run into a failure.
    }
  }

  function cancel(id: string): AnalysisOrchestratorResult {
    deps.repository.updateRunStatus({ id, status: 'cancelled', completedAt: deps.now(), failureCode: MARKET_ANALYSIS_ERROR_CODES.cancelled })
    return { status: 'cancelled', errorCode: MARKET_ANALYSIS_ERROR_CODES.cancelled }
  }

  async function fail(id: string, status: 'failed' | 'invalid-output', errorCode: string, failureDetailCode = errorCode): Promise<AnalysisOrchestratorResult> {
    const completedAt = deps.now()
    deps.repository.updateRunStatus({ id, status, completedAt, failureCode: errorCode, failureDetailCode })
    // 0′: the reader asked for this run and is waiting for an answer. Only the manual keys reach
    // here; automatic failures are throttled by their own levels and must not wake the reader.
    const run = deps.repository.getRun(id)
    if (run && isGateExempt(run.triggerKey)) {
      await deps.notifyManualFailure?.({ runId: id, analysisKind: run.analysisKind, failureCode: errorCode, failureDetailCode, occurredAt: completedAt })
    } else if (run) {
      await announceRunOutcome(run.triggerKey)
    }
    return { status, errorCode }
  }

  return { run }
}

function mapInvocationError(errorCode: string): string {
  if (errorCode === 'model-not-ready' || errorCode === 'provider-disabled' || errorCode === 'missing-api-key') return MARKET_ANALYSIS_ERROR_CODES.providerNotReady
  if (errorCode === 'timeout') return MARKET_ANALYSIS_ERROR_CODES.timeout
  // A reply that is not JSON at all is a different defect from a JSON object with the wrong
  // shape, and the reader can act on the difference ("it was cut off" vs "it invented a field").
  // Keeping both as `analysis-invalid-output-schema` is what made every rejection read the same.
  if (errorCode === 'invalid-json') return MARKET_ANALYSIS_ERROR_CODES.invalidJson
  if (errorCode === 'schema-validation-failed') return MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema
  return MARKET_ANALYSIS_ERROR_CODES.providerError
}
