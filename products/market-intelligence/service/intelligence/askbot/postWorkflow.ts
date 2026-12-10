import { writeAskBotWorkLog, type AskBotRecord } from './askBotWorkLogSink'
import type { WorkLogStore } from '../store/workLogStore'

/**
 * 巳蛇发帖台（§13.3，产品侧工作流）：**程序驱动多轮问、交付、落库**。
 *
 * **这一层不认识触发源**（用户 2026-12-10：工作流是标准件、触发源可插拔）：它只认三样输入——
 * 素材/意图（`goal`）、发起会话（`caller`）、交付方式（`deliver`）；不认识频道、手机、`channelId`。
 * 现在唯一的触发源是祖师爷，以后看板/手动/定时接上来，核心一行不改。
 *
 * 平台只给原语：`ask(text)` 问一句话拿正文、`deliver(text, key)` 把一段文本投给发起会话。
 * 问几轮、投几次、推不推、怎么落，全在这一层——平台不解释这些。
 *
 * 流程（问法决定哪段是成稿，不靠标记、不切分、不猜）：
 * 1. Q1 派活：素材 + 意图 + 「这是要发给读者的那条」→ 回来的正文原样 `deliver`（**只投这一条**）；
 * 2. Q2 追问：「把判断过程单独交我一份，不进正文」→ 原文写进记录的 `processText`；
 * 3. 落库：`work_key=askbot:<requestKey>`，一行；写失败不影响已投出去的稿。
 *
 * **不投署名**（用户 2026-12-10：「署名是最没用的」）：成稿之外不再追加任何作者名/来源行，
 * 成稿正文里也不带作者名。读者看到的只有那一条正文。
 *
 * 边界：Q1 空 = 这单没有可发的输出（不投半稿）；Q2 空最多再追问一次，仍空记 `processText: null`；
 * 同一 requestKey 重放不新增行、不多投（本进程内一次 + 库唯一键两重）。
 */
export type PostWorkflowContext = Readonly<{
  requestKey: string
  botName: string
  goal: string
  /** 发起会话的上下文：缺任一项就拒，不许猜「投给谁」。 */
  caller: Readonly<{ sessionId?: string; dispatchId?: string }>
  /**
   * 问一句。目标**被驳回**时不是给稿子，而是给一句「这单不能出，卡在 X」；
   * 程序不解析正文，所以这个类别必须由问话的结果显式带出来（`rejected: true`），
   * 不许从文字里猜。
   */
  ask: (text: string) => Promise<string | Readonly<{ text: string; rejected: true }>>
  /** 投一条到发起会话；`key` 用来区分同一单里的多次投递的幂等。 */
  deliver: (text: string, key: string, source: Readonly<{ sourceType: string; sourceId: string }>) => Promise<void>
  /**
   * 异常回报：发帖台**一条都不投**，把「哪一类 + 目标原话」交回平台，由**触发源**去说。
   * 台词归触发源的文案键，工作流不改写成读者文案。
   */
  report: (failure: Readonly<{ code: PostFailureCode; text?: string }>) => Promise<void>
}>

/**
 * 异常路径的四类原因（各自一句人话）：读者侧只在这四种情况下收到「失败了，卡在 X」。
 * Q2 空与记录写失败**不算异常**——成稿已经投出去了，读者不受影响。
 */
export const POST_FAILURE_CODES = ['q1-empty', 'target-unavailable', 'timeout', 'deliver-failed', 'draft-rejected'] as const
export type PostFailureCode = (typeof POST_FAILURE_CODES)[number]

export type PostWorkflowOutcome =
  | Readonly<{ status: 'delivered'; record: 'written' | 'duplicate' | 'absent' }>
  | Readonly<{ status: 'failed'; code: PostFailureCode }>
  | Readonly<{ status: 'duplicate' }>

export const POST_WORKFLOW_MAX_ASKS = 3

/**
 * 投递来源标识（唯一常量，别散在调用点）：投递出口按它写入 `channel_delivery_attempts` 的
 * `source_type`，事后才能按某条判断反查「这帖子发没发」。`source_id` 用这单的 `requestKey`。
 */
export const POST_DELIVERY_SOURCE_TYPE = 'askbot-post'

export function questionOne(goal: string): string {
  return [
    `把这次要发的内容写出来：${goal}`,
    '这是要发给读者的那一条——只写读者要看的正文，第一行就是正文本身。',
    '不要写你的分析过程、判断依据、工作笔记或任何内部分节标题，也不要署名。',
    '纯文本：不要星号、井号、分隔线或表格。'
  ].join('\n')
}

export const QUESTION_TWO = '另外，把这一稿的判断过程单独交我一份，不进正文；没有就回空。'

function textOf(answer: string | Readonly<{ text: string }>): string {
  return typeof answer === 'string' ? answer : answer.text
}

function sourceOf(context: PostWorkflowContext): Readonly<{ sourceType: string; sourceId: string }> {
  return Object.freeze({ sourceType: POST_DELIVERY_SOURCE_TYPE, sourceId: context.requestKey })
}

export function createPostWorkflow(input: Readonly<{
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
  /** 失败句解析器：键与两语由产品文案表提供，工作流不拼句子。 */
  failureText?: (code: PostFailureCode) => string
  now?: () => number
}>): Readonly<{
  run: (context: PostWorkflowContext) => Promise<PostWorkflowOutcome>
}> {
  const handled = new Set<string>()
  return Object.freeze({
    async run(context: PostWorkflowContext): Promise<PostWorkflowOutcome> {
      // 调用者上下文缺失：投不回去，也不许猜。
      if (context.caller.sessionId === undefined || context.caller.dispatchId === undefined) {
        throw new Error('caller-context-missing')
      }
      // 进程内重放（DSH 重试）先挡一次：不重复投、不重复问。
      if (handled.has(context.requestKey)) return Object.freeze({ status: 'duplicate' })
      handled.add(context.requestKey)

      async function reportFailure(code: PostFailureCode, text?: string): Promise<PostWorkflowOutcome> {
        // 异常路径：发帖台不投任何东西（成稿只属于成功路径），把原因交回平台。
        try {
          await context.report(text === undefined ? { code } : { code, text })
        } catch {
          // 回报失败也不能反向变成一次投递。
        }
        return Object.freeze({ status: 'failed', code })
      }

      let answer: string | Readonly<{ text: string; rejected: true }>
      try {
        answer = await context.ask(questionOne(context.goal))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message.includes('timeout')) return reportFailure('timeout')
        if (message.includes('target-unavailable') || message.includes('not-found') || message.includes('unknown-bot')) return reportFailure('target-unavailable')
        throw error
      }
      // 驳回：Q1 那句就是原因，原样交回报；不投、不问 Q2、不写记录行。
      if (typeof answer === 'object' && answer !== null && 'rejected' in answer && answer.rejected === true) {
        // 驳回留痕：一条 refused 记录（payload 的 deliverable 就是 Q1 原因原文，processText 为 null），
        // 但**不投、不问 Q2**——要不要通知读者由平台按「有没有读者在等」决定。
        try {
          writeAskBotWorkLog(input.workLog, {
            kind: 'post', status: 'refused', processText: null, deliverable: answer.text,
            botName: context.botName, requestKey: context.requestKey, at: input.now?.() ?? Date.now()
          })
        } catch (error) {
          console.warn('askbot-record-failed', { requestKey: context.requestKey, message: error instanceof Error ? error.message : String(error) })
        }
        return reportFailure('draft-rejected', answer.text)
      }
      const draft = (typeof answer === 'string' ? answer : answer.text).trim()
      if (draft === '') {
        // 没有输出可发：不投半稿，回报「这单没拿到成稿」。
        return reportFailure('q1-empty')
      }

      // 1) 成稿：原样投，不追加、不裁剪。投不出去才是异常。
      try {
        await context.deliver(draft, `${context.requestKey}:post`, sourceOf(context))
      } catch {
        return reportFailure('deliver-failed')
      }
      // 2) 过程：最多再追问一次；仍空就是 absent（记 null，不写空串）。
      let processText = textOf(await context.ask(QUESTION_TWO)).trim()
      let asks = 2
      if (processText === '' && asks < POST_WORKFLOW_MAX_ASKS) {
        asks += 1
        processText = textOf(await context.ask(QUESTION_TWO)).trim()
      }

      // 3) 落库：交付不等记录——写失败只记日志，不撤回、不重派。
      const record: AskBotRecord = {
        kind: 'post',
        processText: processText === '' ? null : processText,
        deliverable: draft,
        botName: context.botName,
        requestKey: context.requestKey,
        at: input.now?.() ?? Date.now()
      }
      try {
        const outcome = writeAskBotWorkLog(input.workLog, record)
        return Object.freeze({ status: 'delivered', record: outcome === 'written' ? 'written' : outcome === 'duplicate' ? 'duplicate' : 'absent' })
      } catch (error) {
        console.warn('askbot-record-failed', {
          requestKey: context.requestKey,
          message: error instanceof Error ? error.message : String(error)
        })
        return Object.freeze({ status: 'delivered', record: 'absent' })
      }
    }
  })
}
