import type { AskBotWorkflow, AskBotWorkflowContext } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'

import { currentRoleNameOf, writeAskBotWorkLog, type AskBotRecord } from './askBotWorkLogSink'
import type { WorkLogStore } from '../store/workLogStore'

/**
 * 巳蛇发帖台（§13.3，产品侧工作流）：**程序驱动多轮问、投频道、落库**。
 *
 * 平台只给原语：`ask` 问一句话拿正文、`deliver(text, part?, source?)` 投一段文本、`reportFailure`
 * 把「这单没出成」的原因交回平台。问几轮、投几次、落不落库，全在这一层。
 *
 * 流程：
 * 1. **出稿闸 Q0**：封闭提问「能不能出稿」——以「能」开头进 Q1；以「不能」开头按驳回回报；
 *    两边都不是按「能出稿」兜底。分类只认「我们问的那句 + 它回的那个词」，**不解析正文**。
 * 2. **Q1 纯散文成稿**：不加任何前缀、不带标记；回来的正文原样投 `deliverable`。
 * 3. **署名并入同一条**：正文 + 空行 + 末行「—— <角色当前名>」；只投一次（读者只收一条消息）。
 * 4. **Q2 追问过程**：原文写进记录；没拿到记 `processText: null`。
 * 5. **落库**：`work_key=askbot:<requestKey>`，一行；写失败不影响已投出去的稿。
 *
 * 边界：异常一条都不投，只 `reportFailure` 一次（五类）；Q1 空＝没有可发的输出；重放不重复。
 */
export const POST_FAILURE_CODES = ['q1-empty', 'target-unavailable', 'timeout', 'deliver-failed', 'draft-rejected'] as const
export type PostFailureCode = (typeof POST_FAILURE_CODES)[number]

export type PostWorkflowOutcome =
  | Readonly<{ status: 'delivered'; record: 'written' | 'duplicate' | 'absent' }>
  | Readonly<{ status: 'failed'; code: PostFailureCode }>
  | Readonly<{ status: 'duplicate' }>

export const POST_WORKFLOW_MAX_ASKS = 3

/**
 * 出稿闸：**封闭提问**，只认「能」/「不能」两个开头。
 *
 * 为什么不用「首行信封（POST / REJECT:）」：那等于逼模型按我们的分类交结构化文本，用户已否过同类
 * 做法；这里只问一个封闭问题，分类依据是「我们问的那句」和「它回的那一个词」，不读散文。
 */
export const GATE_QUESTION = [
  '这一单能不能出稿？能就只回一个「能」字；',
  '不能就回「不能」，后面跟一句为什么，不要写成稿、不要交半稿。'
].join('\n')

/** Q1：纯散文成稿，不加任何前缀、不带标记。 */
export function questionOne(goal: string): string {
  return [
    `把这次要发的内容写出来：${goal}`,
    '这是要发给读者的那一条——第一行就是正文本身。',
    '不要写你的分析过程、判断依据、工作笔记或任何内部分节标题，也不要署名。',
    '纯文本：不要星号、井号、分隔线或表格。'
  ].join('\n')
}

export const QUESTION_TWO = '另外，把这一稿的判断过程单独交我一份，不进正文；没有就回空。'

/**
 * `deliver(text, part?, source?)` 已由平台接上（提交 e0b78384b，逐层原样下传）。
 * `source_type` 用平台闭集里的 `agent-notify`（不开新产品档，否则会绕开内容去重的既有保证）。
 */
export const POST_DELIVERY_SOURCE_TYPE = 'agent-notify'

export function createPostWorkflow(input: Readonly<{
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
  now?: () => number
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

    async function report(code: PostFailureCode, detail?: string): Promise<void> {
      // 异常路径：发帖台不投任何东西（成稿只属于成功路径），把原因交回平台。
      await context.reportFailure(detail === undefined ? { code } : { code, detail })
    }

    // 出稿闸：以「能」开头进 Q1；以「不能」开头按驳回；两边都不是按能出稿兜底（宁可出稿，
    // 不做内容判断）。原因原话进 detail，不改写。
    let gate: string
    try {
      gate = (await context.ask(GATE_QUESTION)).trim()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('timeout')) return report('timeout')
      if (message.includes('target-unavailable') || message.includes('not-found') || message.includes('unknown-bot')) {
        return report('target-unavailable', message)
      }
      throw error
    }
    if (gate.startsWith('不能')) {
      // 驳回：不投、不写成稿、不问 Q2；留一条 refused 记录（deliverable = 原因原文）。
      try {
        writeAskBotWorkLog(input.workLog, {
          kind: 'post', status: 'refused', processText: null, deliverable: gate,
          botName: context.botName, requestKey: context.requestKey, at: input.now?.() ?? Date.now()
        })
      } catch (error) {
        console.warn('askbot-record-failed', { requestKey: context.requestKey, message: error instanceof Error ? error.message : String(error) })
      }
      return report('draft-rejected', gate)
    }

    let draft: string
    try {
      draft = (await context.ask(questionOne(context.goal))).trim()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('timeout')) return report('timeout')
      if (message.includes('target-unavailable') || message.includes('not-found') || message.includes('unknown-bot')) {
        return report('target-unavailable', message)
      }
      throw error
    }
    if (draft === '') return report('q1-empty')

    // 成稿与署名同一条：正文 + 空行 + 末行「—— <角色当前名>」。只投一次。
    const deliverable = `${draft}\n\n—— ${currentRoleNameOf(context.botName)}`
    const posted = await context.deliver(deliverable, 'deliverable', { sourceType: POST_DELIVERY_SOURCE_TYPE, sourceId: context.requestKey })
    if (!posted.ok) return report('deliver-failed', posted.code)

    // 过程：最多再追问一次；仍空就是 absent（记 null，不写空串）。
    let processText = (await context.ask(QUESTION_TWO)).trim()
    let asks = 2
    if (processText === '' && asks < POST_WORKFLOW_MAX_ASKS) {
      asks += 1
      processText = (await context.ask(QUESTION_TWO)).trim()
    }

    // 落库：交付不等记录——写失败只记日志，不撤回、不重派。
    const record: AskBotRecord = {
      kind: 'post',
      processText: processText === '' ? null : processText,
      deliverable: draft,
      botName: context.botName,
      requestKey: context.requestKey,
      at: input.now?.() ?? Date.now()
    }
    try {
      writeAskBotWorkLog(input.workLog, record)
    } catch (error) {
      console.warn('askbot-record-failed', {
        requestKey: context.requestKey,
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
}
