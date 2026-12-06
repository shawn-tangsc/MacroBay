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
import { resolveAnalysisProfileForTrigger } from '../../../contracts/analysisProfiles'
import { identityRuleForCheck, newsIdentityRejectionOf, newsIdentityRuleOf, withIdentityInParagraphs, withNewsIdentityLine } from './analysisNewsIdentityRule'
import { defaultPushDiagnostic } from './analysisPushDiagnostics'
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
import { resolveModelForRun } from './analysisRunModelResolution'
import { createRunTermination, type AnalysisOrchestratorResult } from './analysisRunTermination'
import type { AnalysisFailureNoticeDecision } from './analysisFailureNotices'
import type { AnalysisOrchestratorRepository } from './analysisOrchestratorRepository'
import { dshAnalysisAuthorFor } from './analysisDshAuthors'
import { dshAnalysisRoleForTrigger } from '../../../contracts/analysisDshRoles'
import { buildSessionOpenActionMessages } from './analysisSessionPlanPrompt'
import { runSessionPlanRound, sessionPlanGap } from './analysisSessionPlanRound'
import { previousSessionOf } from './analysisPreviousSession'
import { runSessionOpenDialogue } from './analysisSessionDialogueRun'
import { renderSessionSliceLines, sessionOpenSlicesOf } from './analysisSessionDialogueSlices'
import { buildAnalysisReferenceMap } from './analysisReferenceHandles'
import { readableAnalysisName } from '../../../contracts/marketAnalysisReadableText'
import { analysisModelVocabulary } from './analysisModelVocabulary'
import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

type InvocationResult = StructuredModelTaskResult<unknown>

export { analysisModelResolutionPolicy, marketAnalysisInvocationPolicy } from './analysisInvocationPolicy'

export type { AnalysisOrchestratorResult } from './analysisRunTermination'

export function createAnalysisOrchestrator(deps: Readonly<{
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
  /** 记下这次是谁写的（DSH 生肖 bot 的真实 bot id）。产品侧作者不写，留空。 */
  recordRunAuthor?: (runId: string, botId: string) => boolean
  /**
   * 盘口档走五问（用户 17:3x：需要结构化的小问题只在那一问里结构化）。
   * 由装配处显式打开；测试替身不传就仍走原来的一问大 JSON。
   */
  sessionDialogue?: boolean
}>): Readonly<{ run: (input: { analysisRunId: string; signal?: AbortSignal; significanceSignals?: readonly unknown[] }) => Promise<AnalysisOrchestratorResult> }> {
  // 收尾那三段（取消 / 失败 / 至多一条通知）在 `analysisRunTermination`：它们只碰运行行与通知出口。
  const { cancel, fail, announceRunOutcome } = createRunTermination({
    repository: deps.repository,
    now: deps.now,
    ...(deps.notifyManualFailure === undefined ? {} : { notifyManualFailure: deps.notifyManualFailure }),
    ...(deps.notifyAnalysisNotice === undefined ? {} : { notifyAnalysisNotice: deps.notifyAnalysisNotice })
  })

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
    const runModel = await resolveModelForRun(deps, runRecord)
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

    // 盘口走**两轮**：第一轮只写判断，第二轮专门补两段动作（用户 2026-12-06）。第一轮的校验
    // 因此不要求 sessionPlan，合并后由编排器统一判定。
    // 盘口档的判据**只有一处**（`analysisDshRoles`）：三条 schedule.* 与「无模块的 manual」
    // 同属这一档；作者路由与这里读同一个函数，才不会两处漂（2026-12-06 17:52 那条就是这里漏了 manual）。
    const isSessionOpenRun = dshAnalysisRoleForTrigger(runRecord.triggerKey, runRecord.moduleId ?? null)?.zodiacKey === 'scheduledOpen'
    const lineContext: AnalysisLineContext = {
      timeZone: deps.timeZone(),
      ...(proseLanguage === undefined ? {} : { proseLanguage }),
      ...(profile === undefined ? {} : { profile }),
      // 触发来源只取这一次运行自己的两列（不做回退、不反查账本取别的行）：校验分档拿它当唯一依据。
      trigger: {
        ...(runRecord.moduleId === undefined ? {} : { moduleId: runRecord.moduleId }),
        triggerKey: runRecord.triggerKey,
        ...(runRecord.triggerEventKey === undefined ? {} : { triggerEventKey: runRecord.triggerEventKey }),
        // 两段动作不由第一轮负责：盘口走两轮（第二轮）或五问（Q4）；
        // 其它档根本没有这一段。所以这里恒为 false——写成 `!isSessionOpenRun` 是反的。
        requireSessionPlan: false
      },
      ...(newsAnchor === undefined ? {} : { newsAnchor }),
      ...(triggeredNews === undefined ? {} : { triggeredNews })
    }
    // 舆情档：那条新闻的身份（代码拼好的一句）与五段顺序进系统规则；其余八档一行不加。
    const newsRule = newsIdentityRuleOf(withChange.facts ?? [], deps.timeZone(), proseLanguage ?? 'zh-CN')
    const lineMessages = line.buildMessages({ ...withChange, facts }, (input.significanceSignals ?? []) as readonly SignificanceSignal[], session, {
      ...lineContext,
      ...(newsRule === undefined ? {} : { systemRules: [newsRule.rule], changeRule: newsRule.changeRule })
    })
    // 誰写这一次：DSH 生肖 bot 时，消息改成「任务 + 冻结核据 + 输出契约」——**不带产品侧人设与导读**
    // （人设归 bot 的 SKILL.md，用户 2026-12-06）。产品侧作者仍用原来那份完整提示词。
    const authorInvocation = deps.authorInvocationFor?.(runRecord) ?? dshAnalysisAuthorFor(runRecord)
    const dshMessages = (authorInvocation as { buildMessages?: (input: unknown) => readonly StructuredModelMessage[] } | undefined)?.buildMessages
    const role = dshAnalysisRoleForTrigger(runRecord.triggerKey, runRecord.moduleId ?? null)
    const slot = /^schedule\.(asia|europe|us)\.open$/u.exec(runRecord.triggerKey)?.[1]
    let messages: StructuredModelMessage[] = dshMessages === undefined
      ? lineMessages
      : [...dshMessages({
        task: {
          role: role?.zodiacKey ?? 'unknown',
          ...(slot === undefined ? {} : { slot }),
          asOf: withChange.asOf,
          ...(withChange.dataCutoff === undefined ? {} : { dataCutoff: withChange.dataCutoff }),
          language: proseLanguage ?? 'zh-CN',
          trigger: runRecord.triggerKey
        },
        facts: withChange.facts ?? [],
        evidenceRefs: withChange.evidenceRefs ?? [],
        ...(newsRule === undefined ? {} : { taskRules: [newsRule.rule] }),
        ...(isSessionOpenRun && deps.repository.listRuns !== undefined && deps.repository.getSnapshot !== undefined
          ? (() => {
            const previous = previousSessionOf(
              { id: runRecord.id, triggerKey: runRecord.triggerKey, queuedAt: runRecord.queuedAt, moduleId: runRecord.moduleId ?? null },
              deps.repository.listRuns!(),
              (id) => { const snap = deps.repository.getSnapshot!(id); return snap === undefined ? undefined : { asOf: snap.asOf, facts: snap.facts.map(f => ({ metric: f.metric, value: f.value, unit: f.unit, observedAt: f.observedAt })) } }
            )
            return previous === undefined ? {} : { previousSession: previous }
          })()
          : {})
      })]
    let invocation: InvocationResult | undefined
    let validated: AnalysisLineValidationResult | undefined
    /** 盘口档走五问（用户 17:3x）：这一轮不再要一份大 JSON。 */
    let dialogueUsed = false
    if (deps.sessionDialogue === true && isSessionOpenRun) {
      const openingFacts = (withChange.facts ?? []) as readonly { metric: string; value: unknown; unit: string | null; observedAt: string | null; asOf?: string }[]
      const snapshotNumbers = openingFacts.flatMap(fact => typeof fact.value === 'number' ? [fact.value] : typeof fact.value === 'string' ? [...fact.value.matchAll(/-?\d+(?:\.\d+)?/gu)].map(match => Number(match[0])) : [])
      const invoking = authorInvocation ?? deps.structuredModelInvocation
      // 散文调用：`invoke` 会按 JSON 解析，Q1–Q3 的人话会变成 invalid-json（2026-12-06 真机）。
      const textInvoker = (invoking as { invokeText?: (request: Readonly<{ taskId: string; messages: readonly { role: 'user'; content: string }[]; timeoutMs?: number; abortSignal?: AbortSignal }>) => Promise<{ ok: true; text: string } | { ok: false; errorCode: string }> }).invokeText
      const dialogue = await runSessionOpenDialogue({
        invoke: async ({ messages: asked, callIndex }) => {
          // 「有一个录一个」：每一问（含失败）先落一行 io，再返回文本。
          const io = deps.repository.analysisIo?.begin({
            analysisRunId: runRecord.id, callIndex, callKind: 'dialogue', prompt: [...asked],
            modelProviderId: runModel?.providerId ?? null, modelId: runModel?.modelId ?? null,
            timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs
          })
          const answer = textInvoker === undefined
            ? { ok: false as const, errorCode: 'text-invoker-missing' }
            : await textInvoker({ taskId: runRecord.id, messages: [...asked], timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs, abortSignal: signal })
          if (io) deps.repository.analysisIo?.complete({ id: io.id, outputStatus: answer.ok ? 'answered' : 'transport-error', ...(answer.ok ? { output: answer.text } : {}) })
          return answer
        },
        // 切片按**人话**渲染（一条一行）：模型不用从原始 JSON 里自己找数，消息体积也小一个量级。
        slices: sessionOpenSlicesOf({ facts: openingFacts, asOf: withChange.asOf }).map(slice => ({
          ...slice,
          lines: renderSessionSliceLines({
            facts: slice.facts as readonly never[],
            factHandleById: buildAnalysisReferenceMap({ facts: openingFacts as never, evidenceRefs: (withChange.evidenceRefs ?? []) as never }).factHandleById,
            evidenceHandleById: buildAnalysisReferenceMap({ facts: openingFacts as never, evidenceRefs: (withChange.evidenceRefs ?? []) as never }).evidenceHandleById,
            metricName: (metric) => readableAnalysisName(analysisModelVocabulary, 'metric', metric),
            clock: (iso) => iso.slice(11, 16)
          })
        })),
        language: proseLanguage ?? 'zh-CN',
        snapshotNumbers,
        now: () => Date.parse(deps.now()),
        onAnswered: ({ questionId, ms, promptBytes }) => console.log(JSON.stringify({
          marker: 'MI_ANALYSIS_DIALOGUE', analysisRunId: runRecord.id, questionId, ms, promptBytes
        }))
      })
      if (dialogue.kind !== 'ok') {
        return fail(runRecord.id, 'failed', MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema, `dialogue-${dialogue.questionId}:${dialogue.reason}`)
      }
      const direction = dialogue.narrative.direction === '偏多' ? 'bullish' : dialogue.narrative.direction === '偏空' ? 'bearish' : 'range'
      const value = {
        conclusion: {
          direction, summary: dialogue.narrative.judgement, change: dialogue.narrative.previous,
          causalChain: dialogue.narrative.expectation, conditions: [], macro: null, evidenceStrength: null, dataGaps: []
        },
        knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
        scenarios: [], directions: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: [],
        sessionPlan: dialogue.sessionPlan, sessionNarrative: dialogue.narrative
      }
      validated = { ok: true, value, redactions: [], notApplicable: [] }
      invocation = { ok: true, output: value, providerId: 'dsh', modelId: 'dialogue', trace: { taskId: runRecord.id, durationMs: 0 } }
      dialogueUsed = true
    }
    // One immediate repair attempt, inside the same run and against the same frozen snapshot.
    // A model that answers outside the contract once is not a failed analysis: the previous
    // product required the reader to press "Analyze now" again (which is exactly what they did,
    // and the second answer was published). Asking again in place costs one call and no re-freeze.
    // 每次调用属于哪一类，显式给出：初次 / 修复 / 传输重试。用一个计数器兼顾三种，重试和修复
    // 就会叠出第四次调用，而额度是按调用算的。
    let callsSpent = dialogueUsed ? analysisUpstreamRetryPolicy.maximumCallsPerRun : 0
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
        const invoking = authorInvocation ?? deps.structuredModelInvocation
        invocation = await invoking.invoke({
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
      // 谁写的：DSH 作者在 trace 里带 bot 的 session id；产品侧作者没有这一层，留空。
      if (invocation.trace.providerId === 'dsh' && typeof invocation.trace.modelId === 'string') {
        deps.recordRunAuthor?.(runRecord.id, invocation.trace.modelId)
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
    // 新闻线的身份行与「引用这条新闻」都在它自己的形状里：身份行在 `paragraphs.summary`（校验时
    // 已前置），新闻证据是 `what.evidenceRefId`（校验第 3 条已要求它等于快照触发指针）。市场线的
    // `conclusion.summary` / `evidenceRefs` 在新闻输出里不存在，直接读会永远判「身份缺失」。
    // 身份行改由**代码前置**（2026-12-03）：模型只写后四段，发布前在这里补第一段。
    // 这一步必须在建 newsView 与 persist 之前——两处读的是同一个对象。
    // 身份行由代码前置（2026-12-03）：模型只写后四段。`validated` 是只读结果，所以覆盖
    // `value.paragraphs` —— persist 读的就是 `validated.value`。
    // 身份行：新闻线由校验算好（`validated.identityLine`）；市场线不返回它，但同一个函数已经
    // 在 `newsRule` 里算过——自动舆情走市场线，不取这一份就永远前置不到（2026-12-04 实证）。
    const identityLine = validated.ok ? (validated.identityLine ?? newsRule?.identityLine) : undefined
    if (validated.ok && identityLine !== undefined) {
      const value = validated.value as {
        paragraphs?: { summary?: string }
        conclusion?: { summary?: string; [key: string]: unknown }
      }
      if (value.paragraphs !== undefined) {
        value.paragraphs = withIdentityInParagraphs(value.paragraphs, identityLine)
      } else if (value.conclusion !== undefined) {
        // 市场线：自动舆情走这条线，输出是 `conclusion.summary`、没有 `paragraphs`。
        // 只前置新闻线那份，自动分析就会被身份判据整批拒掉（2026-12-04 实证）。
        value.conclusion = {
          ...value.conclusion,
          summary: withNewsIdentityLine(value.conclusion.summary ?? '', identityLine)
        }
      }
    }
    const newsView = validated.ok && identityLine !== undefined
      ? {
        // 读**改写后**的那一份（`value.paragraphs`），否则前置白做了。
        conclusion: {
          summary: (validated.value as { paragraphs?: { summary?: string } }).paragraphs?.summary
            ?? (validated.value as { conclusion?: { summary?: string } }).conclusion?.summary
            ?? ''
        },
        // 新闻线把「这条新闻」写在 `what.evidenceRefId`；市场线（自动舆情走这条）写在
        // `evidenceRefs` 数组里。两种线共用这一处判断，读错那一份就会误判「没引用这条新闻」。
        evidenceRefs: Array.isArray((validated.value as { evidenceRefs?: unknown }).evidenceRefs)
          ? (validated.value as { evidenceRefs: unknown[] }).evidenceRefs.filter(
            (id): id is string => typeof id === 'string' && id.length > 0
          )
          : [(validated.value as { what?: { evidenceRefId?: string } }).what?.evidenceRefId].filter(
            (id): id is string => typeof id === 'string' && id.length > 0
          )
      }
      : validated.ok ? validated.value : undefined
    // **判据必须读校验侧拼进去的那一行**（2026-12-03 生产实证）：`newsValidation` 用
    // `context.proseLanguage` 拼身份行，而这里早先另用 `proseLanguage ?? 'zh-CN'` 又算了一遍；
    // 两个语言档给出的是两句不同的话，于是「已经拼上」的正文被判「缺前缀」——今天 5 条全挂在这。
    // 现在只认 `validated.identityLine`（校验那条链自己拼进去的那一句）。
    const newsProblem = newsView === undefined ? undefined : newsIdentityRejectionOf(
      identityRuleForCheck(newsRule, validated.ok ? validated.identityLine : undefined),
      newsView
    )
    if (newsProblem !== undefined) return fail(runRecord.id, 'failed', newsProblem.code, newsProblem.detail)

    // **第二轮（盘口专用）**：只问两段动作，不重发整份快照（用户 2026-12-06）。
    // 语义：没跑起来 → 写缺口、其余照常发布；跑起来但字段缺 → 拒收。实现在 analysisSessionPlanRound。
    if (validated.ok && isSessionOpenRun && !dialogueUsed) {
      const first = validated.value as {
        conclusion?: { summary?: string; direction?: string }
        directions?: readonly { direction: string; rationale?: string }[]
      }
      callsSpent += 1
      const planMessages = [...buildSessionOpenActionMessages({
        conclusion: { summary: first.conclusion?.summary ?? '', direction: first.conclusion?.direction ?? 'range' },
        direction: first.directions?.[0],
        historyGap: true,
        language: proseLanguage ?? 'zh-CN'
      })]
      const planIo = deps.repository.analysisIo?.begin({
        analysisRunId: runRecord.id, callIndex: callsSpent, callKind: 'session-plan', prompt: planMessages,
        modelProviderId: runModel?.providerId ?? null, modelId: runModel?.modelId ?? null,
        timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs
      })
      const plan = await runSessionPlanRound({
        messages: planMessages,
        invoke: (request) => (authorInvocation ?? deps.structuredModelInvocation).invoke(request as never) as never,
        taskId: runRecord.id,
        timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs,
        signal,
        model,
        now: Date.now
      })
      if (planIo) deps.repository.analysisIo?.complete({ id: planIo.id, outputStatus: plan.kind === 'rejected' ? 'invalid-json' : plan.kind === 'gap' ? 'transport-error' : 'answered' })
      if (plan.kind === 'rejected') {
        return fail(runRecord.id, 'invalid-output', MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema, 'shape:sessionPlan')
      }
      ;(validated.value as { sessionPlan?: unknown }).sessionPlan = plan.kind === 'merged' ? plan.sessionPlan : sessionPlanGap
      console.log(JSON.stringify({
        marker: 'MI_ANALYSIS_SESSION_PLAN', analysisRunId: runRecord.id,
        ok: plan.kind === 'merged', ms: plan.ms,
        ...(plan.kind === 'gap' ? { errorCode: plan.errorCode } : {})
      }))
    }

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
        ...(validated.identityLine === undefined ? {} : { identityLine: validated.identityLine }),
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

  return { run }
}
