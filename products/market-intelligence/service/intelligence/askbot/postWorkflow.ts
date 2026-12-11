import { createHash } from 'node:crypto'

import type { AskBotWorkflow, AskBotWorkflowContext } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'
import type { AskOtherResult } from '@platform/desktop/main/bypassEmbed/askBotCrossAsk'
import { POST_QUESTION_TIMEOUT_MS, POST_TOTAL_BUDGET_MS, postStepLabel, withQuestionDeadline } from './postWorkflowTimeouts'
import {
  GROUP_HOST_BOT, buildDissolveRequestGoal, buildGroupRequestGoal, groupMemberNames, parseGroupReply,
  runGroupKickoff, runGroupNotice
} from './publishGroupRequest'

import { WRITER_ID_BY_STYLE, agentRoleOf, writerRoles, type AgentRole } from '../../../contracts/agentRoles'
import type { AppendVersionInput, CreatePostInput, PublishAttemptResult } from '../../../contracts/publishBoard'

import { writeAskBotWorkLog } from './askBotWorkLogSink'
import type { WorkLogStore } from '../store/workLogStore'

/**
 * 巳蛇发帖台（§13.3，产品侧工作流）：**分段问答**——每问只要一小段，程序按五段拼接。
 *
 * 为什么分段（用户 2026-12-10 定）：一次让它写全篇，它就会写成报告，而且长回答会被执行层
 * 120 秒上限掐断。分段还有白捡的好处：段边界天然存在，`segmentPositions` 不用解析正文。
 *
 * 问序：Q0 闸 → Q1 标题 → Q2 身份句 → Q3 事实 → Q4 观点 → Q5 预判 → Q6 钩子 →
 * Q7 回执六项（固定标签行）→ Q8 过程（可选）。
 * 每段空 → 重问一次 → 仍空 → `incomplete`，整单停、零投递。只判形状，不判内容好坏。
 *
 * 边界：驳回零投递；超长照发不截断（记录 `overLength:true`）；写库失败只记日志、不重投；
 * 同 `requestKey` 重放不新增；正文末尾没有任何署名（系统也不追加）。
 */
export const POST_FAILURE_CODES = ['incomplete', 'target-unavailable', 'timeout', 'deliver-failed', 'draft-rejected'] as const
export type PostFailureCode = (typeof POST_FAILURE_CODES)[number]

export type PostWorkflowOutcome =
  | Readonly<{ status: 'delivered'; record: 'written' | 'duplicate' | 'absent' }>
  | Readonly<{ status: 'failed'; code: PostFailureCode }>
  | Readonly<{ status: 'duplicate' }>

/** Q0 重问 1 ＋ Q0.5 版面重问 1 ＋ Q1–Q6 各 2 ＋ Q7 重问 1 ＋ Q8 1 ＝ 19（上限，成功一次通常 10 问）。 */
export const POST_WORKFLOW_MAX_ASKS = 13

// 提示词与解析器搬到 postWorkflowPrompts（主文件只留编排）；这里再导出，调用方 import 不变。
import {
  CANDIDATES_QUESTION, COMPACT_MATERIAL_LABEL, FULL_MATERIAL_LABEL, GATE_STYLE_QUESTION, RECEIPT_LABELS,
  compactMaterial, parseGateAndStyle, parseReceipt, parseReviewVerdict, parseWriterSegments, pickQuestion,
  reviewQuestion, withContext, writerPrompt
} from './postWorkflowPrompts'
export {
  CANDIDATES_QUESTION, FULL_MATERIAL_LABEL, GATE_STYLE_QUESTION, RECEIPT_LABELS, compactMaterial,
  parseGateAndStyle, parseReceipt, parseReviewVerdict, parseWriterSegments, pickQuestion, reviewQuestion,
  withContext, writerPrompt
}
export type { ReceiptFields, ReceiptLabel } from './postWorkflowPrompts'

import { postFailureSummary, postObjectOf, postRecordOf, postSuccessSummary } from './postWorkflowRecord'
import { writeDeliveredRows } from './postWorkflowBoard'

/** 三套版面：只改写法，不新增角色（见技能「三套版面」）。 */
export const POST_STYLES = ['qinglin', 'molin', 'jinlin'] as const
export type PostStyle = (typeof POST_STYLES)[number]


/** 留痕写口（表已建，见 `publishBoardStore`）：投递成功后才调用，失败只记日志、不重投。 */
export type PublishBoardRecorder = Readonly<{
  createPost: (input: CreatePostInput) => void
  appendVersion: (input: AppendVersionInput) => 'written' | 'existing'
  /** 读已落库的帖子（重放时看群是否已建过；真 store 的 getPost 结构兼容）。 */
  getPost?: (postId: string, version?: number) => Readonly<{ groupName?: string; groupFallback?: 0 | 1 }> | null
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

/** 白鳞：出候选的那一个——按表找（不在 style 映射里的那个），不写死 id。 */
function candidateWriterRole(): AgentRole {
  const styleIds = new Set<string>(Object.values(WRITER_ID_BY_STYLE))
  return writerRoles.find((entry) => !styleIds.has(entry.agentId)) ?? writerRoles[0]!
}

// 一帖一群的请求与回执只有一处实现（publishGroupRequest）；这里 re-export，调用方 import 不变。
export { GROUP_HOST_BOT, buildGroupRequestGoal } from './publishGroupRequest'

export function createPostWorkflow(input: Readonly<{
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
  /** 留痕写口；没注入就只记日志（发帖照常，记录缺一行）。 */
  board?: PublishBoardRecorder
  now?: () => number
  /** 用例注入小值用；生产走上面的常量。 */
  questionTimeoutMs?: number
  totalBudgetMs?: number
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
      // 平台已在入口按 origin 拒过没有来源的调用；到这里仍缺会话/派发就不许猜频道。
      await context.reportFailure({ code: 'caller-context-missing' })
      return
    }
    // 进程内重放（DSH 重试）先挡一次：不重复投、不重复问。
    if (handled.has(context.requestKey)) return
    handled.add(context.requestKey)

    /**
     * 素材标题：平台那笔落地后由上下文带下来（`materialTitle`）；**不从 goal 文本里抠**——
     * 那行是拼给人读的，不是字段。本地按可选读，缺了就降级并留原因（不许空、不许 `{}`）。
     */
    const materialTitle = (context as AskBotWorkflowContext & Readonly<{ materialTitle?: string }>).materialTitle
    const { object, objectFallback } = postObjectOf(materialTitle)
    /** 失败摘要要点名卡在哪一步：每问前更新，失败时取最后一个。 */
    let lastStep = 'Q0'

    /**
     * 写一行 `mi_work_log`：失败也写（Chief 2026-12-11：殿上那格不许只有「打卡」没有内容）。
     * 写失败只记日志，**不影响已经投出去的稿**（不重投、不撤回）。
     */
    function writeRecord(entry: Readonly<{
      status: 'succeeded' | 'refused' | 'failed'
      deliverable: string
      processText: string | null
      summary: string
      summaryFallback?: string
    }>): void {
      try {
        writeAskBotWorkLog(input.workLog, postRecordOf({
          ...entry,
          botName: context.botName,
          requestKey: context.requestKey,
          at: input.now?.() ?? Date.now(),
          object,
          ...(objectFallback === undefined ? {} : { objectFallback })
        }))
      } catch (error) {
        console.warn('askbot-record-failed', {
          requestKey: context.requestKey,
          message: error instanceof Error ? error.message : String(error)
        })
      }
    }

    /** 一帖一群：建成的群名。**失败路径也要解散**（2026-12-11 真机：建了群、超时失败，群挂着没散）。 */
    let groupNameForCleanup: string | undefined
    let groupDissolved = false
    const dissolveGroupQuietly = async (): Promise<void> => {
      const name = groupNameForCleanup
      if (name === undefined || groupDissolved) return
      groupDissolved = true
      try {
        const dissolved = await withAskOtherDeadline(
          context.askOther({ botName: GROUP_HOST_BOT, goal: buildDissolveRequestGoal(name) })
        )
        log('ask-bot-post-step', {
          requestKey: context.requestKey, step: 'group-dissolve', chars: 0,
          outcome: dissolved.ok ? 'ok' : 'failed', ms: 0,
          ...(dissolved.ok ? {} : { code: dissolved.code })
        })
      } catch (error) {
        console.warn('askbot-group-dissolve-failed', {
          requestKey: context.requestKey,
          message: error instanceof Error ? error.message : String(error)
        })
      }
    }

    const totalBudgetMs = input.totalBudgetMs ?? POST_TOTAL_BUDGET_MS
    const questionTimeoutMs = input.questionTimeoutMs ?? POST_QUESTION_TIMEOUT_MS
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
      // 走 report：失败也写记录、也解散群（不许留垃圾群）；读者文案点名卡在哪一步。
      void report('timeout', `卡在「${postStepLabel(lastStep)}」这一步超时了（整单超过 ${Math.round(totalBudgetMs / 1000)} 秒）`)
    }, totalBudgetMs)
    watchdog.unref?.()

    /** 跨 bot 问话的单问闸：超时就当 `timeout` 码，调用方照旧按 `ok/code` 判断。 */
    const withAskOtherDeadline = async (work: Promise<AskOtherResult>): Promise<AskOtherResult> => {
      const raced = await withQuestionDeadline(work, questionTimeoutMs)
      return raced.ok ? raced.value : { ok: false, code: 'timeout' }
    }

    async function report(code: PostFailureCode, detail?: string): Promise<void> {
      // 异常路径：发帖台不投任何东西（成稿只属于成功路径），把原因交回平台。
      stopWatchdog()
      logCost()
      // 失败也留一行记录（失败也必须有摘要）；先写库再收尾，解散再慢也不耽误这一行。
      writeRecord({
        status: code === 'draft-rejected' ? 'refused' : 'failed',
        deliverable: '',
        processText: null,
        summary: postFailureSummary(code, lastStep, detail)
      })
      // 失败也要收尾：建过群就解散（失败只记日志，不影响已经判定的失败）。
      await dissolveGroupQuietly()
      await context.reportFailure(detail === undefined ? { code } : { code, detail })
    }

    const startedAt = input.now?.() ?? Date.now()
    const clock = (): number => input.now?.() ?? Date.now()
    /**
     * 成本计数（用户 2026-12-11：先量出真实数字再谈省）：内容调用次数与输入/输出字符。
     * 平台没给 token 数，所以只记字符并标 `estimated:true`——**不编 token**。群操作另计，不算内容调用。
     */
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
    const askWithStatus = context.askWithStatus === undefined
      ? async (text: string): Promise<Readonly<{ text: string; status: 'ok' | 'empty' | 'timeout' | 'failed' }>> =>
        ({ text: await context.ask(text), status: 'ok' })
      : context.askWithStatus
    const logStep = (step: string, chars: number, outcome: string, ms: number): void => {
      log('ask-bot-post-step', { requestKey: context.requestKey, step, chars, outcome, ms })
    }
    const overBudget = (): boolean => clock() - startedAt > POST_TOTAL_BUDGET_MS

    async function ask(step: string, question: string): Promise<string | undefined> {
      lastStep = step
      if (overBudget()) {
        log('ask-bot-post-step', { requestKey: context.requestKey, step, chars: question.length, outcome: 'budget-exceeded', ms: clock() - startedAt })
        await report('timeout', `卡在「${postStepLabel(step)}」这一步超时了`)
        return undefined
      }
      if (finished) return undefined
      const begin = clock()
      const raced = await withQuestionDeadline(askWithStatus(question), questionTimeoutMs)
      if (!raced.ok) {
        logStep(step, question.length, 'timeout', clock() - begin)
        await report('timeout', `卡在「${postStepLabel(step)}」这一步超时了`)
        return undefined
      }
      const result = raced.value
      cost.calls += 1
      cost.inputChars += question.length
      cost.outputChars += result.text.length
      logStep(step, question.length, result.status, clock() - begin)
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

    // 初判＋版面（合成一问）：第一问带**全文素材**；回「能：版面」才写，回「不能」就驳回。
    const compact = compactMaterial({ goal: context.goal, ...(materialTitle === undefined ? {} : { materialTitle }) })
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

    // 建群（一帖一群）：Q0 通过后请小道童建群；拿不到整行 GROUP: → groupFallback=1，照常写稿，不卡发帖。
    // 同一 requestKey 只建一次：重放时先读已落库的 group_name。
    let groupName: string | undefined = input.board?.getPost?.(context.requestKey)?.groupName
    groupNameForCleanup = groupName
    let groupFallback: 0 | 1 = 0
    if (groupName === undefined) {
      const begin = clock()
      const members = groupMemberNames(input.roles === undefined ? {} : { roles: input.roles })
      for (const agentId of members.missing) {
        console.warn('askbot-group-member-unmapped', { requestKey: context.requestKey, agentId })
      }
      const groupGoal = buildGroupRequestGoal(context.requestKey, members.names)
      const created = overBudget()
        ? { ok: false as const, code: 'budget-exceeded' }
        : await withAskOtherDeadline(context.askOther({ botName: GROUP_HOST_BOT, goal: groupGoal }))
      const parsed = created.ok && created.status === 'ok' ? parseGroupReply(created.text) ?? undefined : undefined
      log('ask-bot-post-step', {
        requestKey: context.requestKey, step: 'group-create', chars: groupGoal.length,
        outcome: parsed === undefined ? 'failed' : 'ok', ms: clock() - begin,
        ...(created.ok ? {} : { code: created.code })
      })
      if (parsed === undefined) groupFallback = 1
      else {
        groupName = parsed
        groupNameForCleanup = parsed
        // 每个任务群都要有公告：让宿主设一次（失败只 warn，不卡建群与发帖）。
        await runGroupNotice({ requestKey: context.requestKey, groupName: parsed, overBudget, askOther: context.askOther, withDeadline: withAskOtherDeadline, logStep, now: clock })
        // 刚建的群是空壳：请宿主在群里发一条开场（素材＋问题原样），让这单在群里可见。
        await runGroupKickoff({
          requestKey: context.requestKey, groupName: parsed, material: context.goal,
          overBudget, askOther: context.askOther, withDeadline: withAskOtherDeadline,
          logStep, now: clock
        })
        // 第 1 段：建群成功即登记（幂等）；roomId 暂缺，member 的交付待结构化来源补。
        input.registerTaskGroup?.({ name: parsed, createdAt: new Date(clock()).toISOString(),
          members: members.names.map((name) => ({ name, deliverable: '' })), roomId: null })
      }
    }


    // 白鳞 3 个候选（多选一＝「不写报告」的关键）；不回 → 这单不写，正常路径不许巳蛇代憋观点。
    lastStep = '白鳞候选'
    const candidatesAsk = withContext(compact, CANDIDATES_QUESTION, COMPACT_MATERIAL_LABEL)
    const candidatesBegin = clock()
    const offered = overBudget()
      ? { ok: false as const, code: 'budget-exceeded' }
      : await withAskOtherDeadline(context.askOther({ botName: candidateWriterRole().title, goal: candidatesAsk }))
    cost.calls += 1
    cost.inputChars += candidatesAsk.length
    if (offered.ok) cost.outputChars += offered.text.length
    logStep('白鳞候选', candidatesAsk.length, offered.ok ? offered.status : `other:${offered.code}`, clock() - candidatesBegin)
    if (!offered.ok || offered.status !== 'ok' || offered.text.trim() === '') {
      await report('target-unavailable', '白鳞没交候选')
      return
    }

    // 选观点（巳蛇）：从候选里挑一个、写成卡；写手只按卡写。
    lastStep = '选观点'
    const card = await ask('选观点', withContext(compact, pickQuestion(offered.text), COMPACT_MATERIAL_LABEL))
    if (card === undefined) return
    const cardText = card.trim()
    if (cardText === '') { await report('incomplete'); return }

    // 写手六段（标题与身份句也归写手，巳蛇不代笔）；不回/超时/空/段数不对 → 保底问巳蛇并记 writer_fallback。
    lastStep = '写四段'
    const writerCandidate = WRITER_ID_BY_STYLE[chosenStyle]
    const prompt = writerPrompt(compact, chosenStyle, cardText)
    const writerBegin = clock()
    const delegated = overBudget()
      ? { ok: false as const, code: 'budget-exceeded' }
      : await withAskOtherDeadline(context.askOther({ botName: agentRoleOf(writerCandidate).title, goal: prompt }))
    cost.calls += 1
    cost.inputChars += prompt.length
    if (delegated.ok) cost.outputChars += delegated.text.length
    logStep('写四段', prompt.length, delegated.ok ? delegated.status : `other:${delegated.code}`, clock() - writerBegin)
    let writerId: string | undefined = writerCandidate
    let writerFallback: 0 | 1 = 0
    let parts = delegated.ok && delegated.status === 'ok' ? parseWriterSegments(delegated.text) : null
    if (parts === null) {
      writerId = undefined
      writerFallback = 1
      const own = await ask('写四段', prompt)
      if (own === undefined) return
      parts = own.trim() === '' ? null : parseWriterSegments(own)
      if (parts === null) { await report('incomplete'); return }
    }

    // 拼接五段：标题／事实（身份句并入事实段末）／观点／预判／钩子；段位置直接算出来。
    const blocks = [
      { segment: 'title', text: parts.title },
      { segment: 'fact', text: `${parts.fact}\n${parts.identity}` },
      { segment: 'opinion', text: parts.opinion },
      { segment: 'forecast', text: parts.forecast },
      { segment: 'hook', text: parts.hook }
    ] as const
    const segments: Array<Readonly<{ segment: string; start: number; end: number }>> = []
    let cursor = 0
    for (const block of blocks) {
      segments.push(Object.freeze({ segment: block.segment, start: cursor, end: cursor + block.text.length }))
      cursor += block.text.length + 2
    }
    const body = blocks.map((block) => block.text).join('\n\n')
    const personaSentencePos = segments[1]!.start + parts.fact.length + 1
    const overLength = body.length > 280

    // 审稿＋数字校核＋回执（一次问清，过程并入）。只有它**显式**写「结论：不发」才不投；其余照发。
    lastStep = '审稿核数'
    const reviewAnswer = await ask('审稿核数', withContext(compact, reviewQuestion(body), COMPACT_MATERIAL_LABEL))
    if (reviewAnswer === undefined) return
    const verdict = parseReviewVerdict(reviewAnswer)
    const receipt = parseReceipt(reviewAnswer)
    if (!receipt.parsed) console.warn(JSON.stringify({ marker: 'receipt-unparsed', requestKey: context.requestKey }))
    if (!verdict.deliverable) { await report('draft-rejected', verdict.reason ?? '审稿判了不发'); return }
    const processText = reviewAnswer.trim()
    /** 回执六项（拆不出就是空对象）：记录与摘要共用同一份。 */
    const receiptFields = receipt.parsed ? receipt.fields : {}

    // 成稿**原样**投：不加署名、不加任何追加（用户 2026-12-10「署名是最没用的」）。
    if (finished) return // watchdog 已判超时：零投递（不许超时之后还把稿发出去）。
    lastStep = 'deliver'
    const posted = await context.deliver(body, 'deliverable', { sourceType: POST_DELIVERY_SOURCE_TYPE, sourceId: context.requestKey })
    if (!posted.ok) { await report('deliver-failed', posted.code); return }

    // 留痕（设计 §5.34）：投递成功后才写——三行都交给 postWorkflowBoard（写失败只记日志、不重投）。
    if (input.board !== undefined && context.caller.sessionId !== undefined) {
      writeDeliveredRows({
        board: input.board,
        requestKey: context.requestKey,
        channelId: context.caller.sessionId,
        ...(groupName === undefined ? {} : { groupName }),
        groupFallback,
        at: input.now?.() ?? Date.now(),
        title: parts.title,
        body,
        paragraphs: blocks.map((block) => block.text),
        segments,
        overLength,
        style: chosenStyle,
        styleDefaulted,
        personaSentencePos,
        personaText: parts.identity,
        ...(writerId === undefined ? {} : { writerId }),
        writerFallback,
        receipt: receiptFields
      })
    }

    // 收尾：投递成功后请小道童解散群；失败只记日志，不影响帖子与投递结果。
    if (groupName !== undefined) {
      try {
        const begin = clock()
        const dissolveGoal = buildDissolveRequestGoal(groupName)
        const dissolved = await withAskOtherDeadline(context.askOther({ botName: GROUP_HOST_BOT, goal: dissolveGoal }))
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

    logCost()
    // 工作日志：过程与「拆不出的回执」都只进记录；对象＋两行摘要让殿上那格读得出「写了什么、发没发」。
    writeRecord({
      status: 'succeeded',
      processText: processText === '' ? null : processText,
      deliverable: body,
      ...postSuccessSummary(receiptFields['判断'])
    })
    stopWatchdog()
  }
}

/**
 * `deliver(text, part?, source?)` 已由平台接上（提交 e0b78384b，逐层原样下传）。
 * `source_type` 用平台闭集里的 `agent-notify`（不开新产品档，否则会绕开内容去重的既有保证）。
 */
export const POST_DELIVERY_SOURCE_TYPE = 'agent-notify'
