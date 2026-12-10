import { writeAskBotWorkLog, currentRoleNameOf, type AskBotRecord } from './askBotWorkLogSink'
import type { WorkLogStore } from '../store/workLogStore'

/**
 * 巳蛇发帖台（§13.3，产品侧工作流）：**程序驱动多轮问、推频道、落库**。
 *
 * 平台只给原语：`ask(text)` 问一句话拿正文、`deliver(text, key)` 把一段文本投给发起会话。
 * 问几轮、投几次、推不推、怎么落，全在这一层——平台不解释这些。
 *
 * 流程（问法决定哪段是成稿，不靠标记、不切分、不猜）：
 * 1. Q1 派活：素材 + 意图 + 「这是要发给读者的那条」→ 回来的正文原样 `deliver`；
 * 2. 署名：成稿之后**另投一条**，内容只有一行「—— <当前角色名>」；成稿那条里不出现作者名；
 * 3. Q2 追问：「把判断过程单独交我一份，不进正文」→ 原文写进记录的 `processText`；
 * 4. 落库：`work_key=askbot:<requestKey>`，一行；写失败不影响已投出去的稿。
 *
 * 边界：Q1 空 = 这单没有可发的输出（不投半稿）；Q2 空最多再追问一次，仍空记 `processText: null`；
 * 同一 requestKey 重放不新增行、不多投（本进程内一次 + 库唯一键两重）。
 */
export type PostWorkflowContext = Readonly<{
  requestKey: string
  botName: string
  goal: string
  /** 调用者上下文：缺任一项就拒，不许猜频道。 */
  caller: Readonly<{ sessionId?: string; dispatchId?: string }>
  ask: (text: string) => Promise<string>
  /** 投一条到发起会话；`key` 用来区分两次投递（成稿 / 署名）的幂等。 */
  deliver: (text: string, key: string, source: Readonly<{ sourceType: string; sourceId: string }>) => Promise<void>
}>

export type PostWorkflowOutcome =
  | Readonly<{ status: 'delivered'; record: 'written' | 'duplicate' | 'absent' }>
  | Readonly<{ status: 'empty-answer' }>
  | Readonly<{ status: 'duplicate' }>

export const POST_WORKFLOW_MAX_ASKS = 3

/**
 * 投递来源标识（唯一常量，别散在调用点）：频道出口按它写入 `channel_delivery_attempts` 的
 * `source_type`，祖师爷才能按某条判断反查「这帖子发没发」。`source_id` 用这单的 `requestKey`。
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

function sourceOf(context: PostWorkflowContext): Readonly<{ sourceType: string; sourceId: string }> {
  return Object.freeze({ sourceType: POST_DELIVERY_SOURCE_TYPE, sourceId: context.requestKey })
}

export function createPostWorkflow(input: Readonly<{ workLog: Pick<WorkLogStore, 'appendWorkLog'>; now?: () => number }>): Readonly<{
  run: (context: PostWorkflowContext) => Promise<PostWorkflowOutcome>
}> {
  const handled = new Set<string>()
  return Object.freeze({
    async run(context: PostWorkflowContext): Promise<PostWorkflowOutcome> {
      // 调用者上下文缺失：投不出频道，也不许猜。
      if (context.caller.sessionId === undefined || context.caller.dispatchId === undefined) {
        throw new Error('caller-context-missing')
      }
      // 进程内重放（DSH 重试）先挡一次：不重复投、不重复问。
      if (handled.has(context.requestKey)) return Object.freeze({ status: 'duplicate' })
      handled.add(context.requestKey)

      const draft = (await context.ask(questionOne(context.goal))).trim()
      if (draft === '') {
        // 没有输出可发：不投半稿，也不写一条假记录。
        return Object.freeze({ status: 'empty-answer' })
      }

      // 1) 成稿：原样投，不追加、不裁剪。
      await context.deliver(draft, `${context.requestKey}:post`, sourceOf(context))
      // 2) 署名：单独一条，只有一行；用当前角色名，不带「 · 时刻」。
      await context.deliver(`—— ${currentRoleNameOf(context.botName)}`, `${context.requestKey}:byline`, sourceOf(context))

      // 3) 过程：最多再追问一次；仍空就是 absent（记 null，不写空串）。
      let processText = (await context.ask(QUESTION_TWO)).trim()
      let asks = 2
      if (processText === '' && asks < POST_WORKFLOW_MAX_ASKS) {
        asks += 1
        processText = (await context.ask(QUESTION_TWO)).trim()
      }

      // 4) 落库：交付不等记录——写失败只记日志，不撤回、不重派。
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
