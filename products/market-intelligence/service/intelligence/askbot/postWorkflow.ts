import { createHash } from 'node:crypto'

import type { AskBotWorkflow, AskBotWorkflowContext } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'
import type { AskOtherResult } from '@platform/desktop/main/bypassEmbed/askBotCrossAsk'
import { POST_GROUP_CREATE_TIMEOUT_MS, POST_QUESTION_TIMEOUT_MS, POST_TOTAL_BUDGET_MS, postStepLabel, withQuestionDeadline } from './postWorkflowTimeouts'
import { type GroupCreateOutcome, createGroupWithProbes } from './groupCreate'
import {
  GROUP_HOST_BOT, buildDissolveRequestGoal, buildGroupRequestGoal, endNoticeGoal, groupMemberNames, parseGroupReply, planGroupName,
  runGroupKickoff
} from './publishGroupRequest'
import { CANDIDATE_BOT, capturePostOutline, createStallNudge, dispatchParallel, outlineQuestion, OUTLINE_TIMEOUT_MS } from './postParallelBaton'
import { batonHintsFromChat } from './postCardTraces'
import { type AgentRole } from '../../../contracts/agentRoles'
import type { AppendVersionInput, CreatePostInput, PublishAttemptResult, PublishPostState } from '../../../contracts/publishBoard'

import { publishFactOf } from './postPublishFact'
import { groupMaterialInputs } from './postGroupMaterial'
import { writeAskBotWorkLog } from './askBotWorkLogSink'
import type { WorkLogStore } from '../store/workLogStore'

/**
 * 巳蛇发帖台（§13.3）：初判 → 建群＋公告＋开场 → 等群里交定稿 → 投递 → 解散。
 * 群里能自己写完（约 4 分钟），工作流只判能不能写、建群、等定稿、投出去、收尾；驳回零投递，超长照发，重放不新增，正文无署名。
 */
export const POST_FAILURE_CODES = ['incomplete', 'target-unavailable', 'timeout', 'deliver-failed', 'draft-rejected'] as const
export type PostFailureCode = (typeof POST_FAILURE_CODES)[number]

export type PostWorkflowOutcome =
  | Readonly<{ status: 'delivered'; record: 'written' | 'duplicate' | 'absent' }>
  | Readonly<{ status: 'failed'; code: PostFailureCode }>
  | Readonly<{ status: 'duplicate' }>

/** Q0 重问 1＋Q0.5 1＋Q1–Q6 各 2＋Q7 1＋Q8 1＝19（上限，成功一次通常 10 问）。 */
export const POST_WORKFLOW_MAX_ASKS = 13

import {
  GATE_STYLE_QUESTION, draftFetchQuestion, parseFetchedDraft, parseGateAndStyle, parseGroupConclusion,
  parseGroupState, withContext
} from './postWorkflowPrompts'
export { GATE_STYLE_QUESTION, draftFetchQuestion, parseFetchedDraft, parseGateAndStyle, parseGroupState, withContext }
export type { ReceiptFields, ReceiptLabel } from './postWorkflowPrompts'

import {
  appendAskBotRecord, postFailureSentence, postFailureSummary, postHalfDoneSummary, postObjectOf,
  postReceivedSummary, postRunningSummary, postStepHumanOf, postSuccessNoticeSummary, withReceivedPrefix,
  type AskBotRecordInput
} from './postWorkflowRecord'
import { writeDeliveredPost } from './postWorkflowBoard'
import { createGroupDissolver } from './postWorkflowDissolve'
import { publishedResultOf } from '@platform/desktop/main/composition/publishChannelPostTool'
import {
  DRAFT_POLL_EXTRA_ATTEMPTS, DRAFT_POLL_INTERVAL_MS, DRAFT_POLL_MAX_ATTEMPTS, pollForDraft, selfPublishMissingText
} from './postWorkflowFetch'

/** 三套版面：只改写法，不新增角色（见技能「三套版面」）。 */
export const POST_STYLES = ['qinglin', 'molin', 'jinlin'] as const
export type PostStyle = (typeof POST_STYLES)[number]

/** 留痕写口（表已建，见 `publishBoardStore`）：投递成功后才调用，失败只记日志、不重投。 */
export type PublishBoardRecorder = Readonly<{
  createPost: (input: CreatePostInput) => void
  appendVersion: (input: AppendVersionInput) => 'written' | 'existing'
  /** 读已落库的帖子（重放看群建过没；也用于「以账为准」）；真 store 结构兼容。 */
  getPost?: (postId: string, version?: number) => Readonly<{ groupName?: string; groupRoomId?: string; groupFallback?: 0 | 1 }> | null
  /** 投递尝试（以账为准：有 sent 就算发成了）；真 store 才有。 */
  recentAttempts?: (limit?: number) => readonly Readonly<{ postId: string; result: string }>[]
  /** 库里所有群名：判重名用（同题材两单不许同名）。 */
  listGroupNames?: () => readonly string[]
  /** 本单换群名：重放遇到旧命名群（一帖·…）时另建新群，旧群一个字节不动。 */
  setGroupName?: (postId: string, groupName: string) => void
  /** 第一次按名读到群 id 时回填（2026-12-13）：之后按 id 读，重名也不会读错群。 */
  setGroupRoomId?: (postId: string, roomId: string, nowMs?: number) => void
  /** 把留痕三段补进这一版（工具先写三表，这里后补）。 */
  setVersionTraces?: (postId: string, version: number, traces: Readonly<Record<string, unknown>>) => void
  /** 开单即落行（2026-12-13：进行中的单在库里什么都没有，抽屉只能「数据未上报」）。 */
  openPost?: (input: Readonly<{ id: string; at?: number; originRef?: string }>) => 'opened' | 'existing'
  /** 推进数据层状态；行不存在返回 absent，不凭空造。 */
  setPostState?: (postId: string, state: PublishPostState, nowMs?: number) => 'updated' | 'absent'
  /** 发布那一刻补全开单时那行空版本（不插第二行）。 */
  fillOpenedVersion?: (input: AppendVersionInput) => 'filled' | 'absent'
  appendAttempt: (input: Readonly<{
    postId: string
    version: number
    judgmentRef?: string
    attemptedAt: number
    channelId: string
    result: PublishAttemptResult
    failureCode?: string
    failureMessage?: string
    attemptNo: number
    externalMessageId?: string
    sourceLinks?: readonly string[]
  }>) => 'written' | 'existing'
}>

const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex')

export { GROUP_HOST_BOT, buildGroupRequestGoal } from './publishGroupRequest'

/**
 * 自动解散群的总开关（用户 2026-12-11 定：暂时都留着，后面有用）。
 * 代码保留、默认不调用；要开回来改这一个常量。群名照常记进 group_name。
 */
export const AUTO_DISSOLVE = false

export function createPostWorkflow(input: Readonly<{
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
  /** 留痕写口；没注入就只记日志（发帖照常，记录缺一行）。 */
  board?: PublishBoardRecorder
  now?: () => number
  /** 用例注入小值用；生产走上面的常量。 */
  questionTimeoutMs?: number
  totalBudgetMs?: number
  /** 轮询取稿的间隔（生产 60 秒；用例注入小值）。做成参数只为用例不等一分钟。 */
  pollIntervalMs?: number
  /** 轮询取稿的最多次数（生产 5；**不许无限轮询**）。 */
  pollMaxAttempts?: number
  /** 解散撞配额时等一个窗口再重试一次（生产 60 秒；用例注入小值）。 */
  quotaWaitMs?: number
  /** 巳蛇自己发（2026-12-12）：开单拿凭据、等群里「已发出」、不补发。默认关，旧链路不变。 */
  selfPublish?: boolean
  /** 用例注入一张缺角色的表（验证「缺一个写手也照常建群」）；生产不传，走角色表本身。 */
  roles?: readonly AgentRole[]
  /** 任务群登记（第 1 段）：建群成功那一刻写一行，供 10 分钟扫描；不注入就不登记。 */
  registerTaskGroup?: (input: Readonly<{
    name: string
    createdAt: string
    members: readonly Readonly<{ name: string; deliverable: string }>[]
    roomId?: string | null
    deadlineAt?: string | null
    log?: (event: string, fields?: Record<string, unknown>) => void
  }>) => void
}>): AskBotWorkflow {
  const handled = new Set<string>()
  return async function run(context: AskBotWorkflowContext): Promise<void> {
    if (context.caller.sessionId === undefined || context.caller.dispatchId === undefined) {
      await context.reportFailure({ code: 'caller-context-missing' })
      return
    }
    if (handled.has(context.requestKey)) return
    handled.add(context.requestKey)
    // 开单即落行（2026-12-13 用户截图：进行中的单打开是空的）。只加这一步，发布与投递语义不变。
    input.board?.openPost?.({ id: context.requestKey, at: (input.now ?? Date.now)(), originRef: context.requestKey })

    // 素材标题由上下文带下来（materialTitle）；不从 goal 文本里抠（那行是拼给人读的，不是字段）。

    const materialTitle = (context as AskBotWorkflowContext & Readonly<{ materialTitle?: string }>).materialTitle
    const { object, objectFallback } = postObjectOf(materialTitle)
    /** 失败摘要要点名卡在哪一步：每问前更新，失败时取最后一个。 */
    let lastStep = 'Q0'
    /** 群里那份结论（驳回／终止／完成），拿到就进失败摘要与手机那条；**不参与发不发**。 */
    let groupConclusion: string | undefined
    let lastChatLine: string | undefined

    // 写一行 mi_work_log：失败也写；写失败只记日志，不影响已经投出去的稿（不重投、不撤回）。

    function writeRecord(entry: AskBotRecordInput): void {
      appendAskBotRecord({
        workLog: input.workLog,
        entry,
        botName: context.botName,
        requestKey: context.requestKey,
        at: input.now?.() ?? Date.now(),
        object,
        ...(objectFallback === undefined ? {} : { objectFallback })
      })
    }

    /** 一帖一群：建成的群名。**失败路径也要解散**（2026-12-11 真机：建了群、超时失败，群挂着没散）。 */
    let groupNameForCleanup: string | undefined
    let noticeFailure: string | undefined // 公告没设上：失败通知里必须写出来（2026-12-12 真机：空公告跑了一整晚）
    /** 开跑那行是否已写：失败/驳回时决定终态用 rev2 还是 rev1。 */
    let runningWritten = false, receivedWritten = false

    const totalBudgetMs = input.totalBudgetMs ?? POST_TOTAL_BUDGET_MS
    const questionTimeoutMs = input.questionTimeoutMs ?? POST_QUESTION_TIMEOUT_MS
    const pollIntervalMs = input.pollIntervalMs ?? DRAFT_POLL_INTERVAL_MS
    const pollMaxAttempts = input.pollMaxAttempts ?? DRAFT_POLL_MAX_ATTEMPTS
    const quotaWaitMs = input.quotaWaitMs ?? 60_000
    /** 整单 watchdog：**到点无论卡在哪一步**都判超时；成功/失败时清掉，不许泄漏。 */
    let finished = false
    let watchdog: ReturnType<typeof setTimeout> | undefined
    const stopWatchdog = (): void => {
      finished = true
      if (watchdog !== undefined) { clearTimeout(watchdog); watchdog = undefined }
    }
    watchdog = setTimeout(() => {
      if (finished) return
      finished = true
      context.log('ask-bot-post-step', {
        requestKey: context.requestKey, step: 'watchdog', chars: 0, outcome: 'budget-exceeded', ms: totalBudgetMs
      })
      void report('timeout', postFailureSentence({ step: 'watchdog', ...(plannedGroupName === '' ? {} : { groupName: plannedGroupName }) }))
    }, totalBudgetMs)
    watchdog.unref?.()

    /** 撞配额不抬限额：等一个窗口（默认 60 秒）再重试一次；仍失败只记日志。 */
    const waitMs = (ms: number): Promise<void> => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

    const withAskOtherDeadline = async (work: Promise<AskOtherResult>): Promise<AskOtherResult> => {
      const raced = await withQuestionDeadline(work, questionTimeoutMs)
      return raced.ok ? raced.value : { ok: false, code: 'timeout' }
    }

    async function report(code: PostFailureCode, detail?: string, options?: { keepGroup?: boolean }): Promise<void> {
      // 账本优先（2026-12-12 真机：稿已到手机，群里没喊 PUBLISHED:ok 就报了「没出稿」）。
      const fact = publishFactOf(input.board, context.requestKey)
      if (fact === 'sent') {
        stopWatchdog(); logCost()
        writeRecord({ status: 'succeeded', revision: runningWritten ? 3 : 2, deliverable: '', processText: null, summary: '成稿成功（账本已记：已发出） · 手机已送达', boardNotified: 1 as const, deliveryStatus: 'sent' as const, step: 'final' as const, ...(groupNameForCleanup === undefined ? {} : { groupName: groupNameForCleanup }) })
        log('ask-bot-post-step', { requestKey: context.requestKey, step: 'ledger-override', chars: 0, outcome: 'sent', ms: 0 })
        return
      }
      if (fact === 'draft') detail = `${detail === undefined ? '' : `${detail}；`}稿在群里，没发出去`
      stopWatchdog()
      logCost()
      writeRecord({
        status: code === 'draft-rejected' ? 'refused' : 'failed',
        revision: runningWritten ? 3 : receivedWritten ? 2 : 1,
        deliverable: '',
        processText: null,
        summary: postFailureSummary(code, lastStep, detail, {
          ...(groupNameForCleanup === undefined ? {} : { groupName: groupNameForCleanup }),
          ...(lastChatLine === undefined ? {} : { lastChat: lastChatLine }), ...(groupNameForCleanup === undefined || groupConclusion === undefined ? {} : { conclusion: groupConclusion }),
          receivedAt
        }),
        boardNotified: 1 as const, deliveryStatus: 'none' as const, step: 'final' as const, ...(groupNameForCleanup === undefined ? {} : { groupName: groupNameForCleanup }) // 殿正在写即 1；这单没走到投递 → none
      })
      if (groupNameForCleanup !== undefined) void await context.askOther({ botName: GROUP_HOST_BOT, goal: endNoticeGoal(groupNameForCleanup, detail ?? code) }).catch(() => undefined); if (AUTO_DISSOLVE && options?.keepGroup !== true) await dissolver.dissolveQuietly(groupNameForCleanup) // 退出前先告诉群「本单结束」
      const failureDetail = detail === undefined || noticeFailure === undefined
        ? detail : `${detail}（群公告没设上：${noticeFailure}）`
      const verdict = groupNameForCleanup !== undefined && failureDetail !== undefined
        ? `群里结论：${groupConclusion ?? '结论未交'} · ${failureDetail}`
        : failureDetail
      await context.reportFailure(verdict === undefined ? { code } : { code, detail: verdict })
    }

    const startedAt = input.now?.() ?? Date.now()
    const clock = (): number => input.now?.() ?? Date.now()
    // 成本计数：只记字符并标 estimated:true，不编 token；群操作另计，不算内容调用。

    const cost = { calls: 0, inputChars: 0, outputChars: 0, retries: 0 }
    let costLogged = false
    const logCost = (): void => {
      if (costLogged) return
      costLogged = true
      log('ask-bot-post-cost', {
        requestKey: context.requestKey, calls: cost.calls, inputChars: cost.inputChars,
        outputChars: cost.outputChars, retries: cost.retries,
        totalMs: clock() - startedAt, estimated: true
      })
    }
    /** 每问一行（2026-12-11：卡住时日志里一片空白，查不出停在哪一步）。成功、空、超时、失败都记。 */
    /** 旧假上下文没有新端口时的退路：日志空转、问话退回 `ask`（终态按 ok/空处理）。 */
    const log = context.log === undefined ? (): void => undefined : context.log

    const dissolver = createGroupDissolver({
      requestKey: context.requestKey, askOther: context.askOther,
      withDeadline: withAskOtherDeadline, waitMs, quotaWaitMs, log
    })
    const askWithStatus = context.askWithStatus === undefined
      ? async (text: string): Promise<Readonly<{ text: string; status: 'ok' | 'empty' | 'timeout' | 'failed' }>> =>
        ({ text: await context.ask(text), status: 'ok' })
      : context.askWithStatus
    // ms／who 可缺：量不到耗时、认不出人的那一棒就不写这两格（屏上不画占位符）。
    const timeline: Array<{ at: number; step: string; ms?: number; outcome: string; who?: string }> = []
    /**
     * 时间线只记**人干活的六棒**（2026-12-13 口径纠正，用户「后续呢」之后）：
     * 初判／出候选／选观点／写正文／审稿／发布。
     *
     * 建群、设公告、群内开场、并行派发、`draft-poll` 每轮、催进度、收口**一律不进**——
     * 那是机器在等，不是人在做；六格位置被基建占满之后，真正的六棒反而进不来。
     * 同一棒只记一次；超过六条不再追加（原型就是六行）。
     */
    const baton = (step: string, ms?: number, who?: string): void => {
      const label = postStepLabel(step)
      if (timeline.length >= 6) return
      if (timeline.some((entry) => entry.step === label)) return
      // ms／who 只有**量到／认清**时才写；没有就不写这一格（屏上不画占位符）。
      timeline.push({ at: clock(), step: label, ...(ms === undefined ? {} : { ms }), outcome: 'ok', ...(who === undefined ? {} : { who }) })
      input.board?.setVersionTraces?.(context.requestKey, 1, { timeline: [...timeline] })
    }
    const logStep = (step: string, chars: number, outcome: string, ms: number): void => {
      log('ask-bot-post-step', { requestKey: context.requestKey, step, chars, outcome, ms })
    }
    const overBudget = (): boolean => clock() - startedAt > POST_TOTAL_BUDGET_MS

    async function ask(step: string, question: string): Promise<string | undefined> {
      lastStep = step
      if (overBudget()) {
        log('ask-bot-post-step', { requestKey: context.requestKey, step, chars: question.length, outcome: 'budget-exceeded', ms: clock() - startedAt })
        await report('timeout', postFailureSentence({ step, ...(groupNameForCleanup === undefined ? {} : { groupName: groupNameForCleanup }) }))
        return undefined
      }
      if (finished) return undefined
      const begin = clock()
      const raced = await withQuestionDeadline(askWithStatus(question), questionTimeoutMs)
      if (!raced.ok) {
        logStep(step, question.length, 'timeout', clock() - begin)
        await report('timeout', postFailureSentence({ step, ...(groupNameForCleanup === undefined ? {} : { groupName: groupNameForCleanup }) }))
        return undefined
      }
      const result = raced.value
      cost.calls += 1
      cost.inputChars += question.length
      cost.outputChars += result.text.length
      logStep(step, question.length, result.status, clock() - begin)
      if (step === '初判+版面') baton('baton-verdict', clock() - begin, context.botName)
      if (result.status === 'timeout') { await report('timeout'); return undefined }
      if (result.status === 'failed') { await report('target-unavailable'); return undefined }
      return result.text
    }

    /** 一段：空 → 重问一次 → 仍空 → incomplete（整单停）。已报告过失败的直接 undefined。 */
    async function segment(step: string, question: string): Promise<string | undefined> {
      const first = await ask(step, question)
      if (first === undefined) return undefined
      if (first.trim() !== '') return first.trim()
      const second = await ask(step, question)
      if (second === undefined) return undefined
      if (second.trim() !== '') return second.trim()
      await report('incomplete')
      return undefined
    }

    const stored = input.board?.getPost?.(context.requestKey)
    const storedGroupName = stored?.groupName
    const groupRoomId = stored?.groupRoomId
    const groupPlan = planGroupName({
      requestKey: context.requestKey, now: clock(),
      ...(materialTitle === undefined ? {} : { materialTitle }),
      ...(storedGroupName === undefined ? {} : { storedName: storedGroupName }),
      ...(input.board?.listGroupNames === undefined ? {} : { takenNames: input.board.listGroupNames() })
    })
    const plannedGroupName = groupPlan.name
    const selfPublish = input.selfPublish === true
    if (groupPlan.legacySkipped) console.warn('askbot-group-legacy-skip', { requestKey: context.requestKey, groupName: storedGroupName })

    receivedWritten = true
    const receivedAt = new Date(clock()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    writeRecord({ status: 'running', revision: 1, deliverable: '', processText: null, summary: postReceivedSummary(), step: 'accepted' })

    let gateAnswer = await ask('初判+版面', withContext(context.goal, GATE_STYLE_QUESTION))
    if (gateAnswer === undefined) return
    if (gateAnswer.trim() === '') {
      cost.retries += 1
      gateAnswer = await ask('初判+版面', withContext(context.goal, GATE_STYLE_QUESTION))
      if (gateAnswer === undefined) return
      if (gateAnswer.trim() === '') { await report('incomplete'); return }
    }
    const gate = parseGateAndStyle(gateAnswer)
    if (!gate.allowed) { await report('draft-rejected', gate.reason ?? ''); return }
    const chosenStyle = gate.style
    const styleDefaulted = gate.styleDefaulted
    runningWritten = true
    writeRecord({ status: 'running', revision: 2, deliverable: '', processText: null, summary: `已收到 ${receivedAt} · ${postRunningSummary(plannedGroupName)}`, step: 'working' })

    let kickoffReply: Readonly<{ ok: boolean; text: string }> | undefined
    let groupName: string | undefined = groupPlan.reuse ? groupPlan.name : undefined
    groupNameForCleanup = groupName
    let groupFallback: 0 | 1 = 0
    if (groupName === undefined) {
      const begin = clock()
      const members = groupMemberNames(input.roles === undefined ? {} : { roles: input.roles })
      for (const agentId of members.missing) {
        console.warn('askbot-group-member-unmapped', { requestKey: context.requestKey, agentId })
      }
      const groupGoal = buildGroupRequestGoal(plannedGroupName, members.names)
      const createdGroup = overBudget() // 建群慢：90 秒闸＋补问两次（真机 40 秒才建成，回执没赶上）
        ? Object.freeze({ name: undefined, late: false, code: 'budget-exceeded' }) as GroupCreateOutcome
        : await createGroupWithProbes({
          hostName: GROUP_HOST_BOT, goal: groupGoal, askOther: context.askOther,
          deadline: (work) => withQuestionDeadline(work, POST_GROUP_CREATE_TIMEOUT_MS),
          overBudget, log, requestKey: context.requestKey
        })
      const parsed = createdGroup.name, createdCode = createdGroup.code
      if (createdGroup.late && parsed !== undefined) console.warn(JSON.stringify({ marker: 'group-late-receipt', requestKey: context.requestKey, groupName: parsed }))
      log('ask-bot-post-step', { requestKey: context.requestKey, step: 'group-create', chars: groupGoal.length, outcome: parsed === undefined ? 'failed' : 'ok', ms: clock() - begin, ...(createdCode === undefined ? {} : { code: createdCode }) })
      if (parsed === undefined) groupFallback = 1
      else {
        groupName = parsed; groupNameForCleanup = parsed
        if (groupPlan.legacySkipped) input.board?.setGroupName?.(context.requestKey, parsed) // 换名写老 post 行（新单的行由发布工具建）
        const noticeStatus = createdGroup.notice
        if (noticeStatus?.status === 'fail') noticeFailure = noticeStatus.reason ?? 'not-acknowledged'
        // setup-only＝设了但读不回来：按已设上处理，只留证据。
        if (noticeStatus?.status !== 'ok' || noticeStatus.reason === 'setup-only') {
          console.warn('askbot-group-notice-unverified', { requestKey: context.requestKey, groupName: parsed })
        }
        log('ask-bot-post-step', { requestKey: context.requestKey, step: 'group-notice', outcome: noticeStatus?.status === 'fail' ? 'failed' : 'ok' })
        const kickoff = await runGroupKickoff({
          requestKey: context.requestKey, groupName: parsed, material: context.goal,
          ...(materialTitle === undefined ? {} : { materialTitle }),
          overBudget, askOther: context.askOther, withDeadline: withAskOtherDeadline,
          logStep, now: clock
        })
        kickoffReply = kickoff
        const parallelBegin = clock()
        const parallel = await dispatchParallel({ requestKey: context.requestKey, groupName: parsed, gateAnswer, askOther: context.askOther, withDeadline: withAskOtherDeadline, overBudget, logStep, now: clock })
        if (parallel.ok) baton('baton-candidates', clock() - parallelBegin, CANDIDATE_BOT)
        cost.calls += 1 + parallel.calls; cost.inputChars += kickoff.chars + parallel.chars; if (kickoff.ok) cost.outputChars += kickoff.text.length
        input.registerTaskGroup?.({ name: parsed, createdAt: new Date(clock()).toISOString(),
          members: members.names.map((name) => ({ name, deliverable: '' })), roomId: null })
      }
    }

    lastStep = 'draft-fetch'
    if (kickoffReply === undefined) {
      lastStep = 'group-create'
      await report('incomplete', postFailureSentence({ step: 'group-create' }))
      return
    }
    const kickoffText = kickoffReply.ok ? kickoffReply.text : ''
    groupConclusion = kickoffText === '' ? undefined : parseGroupConclusion(kickoffText)
    log('ask-bot-post-step', {
      requestKey: context.requestKey, step: 'group-kickoff', chars: kickoffText.length,
      outcome: kickoffReply.ok ? 'ok' : 'failed', ms: 0
    })
    if (!kickoffReply.ok) {
      await report('timeout', postFailureSentence({ step: 'draft-fetch', ...(groupNameForCleanup === undefined ? {} : { groupName: groupNameForCleanup }) }))
      return
    }
    const stallNudge = createStallNudge({ requestKey: context.requestKey, groupName: groupName ?? '', askOther: context.askOther, logStep })
    const fetched = await pollForDraft({
      initialText: kickoffText,
      ...(groupName === undefined ? {} : { groupName }),
      requestKey: context.requestKey, askOther: context.askOther,
      withDeadline: withAskOtherDeadline, log, waitMs,
      intervalMs: pollIntervalMs,
      maxAttempts: pollMaxAttempts,
      ...(selfPublish ? { mode: 'publish' as const } : {}),
      ...(selfPublish ? { onReviewPassed: async () => {
        baton('baton-review', undefined, context.botName)
        log('ask-bot-post-step', { requestKey: context.requestKey, step: 'publish-reviewed' })
      } } : {}),
      extraAttempts: DRAFT_POLL_EXTRA_ATTEMPTS,
      quotaWaitMs,
      // 2026-12-13：先读群原文，宿主那一问只当闹钟（读不到才退回转述）。
      ...groupMaterialInputs({
        ...(context.readGroupTail === undefined ? {} : { readGroupTail: context.readGroupTail }),
        ...(groupRoomId === undefined ? {} : { groupRoomId }),
        backfillRoomId: (roomId) => {
          try { input.board?.setGroupRoomId?.(context.requestKey, roomId, clock()) } catch { console.warn('askbot-group-room-id-write-failed', { requestKey: context.requestKey }) }
        }
      }),
      overBudget,
      now: clock,
      onPoll: ({ attempt, outcome, chars, ms, lastSpeaker, chatLines, recentLines }) => { if (publishedResultOf(context.requestKey)?.status !== 'sent') void stallNudge(outcome); log('ask-bot-post-step', {
        requestKey: context.requestKey, step: 'draft-poll', chars, outcome, ms, attempt,
        ...(chatLines > 0 ? { chatLines } : {}), ...(recentLines === undefined ? {} : { recentLines }),
        ...(lastSpeaker === undefined ? {} : { lastSpeaker })
      }) }
    })
    // 选观点／写正文这两棒：群里认得出就给一行（认不出不补、不占位）。
    for (const hint of batonHintsFromChat(fetched.chat)) baton(hint.step, undefined, hint.who)
    if (fetched.draft !== undefined) baton('baton-write')
    // 稿到了：数据层状态推到 review（进行中的单在抽屉里也能看出走到哪一段）。
    input.board?.setPostState?.(context.requestKey, 'review', clock())
    // 留痕先问（拿到定稿就问答，不等发布），写库推迟到版本行建好之后。
    let pendingTraces: Record<string, unknown> | undefined
    await capturePostOutline({ requestKey: context.requestKey, askOutline: async () => { let text; for (let i = 0; i < 2 && text === undefined; i += 1) { const raced = await withQuestionDeadline(askWithStatus(outlineQuestion()), OUTLINE_TIMEOUT_MS); if (raced.ok && raced.value.status === 'ok') text = raced.value.text } return text }, askTarget: '巳蛇 · 新闻编辑部', board: { setVersionTraces: (_postId: string, _version: number, traces: Record<string, unknown>) => { pendingTraces = traces } }, timeline, members: groupMemberNames(input.roles === undefined ? {} : { roles: input.roles }).names, reviewRounds: fetched.attempts, chat: fetched.chat, log })
    // 大纲与开工卡都问过了 → ready（可发）；发出去之后由记录侧推到 published。
    input.board?.setPostState?.(context.requestKey, 'ready', clock())
    groupConclusion = fetched.conclusion ?? groupConclusion
    lastChatLine = fetched.chat.at(-1)?.lines.at(-1) ?? lastChatLine
    if (fetched.publishFailure !== undefined) {
      await report('incomplete', `群里没发出去：${fetched.publishFailure}`, { keepGroup: true })
      return
    }
    if (selfPublish && fetched.published === true) {
      if (groupNameForCleanup !== undefined) input.board?.setGroupName?.(context.requestKey, groupNameForCleanup) // post 行建好后才补群名（建群那一刻是 UPDATE 0 行）
      const done = publishedResultOf(context.requestKey)
      const at = new Date(done?.at ?? clock()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
      const ok = done?.status === 'sent'
      if (!fetched.reviewPassed) console.warn(JSON.stringify({ marker: 'published-without-review', requestKey: context.requestKey }))
      if (pendingTraces !== undefined) input.board?.setVersionTraces?.(context.requestKey, 1, pendingTraces)
      input.board?.setVersionTraces?.(context.requestKey, 1, {
        ...(fetched.chat.length === 0 ? {} : { groupChat: fetched.chat }),
        ...(fetched.cardLines.length === 0 ? {} : { groupCard: fetched.cardLines }),
        groupReview: fetched.review, ...fetched.cardTraces
      })
      writeRecord({ status: 'succeeded', revision: runningWritten ? 3 : 2, deliverable: '', processText: null, summary: `成稿成功（巳蛇自发布） · 手机${ok ? '已送达' : '结果不明'} · ${at}`, boardNotified: 1, deliveryStatus: ok ? 'sent' : 'unconfirmed', deliveryAt: at, step: 'final' })
    logCost(); stopWatchdog()
      return
    }
    if (selfPublish && fetched.published !== true) {
      await report('incomplete', fetched.cardMissing ? '开工卡没交齐（素材／问题／受众／标的／传导／读数／观点／论证／钱／身份／心情／版面）' : selfPublishMissingText(fetched), { keepGroup: true })
      return
    }
    const groupState = parseGroupState(fetched.lastText)
    if (!groupState.parsed) {
      console.warn(JSON.stringify({ marker: 'state-unparsed', requestKey: context.requestKey }))
    }
    log('ask-bot-post-step', {
      requestKey: context.requestKey, step: 'draft-fetch', chars: fetched.lastText.length,
      outcome: fetched.draft === undefined ? 'failed' : 'ok', ms: 0,
      attempts: fetched.attempts, stateMembers: groupState.members.length
    })
    const finalText = fetched.draft
    if (finalText === undefined) {
      if (fetched.refusal !== undefined) {
        await report('draft-rejected', fetched.refusal, { keepGroup: true })
        return
      }

      const quiet = !fetched.sawSpeaker
      const revising = fetched.revisionRounds > 0
      await report('incomplete', quiet
        ? `群里没有动静，可能是 @ 没生效（${fetched.attempts} 次问下来一个角色都没发言）`
        : revising
          ? `还在改稿（第 ${fetched.revisionRounds} 轮），没等到定稿`
          : postFailureSentence({ step: 'draft-fetch', ...(groupName === undefined ? {} : { groupName }) }), { keepGroup: true })
      return
    }

    const titleLine = (finalText.split('\n')[0] ?? '').trim()
    const body = finalText
    const paragraphs = finalText.split(/\n{2,}/u).map((part) => part.trim()).filter((part) => part !== '')
    const segments: Array<Readonly<{ segment: string; start: number; end: number }>> = [
      Object.freeze({ segment: 'title', start: 0, end: titleLine.length }),
      Object.freeze({ segment: 'body', start: titleLine.length + 1, end: body.length })
    ]
    const overLength = body.length > 280

    if (finished) return // watchdog 已判超时：零投递。
    lastStep = 'deliver'
    const deliverBegin = clock()
    const posted = await context.deliver(body, 'deliverable', { sourceType: POST_DELIVERY_SOURCE_TYPE, sourceId: context.requestKey })
    // 投递也是链上一环：成或不成都要有一条（2026-12-13：时间线到 parallel-dispatch 就断了）。
    baton('baton-publish', clock() - deliverBegin, context.botName)
    if (!posted.ok) {
      // 半成：稿成了就是成，手机没送到不改这个事实；帖子栏照旧「成稿成功」，手机栏写清哪种没送到。

      const delivery = /no-channel|unconfigured|disabled/u.test(posted.code) ? 'no-channel' : 'failed'
      const at = new Date(clock()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
      writeRecord({ status: 'succeeded', revision: runningWritten ? 3 : receivedWritten ? 2 : 1, deliverable: body, processText: null, ...postHalfDoneSummary({ delivery, deliveryReason: posted.code, at, receivedAt }), boardNotified: 1, deliveryStatus: delivery, deliveryAt: at, step: 'final' })
      console.warn(JSON.stringify({ marker: 'post-half-done', requestKey: context.requestKey, missing: 'delivery', code: posted.code }))
      stopWatchdog()
      await context.reportFailure({ code: 'deliver-failed', detail: posted.code }) // 读者那边一句人话：稿在、没送到
      return
    }

    if (input.board !== undefined && context.caller.sessionId !== undefined) {
      writeDeliveredPost({
        board: input.board, requestKey: context.requestKey, channelId: context.caller.sessionId ?? '',
        ...(groupName === undefined ? {} : { groupName }), groupFallback, at: input.now?.() ?? Date.now(),
        title: titleLine, body, paragraphs, segments, overLength, style: chosenStyle, styleDefaulted,
        ...(groupState.parsed ? { groupState: groupState.members } : {}),
        ...(fetched.chat.length === 0 ? {} : { groupChat: fetched.chat })
      })
    }

    if (AUTO_DISSOLVE && groupName !== undefined) {
      try {
        const begin = clock()
        const dissolveGoal = buildDissolveRequestGoal(groupName)
        const dissolved = await dissolver.dissolveWithQuotaRetry(dissolveGoal)
        log('ask-bot-post-step', {
          requestKey: context.requestKey, step: 'group-dissolve', chars: dissolveGoal.length,
          outcome: dissolved.ok ? 'ok' : 'failed', ms: clock() - begin,
          ...(dissolved.ok ? {} : { code: dissolved.code })
        })
      } catch (error) {
        log('ask-bot-post-step', {
          requestKey: context.requestKey, step: 'group-dissolve', chars: 0, outcome: 'failed',
          ms: clock() - startedAt, message: error instanceof Error ? error.message : String(error)
        })
      }
    }

    writeRecord({
      status: 'succeeded', step: 'final',
      revision: runningWritten ? 3 : receivedWritten ? 2 : 1,
      processText: null,
      deliverable: body,
      ...postSuccessNoticeSummary({ at: new Date(clock()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }), receivedAt })
    })
    if (pendingTraces !== undefined) input.board?.setVersionTraces?.(context.requestKey, 1, pendingTraces)
    logCost(); stopWatchdog()
  }
}

/**
 * `deliver(text, part?, source?)` 已由平台接上（提交 e0b78384b，逐层原样下传）。
 * `source_type` 用平台闭集里的 `agent-notify`（不开新产品档，否则会绕开内容去重的既有保证）。
 */
export const POST_DELIVERY_SOURCE_TYPE = 'agent-notify'
