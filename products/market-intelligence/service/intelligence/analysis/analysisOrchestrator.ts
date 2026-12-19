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
import { identityRuleForCheck, newsIdentityRejectionOf, newsIdentityRuleOf, settleNewsIdentity, withIdentityInParagraphs, withNewsIdentityLine } from './analysisNewsIdentityRule'
import { defaultPushDiagnostic } from './analysisPushDiagnostics'
import { withFearGreedWork } from './analysisFearGreedWork'
import { resolveAnalysisRunFailureDetail } from './analysisFailureDetail'
import type { AnalysisManualFailure } from './analysisManualFailureNotifier'
import { analysisUpstreamRetryPolicy, decideUpstreamRetry, waitForRetry } from './analysisUpstreamRetry'
import { formatUnsafeOutputRedaction } from './analysisOutputValidator'
import type { AnalysisSessionInput } from './analysisModelPrompt'
import { lineFor, type AnalysisLineContext, type AnalysisLineValidationResult } from './analysisLineRegistry'
import { sessionBriefForTriggerKey } from '@capabilities/market-open'
import { slotInstantAtOrBefore } from '@capabilities/market-open'
import type { SignificanceSignal } from './significanceChangeMatcher'
import { frozenEvidenceForRun } from './analysisFrozenEvidence'
import { repairMessage } from './analysisModelRepair'
import { resolveAnalysisNewsAnchor } from './analysisNewsAnchor'
import { resolveModelForRunGate } from './analysisRunModelResolution'
import { createRunTermination, type AnalysisOrchestratorResult } from './analysisRunTermination'
import { beginAgentTask } from '@platform/agent-hall/ai/agentTaskHandle'
import { registerAnalysisRunTaskHandle } from './analysisRunTaskHandles'
import { beginRunActivity, beatRun, endRunActivity } from './analysisActivity'
import { logRulesNotApplicable, persistRunWithDiagnostics } from './analysisRunDiagnostics'
import type { AnalysisFailureNoticeDecision } from './analysisFailureNotices'
import type { AnalysisOrchestratorRepository } from './analysisOrchestratorRepository'
import { dshAnalysisAuthorFor } from './analysisDshAuthors'
import { dshAnalysisRoleForTrigger } from '../../../contracts/analysisDshRoles'
import { buildSessionOpenActionMessages } from '@capabilities/market-open'
import { runSessionPlanRound, sessionPlanGap } from './analysisSessionPlanRound'
import { previousSessionOf } from '@capabilities/market-open'
import { dialogueFailureCodeOf, dialogueFailureDetailCodeOf, runSessionOpenDialogueForRun, type SessionDialogueExecutionInput } from './analysisSessionDialogueExecution'
import { completeAnalysisCall, completeSessionPlanCall } from './analysisIoCallCompletion'
import { dialogueRecordOf } from './analysisSessionDialogueRecord'
import { newsRoundsWiringOf } from './analysisNewsRoundsWiring'
import { newsRoundsFailureCodeOf, newsRoundsInvocationWithIo } from './analysisNewsRoundsIo'
import { dialogueTriggerInputsOf } from './analysisDialogueTriggerInputs'
import { sessionProfileIdForRun, sessionProfileOf } from './analysisSessionProfiles'
import { analysisContentRules, appendContentNotesToDataGaps } from './analysisContentNotes'
import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

import type { AnalysisOrchestratorDeps } from './analysisOrchestratorDeps'
import { inAuthorConversationLane } from './analysisAuthorConversationLane'

type InvocationResult = StructuredModelTaskResult<unknown>

export { analysisModelResolutionPolicy, marketAnalysisInvocationPolicy } from './analysisInvocationPolicy'

export type { AnalysisOrchestratorResult } from './analysisRunTermination'

export function createAnalysisOrchestrator(deps: Readonly<AnalysisOrchestratorDeps>): Readonly<{ run: (input: { analysisRunId: string; signal?: AbortSignal; significanceSignals?: readonly unknown[] }) => Promise<AnalysisOrchestratorResult> }> {
  // 收尾那三段（取消 / 失败 / 至多一条通知）在 `analysisRunTermination`：它们只碰运行行与通知出口。
  const { cancel: terminateCancel, fail: terminateFail, announceRunOutcome } = createRunTermination({
    repository: deps.repository,
    now: deps.now,
    ...(deps.notifyManualFailure === undefined ? {} : { notifyManualFailure: deps.notifyManualFailure }),
    ...(deps.notifyAnalysisNotice === undefined ? {} : { notifyAnalysisNotice: deps.notifyAnalysisNotice })
  })
  // 失败/取消也是一次结束：日志行写完之后，活动条里那一条必须跟着消失，不许残留。
  const cancel = (id: string) => { endRunActivity(id); return terminateCancel(id) }
  const fail = (id: string, status: 'failed' | 'invalid-output', errorCode: string, failureDetailCode?: string) => {
    endRunActivity(id)
    return terminateFail(id, status, errorCode, failureDetailCode)
  }

  async function run(input: { analysisRunId: string; signal?: AbortSignal; significanceSignals?: readonly unknown[] }): Promise<AnalysisOrchestratorResult> {
    const runRecord = deps.repository.getRun(input.analysisRunId)
    if (!runRecord) return { status: 'failed', errorCode: 'analysis-run-not-available' }
    const authorInvocation = deps.authorInvocationFor?.(runRecord) ?? dshAnalysisAuthorFor(runRecord)
    return inAuthorConversationLane(authorInvocation, runRecord.id, (laneHeld) => runClaimed(input, runRecord, authorInvocation, laneHeld))
  }

  async function runClaimed(input: { analysisRunId: string; signal?: AbortSignal; significanceSignals?: readonly unknown[] }, runRecord: AnalysisRun, authorInvocation: Pick<StructuredModelInvocationService, 'invoke'> | undefined, laneHeld: boolean): Promise<AnalysisOrchestratorResult> {
    const startedAt = deps.now()
    const claimed = deps.repository.claimRun(runRecord.id, startedAt, () => {
      const row = deps.repository.runLogRowFor?.(runRecord.id, 'running')
      if (row === undefined) return
      const handle = beginAgentTask({ actorId: row.actorKey, workKey: row.workKey, titleKey: row.titleKey, goal: '', ...(row.titleParams === undefined ? {} : { titleParams: row.titleParams }), ...(row.moduleId === null ? {} : { moduleId: row.moduleId }), detailRef: row.detailRef, occurredAt: startedAt, ...(row.payload === undefined ? {} : { payload: row.payload }) })
      registerAnalysisRunTaskHandle(runRecord.id, handle)
    })
    if (!claimed) return { status: 'failed', errorCode: 'analysis-run-not-available' }
    beginRunActivity(runRecord)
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
    // 产品侧作者：调用前必须有模型，而且**不许是本地/内网模型**（两个出口在 `resolveModelForRunGate` 一处：
    // 解析不出来 vs 解析出来但不许用，各写一遍就会长出两套说法）。
    const gate = authorInvocation === undefined ? await resolveModelForRunGate(deps, runRecord) : undefined
    if (gate?.state === 'refused') return fail(runRecord.id, 'failed', gate.code, gate.detail)
    const runModel = gate?.state === 'proceed' ? gate.model : null
    if (runModel && (runRecord.modelProviderId !== runModel.providerId || runRecord.modelId !== runModel.modelId)) deps.recordRunModel?.(runRecord.id, runModel)

    // 冻结证据的构造（快照哈希、可用事实、变更摘要里的数、语言）在 `analysisFrozenEvidence` 一处。
    beatRun(runRecord.id, 'preparing')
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
    const dshRole = dshAnalysisRoleForTrigger(runRecord.triggerKey, runRecord.moduleId ?? null)
    const isSessionOpenRun = dshRole?.zodiacKey === 'scheduledOpen'
    /** 辰龙档（日历发布解读，含美债利率）：同一套多轮问答，问题与四段标题是发布解读那套。 */
    // 丑牛（`calendarBroadcast`）是 2026-12-10 之后日历发布解读的写作者；`macro-calendar` 是它的旧名，
    // 两处都认，否则日历发布/美债利率那几档认不出「发布解读」这一支（账本触发证据也就不再注入题面）。
    const isCalendarEventRun = dshRole?.zodiacKey === 'macro-calendar' || dshRole?.zodiacKey === 'calendarBroadcast'
    // 按触发键先认档、认不出再按生肖（`sessionProfileIdForRun`，2026-12-10 曲线路径那笔起，
    // 2026-12-13 周档并入同一处）：曲线/路径触发没有「这场发布」；周档跑在同一只子鼠名下，
    // 只看生肖会拿到盘中那六个问题（问「这一拍谁在动」）。
    const sessionProfileId = sessionProfileIdForRun({
      triggerKey: runRecord.triggerKey,
      zodiacKey: dshRole?.zodiacKey
    })
    const isDialogueRun = sessionProfileId !== undefined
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
          // 观测时刻的展示串按读者时区（与校验同一个格式化函数）。
          timeZone: deps.timeZone(),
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
    // 新闻线走四轮问答（用户 2026-12-09）：判据在 `newsInterpretationRoundsRun`，这里只接线。
    // 接线前把作者包一层：每一问先落一行 io、再打一条逐问日志（2026-12-11，见 `analysisNewsRoundsIo`）。
    // 时效线要「评分阶段判出的事件类」（用户 2026-12-14）：读不到就当未知，走默认 72 小时、不猜类别。
    const newsTriggerItemId = (withChange as { trigger?: { itemId?: string } }).trigger?.itemId
    const newsEventKind = newsTriggerItemId === undefined ? undefined : deps.newsEventKindOf?.(newsTriggerItemId)
    const newsRounds = await newsRoundsWiringOf({ run: runRecord, holdsConversationLane: laneHeld, authorInvocation: newsRoundsInvocationWithIo(authorInvocation, { runId: runRecord.id, ...(deps.repository.analysisIo === undefined ? {} : { io: deps.repository.analysisIo }), model, timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs }), snapshot: withChange as never, ...(proseLanguage === undefined ? {} : { proseLanguage }), ...(deps.readingHistory === undefined ? {} : { readingHistory: deps.readingHistory }), ...(newsEventKind === undefined ? {} : { eventKind: newsEventKind }), ...(deps.newsBodyOf === undefined ? {} : { readArticleText: deps.newsBodyOf }), timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs, ...(signal === undefined ? {} : { signal }) })
    let newsRoundsUsed = false
    if (newsRounds !== undefined) {
      if (!newsRounds.ok) return fail(runRecord.id, 'failed', newsRoundsFailureCodeOf(newsRounds.errorCode), newsRounds.detailCode ?? newsRounds.errorCode)
      validated = { ok: true, value: newsRounds.body as never, paragraphs: newsRounds.paragraphs, redactions: [], notApplicable: [], ...(newsRounds.audienceText === undefined ? {} : { audienceText: newsRounds.audienceText }) }
      invocation = { ok: true, output: newsRounds.body as never, providerId: 'dsh', modelId: 'news-rounds', trace: { taskId: runRecord.id, durationMs: 0 } }
      newsRoundsUsed = true
      dialogueUsed = true // 已有输出：跳过下面那次结构化调用与修复轮（与盘口同一条）。
    }
    if (!newsRoundsUsed && deps.sessionDialogue === true && isDialogueRun) {
      const profile = sessionProfileOf(sessionProfileId)
      const invoking = authorInvocation ?? deps.structuredModelInvocation
      // 散文调用：`invoke` 会按 JSON 解析，Q1–Q3 的人话会变成 invalid-json（2026-12-06 真机）。
      const textInvoker = (invoking as { invokeText?: SessionDialogueExecutionInput['invokeText'] }).invokeText
      // 五问自己的细节（切片渲染、每问落 io、日志）在 `analysisSessionDialogueExecution`；
      // 这里只决定「这一档走哪条路」和拿回来的四段怎么落到记录里。
      // 触发输入（账本证据 / 手动读数对照 / 无）的判据只在 `analysisDialogueTriggerInputs` 一处。
      const triggerInputs = dialogueTriggerInputsOf(deps.repository, runRecord, isCalendarEventRun, profile.triggerBrief === true)
      const dialogue = await runSessionOpenDialogueForRun({
        runId: runRecord.id,
        asOf: withChange.asOf,
        facts: (withChange.facts ?? []) as never,
        evidenceRefs: withChange.evidenceRefs ?? [],
        language: proseLanguage ?? 'zh-CN',
        profile, timeZone: deps.timeZone,
        ...triggerInputs,
        ...(textInvoker === undefined ? {} : { invokeText: textInvoker }),
        ...(deps.repository.analysisIo === undefined ? {} : { io: deps.repository.analysisIo }),
        ...(runModel === undefined || runModel === null ? {} : { model: { providerId: runModel.providerId ?? null, modelId: runModel.modelId ?? null } }),
        signal,
        now: deps.now
      })
      // 对话路径要先署名再分支：失败也照样是这只 bot 写的，否则失败行永远「没记录是谁写的」。
      if (dialogue.authorBotId !== undefined) deps.recordRunAuthor?.(runRecord.id, dialogue.authorBotId)
      if (dialogue.kind !== 'ok') {
        // 原因码按事实给（超时就是超时），不一律算成「格式不对」；detail 记哪一问、什么原因、哪个数。
        return fail(runRecord.id, 'failed', dialogueFailureCodeOf(dialogue.reason), dialogueFailureDetailCodeOf(dialogue))
      }
      // 映射成记录（结论三段 + 四段人话）在 `analysisSessionDialogueRecord`：两档形状不同，
      // 编排器只取结果，不在这里判断「哪一段该并进哪一段」。
      const { value } = dialogueRecordOf({ dialogue, profile: sessionProfileOf(dialogue.profileId), repository: deps.repository, run: runRecord, facts: withChange.facts ?? [], observedAt: withChange.asOf })
      // 记账不改结果：写一行台账，写不进去只留日志。模型调用数取 IO 记录的真实条数，不填占位。
      try {
        deps.onCapitalWorkCompleted?.({
          runId: runRecord.id,
          profileId: dialogue.profileId,
          triggerKey: runRecord.triggerKey,
          asOf: withChange.asOf,
          modelCalls: deps.repository.analysisIo?.readByRunId(runRecord.id).length ?? 0,
          facts: (withChange.facts ?? []) as never,
          narrative: (value as { sessionNarrative?: { direction?: string; confidence?: string } }).sessionNarrative ?? null
        })
      } catch {
        // 台账是附带品：它的失败不许变成分析的失败。
      } // 按实际用了哪一档建（14:12 真机：按入参建，结论落成缺口句）
      const withWork = withFearGreedWork(value, { profileId: sessionProfileOf(dialogue.profileId).id, run: runRecord, repository: deps.repository, sessionNarrative: value.sessionNarrative, asOf: withChange.asOf, facts: withChange.facts ?? [], caveats: withChange.caveats ?? [], questionIds: sessionProfileOf(dialogue.profileId).questions.map(question => question.id), answers: dialogue.answers, gaps: dialogue.gaps, selfReview: dialogue.selfReview }) // 寅虎工作记录：只挂事实，不参与判定
      validated = { ok: true, value: withWork, redactions: [], notApplicable: [] }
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
    /**
     * 内容对不上时**只问一次**（用户 2026-12-09）。问过仍不合就照发并标注——绝不判失败。
     * 与 `repaired` 分开记：形状错的重写与内容对不上的回问是两件事，混一个布尔会让第二次形状重写
     * 直接把内容问题判死。
     */
    let contentAsked = false
    /** 问过之后的那一次重跑：内容判据只记注记。 */
    let settleContent = false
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
        beatRun(runRecord.id, 'analyzing')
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
        completeAnalysisCall(deps.repository.analysisIo?.complete, {
          id: ioRecord.id, ok: invocation.ok, callKind,
          ...(invocation.ok ? { output: invocation.output } : { errorCode: invocation.errorCode })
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
      validated = line.validate(JSON.stringify(invocation.output), frozenEvidence, triggerFocus, {
        ...lineContext,
        // 身份行只算一次（这里），校验与发布读同一句：冻结证据没有标题/发布时刻，线内推不出来。
        ...(newsRule === undefined ? {} : { identityLine: newsRule.identityLine }),
        ...(settleContent ? { settleContent: true } : {})
      })
      // 内容对不上：**问一次**，然后用它的改正版本（用户 2026-12-09）。
      if (!validated.ok && analysisContentRules.has(String(validated.rule ?? '')) && !contentAsked
        && callsSpent < analysisUpstreamRetryPolicy.maximumCallsPerRun) {
        contentAsked = true
        nextCallKind = 'repair'
        messages = [...messages, ...repairMessage(validated, invocation.output)]
        continue
      }
      // 问过仍不合：照发——同一份输出再校验一次，这次内容判据只记注记、不拦。
      if (!validated.ok && analysisContentRules.has(String(validated.rule ?? '')) && contentAsked && !settleContent) {
        settleContent = true
        validated = line.validate(JSON.stringify(invocation.output), frozenEvidence, triggerFocus, {
          ...lineContext,
          ...(newsRule === undefined ? {} : { identityLine: newsRule.identityLine }),
          settleContent: true
        })
      }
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
    // 身份行由代码前置（2026-12-03/12-07）：新闻线读校验算好的三段，市场线（自动舆情走这条）
    // 前置到 `conclusion.summary`。两处都必须在建 newsView 与 persist 之前完成。
    const validatedParagraphs = validated.ok && 'paragraphs' in validated ? validated.paragraphs : undefined
    const identityLine = validated.ok ? (validated.identityLine ?? newsRule?.identityLine) : undefined
    if (validated.ok && identityLine !== undefined && validatedParagraphs === undefined) {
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
        conclusion: {
          summary: validatedParagraphs?.summary
            ?? (validated.value as { conclusion?: { summary?: string } }).conclusion?.summary
            ?? ''
        },
        // 新闻线写在 `what.evidenceRefId`，市场线写在 `evidenceRefs` 数组。
        evidenceRefs: Array.isArray((validated.value as { evidenceRefs?: unknown }).evidenceRefs)
          ? (validated.value as { evidenceRefs: unknown[] }).evidenceRefs.filter(
            (id): id is string => typeof id === 'string' && id.length > 0
          )
          : [(validated.value as { what?: { evidenceRefId?: string } }).what?.evidenceRefId].filter(
            (id): id is string => typeof id === 'string' && id.length > 0
          )
      }
      : validated.ok ? validated.value : undefined
    // 判据只认校验侧拼进去的那一句（`validated.identityLine`），不在这里另算一遍。
    const newsRuleForCheck = identityRuleForCheck(newsRule, validated.ok ? validated.identityLine : undefined)
    const newsProblem = newsRoundsUsed || newsView === undefined ? undefined : newsIdentityRejectionOf(newsRuleForCheck, newsView)
    // 内容对不上不判失败（用户 2026-12-09）：拼身份行 + 记一行，两件事都在 `settleNewsIdentity`。
    if (newsProblem !== undefined && validated.ok) settleNewsIdentity(newsProblem, newsRuleForCheck?.identityLine, validated.value, runRecord.id)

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
      if (planIo) completeSessionPlanCall(deps.repository.analysisIo?.complete, { id: planIo.id, kind: plan.kind })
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
    // 内容注记：问过仍对不上的地方照发，读者在「数据缺口」里看到一句事实（拼接不算卡）。
    // 正文与段落一个字都不动——这条注记只说「有一处没核对到」，不替模型改判。
    const contentNotes = validated.contentNotes
    if (contentNotes !== undefined && contentNotes.length > 0) {
      const value = validated.value as { conclusion?: { dataGaps?: readonly string[] } }
      if (value.conclusion !== undefined) {
        validated = {
          ...validated,
          value: {
            ...(validated.value as Record<string, unknown>),
            conclusion: appendContentNotesToDataGaps(value.conclusion, contentNotes, proseLanguage ?? 'zh-CN')
          }
        }
      }
      console.log(JSON.stringify({
        marker: 'MI_ANALYSIS_CONTENT_NOTE',
        analysisRunId: runRecord.id,
        rules: contentNotes.map((note) => note.rule)
      }))
    }
    // A removed prohibited value is recorded rather than silently dropped: the
    // conclusion stays usable, and the run says what was taken out and where.
    if (validated.redactions.length > 0) console.log(formatUnsafeOutputRedaction(runRecord.id, validated.redactions))
    // 「不适用」也要留痕：规则这次没判（无腿的规则、快照里没有这条腿），静默放过等于把
    // 「没判」画成「判过了」。
    logRulesNotApplicable(runRecord.id, validated.notApplicable ?? [])
    if (signal.aborted) return cancel(runRecord.id)

    beatRun(runRecord.id, 'persisting')
    const persisted = await persistRunWithDiagnostics(runRecord.id, () => line.persist(runRecord, validated.value, {
        // 新闻线的三段（含身份行）由校验算好、原样交给 persist：发布侧不再自己拼一次，
        // 两处各算一份就是 2026-12-07 那次「拼进去的和校验要的不是同一句」。
        ...(validatedParagraphs === undefined ? {} : { paragraphs: validatedParagraphs }),
        repository: deps.repository,
        snapshot,
        now: deps.now(), timeZone: deps.timeZone(),
        idFactory: deps.idFactory,
        ...(proseLanguage === undefined ? {} : { proseLanguage }),
        ...(validated.identityLine === undefined ? {} : { identityLine: validated.identityLine }),
        ...(deps.recordDragonHall === undefined ? {} : { recordDragonHall: deps.recordDragonHall }),
        ...(deps.recordNewsDeepReview === undefined ? {} : { recordNewsDeepReview: deps.recordNewsDeepReview }),
        ...(deps.recordNewsMaterials === undefined ? {} : { recordNewsMaterials: deps.recordNewsMaterials }),
        ...(deps.notifyNewsArrivalFromMaterials === undefined ? {} : { notifyNewsArrivalFromMaterials: deps.notifyNewsArrivalFromMaterials }),
        ...(deps.notifyAnalysisConclusion === undefined ? {} : { notifyAnalysisConclusion: deps.notifyAnalysisConclusion }),
        ...(deps.newsPushMagnitudeOf === undefined ? {} : { newsPushMagnitudeOf: deps.newsPushMagnitudeOf }),
        // 结论推送的具名留痕：缺省落到 console 的 MI_* marker（与本文件其它诊断同一形态）。
        logPushDiagnostic: deps.logPushDiagnostic ?? defaultPushDiagnostic
    }))
    if (!persisted.ok) {
      // 真实原因进库：下一步查「为什么存盘失败」不必再靠猜（2026-12-11 那 12 条连异常都没有）。
      return fail(runRecord.id, 'failed', MARKET_ANALYSIS_ERROR_CODES.storageFailed, persisted.detail)
    }
    // 日志那一行已经写进去了：推送这一步发生在 persist 里面，所以「通知中」只在这里报一次，
    // 紧接着按「先写库、再 finish」把它从活动条移除。
    beatRun(runRecord.id, 'notifying')
    endRunActivity(runRecord.id)
    if (retried) deps.repository.retry?.record(runRecord.id, 'succeeded')
    // A success may end a failure episode; the decision is made once, from the same rows the notices
    // are judged from, so "recovered" and "still failing" can never both be true.
    await announceRunOutcome(runRecord.triggerKey)
    return { status: 'succeeded' }
  }

  return { run }
}
