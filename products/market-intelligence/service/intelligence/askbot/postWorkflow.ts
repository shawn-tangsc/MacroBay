import type { AskBotWorkflow, AskBotWorkflowContext } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'

import { writeAskBotWorkLog, currentRoleNameOf, type AskBotRecord } from './askBotWorkLogSink'
import type { WorkLogStore } from '../store/workLogStore'

/**
 * 巳蛇发帖台（§13.3，产品侧工作流）：**程序驱动多轮问、投频道、落库**。
 *
 * 平台只给原语：`ask` 问一句话拿正文、`deliver(text, part)` 把一段文本投到发起会话、
 * `reportFailure` 把「这单没出成」的原因交回平台。问几轮、投几次、落不落库，全在这一层。
 *
 * 流程（问法决定哪段是成稿，不靠标记、不切分、不猜）：
 * 1. Q1 派活：素材 + 意图 + 「这是要发给读者的那条」→ 回来的正文原样 `deliver`（part `deliverable`）；
 * 2. 署名：另投一条，只有一行「—— <当前角色名>」（part `signature`，与成稿各自幂等）；
 * 3. Q2 追问：「把判断过程单独交我一份，不进正文」→ 原文写进记录；
 * 4. 落库：`work_key=askbot:<requestKey>`，一行；写失败不影响已经投出去的稿。
 *
 * 边界：异常一条都不投，只 `reportFailure` 一次（五类）；Q1 空＝没有可发的输出；Q2 空最多再问一次，
 * 仍空记 `processText: null`；同一 requestKey 重放不重复问/投/写。
 */
export const POST_FAILURE_CODES = ['q1-empty', 'target-unavailable', 'timeout', 'deliver-failed', 'draft-rejected'] as const
export type PostFailureCode = (typeof POST_FAILURE_CODES)[number]

export type PostWorkflowOutcome =
  | Readonly<{ status: 'delivered'; record: 'written' | 'duplicate' | 'absent' }>
  | Readonly<{ status: 'failed'; code: PostFailureCode }>
  | Readonly<{ status: 'duplicate' }>

export const POST_WORKFLOW_MAX_ASKS = 3

export function questionOne(goal: string): string {
  return [
    `把这次要发的内容写出来：${goal}`,
    '这是要发给读者的那一条——只写读者要看的正文，第一行就是正文本身。',
    '不要写你的分析过程、判断依据、工作笔记或任何内部分节标题，也不要署名。',
    '纯文本：不要星号、井号、分隔线或表格。'
  ].join('\n')
}

/** 出稿闸：**封闭提问**，只认「能」/「不能」两个开头。 */
export const GATE_QUESTION = [
  '这一单能不能出稿？能就只回一个「能」字；',
  '不能就回「不能」，后面跟一句为什么，不要写成稿、不要交半稿。'
].join('\n')

export const QUESTION_TWO = '另外，把这一稿的判断过程单独交我一份，不进正文；没有就回空。'

/**
 * **平台缺口 1**：`deliver(text, part)` 没有来源标识参数（平台 §13 重切提交 55010b5ad；source 参数
 * 另派）。频道出口写
 * `channel_delivery_attempts` 时拿不到 `source_type/source_id`，祖师爷按「某条判断」反查不到。
 * 平台 `deliver(text, part?, source?)` 已接上（提交 e0b78384b，逐层原样下传），这里直接传。
 */
export const POST_DELIVERY_SOURCE_TYPE = 'agent-notify'

/**
 * **平台缺口 2**：`ask` 只返回字符串，无法表达「这单被驳回」与「这就是成稿」的差别。
 * 在平台给出结构化结果之前，驳回与成稿在程序里不可分——这里**不解析正文**（那会变成按句式猜结构），
 * 所以 `draft-rejected` 暂时不出现；缺口已报给平台。
 */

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
      // 异常路径：发帖台不投任何东西（成稿与署名只属于成功路径），把原因交回平台。
      await context.reportFailure(detail === undefined ? { code } : { code, detail })
    }

    // 出稿闸：问的是一个封闭问题，分类依据只有「我们问了什么」和「它回的那一个词」——
    // 不读散文、不猜内容、不判断写得好不好。既不以「能」也不以「不能」开头按「能出稿」兜底。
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
      // 驳回：那句原因原样回报；不投、不署名、不写成稿；留一条 refused 记录（reason 原文）。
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
    if (draft === '') {
      // 没有输出可发：不投半稿。
      return report('q1-empty')
    }

    // 1) 成稿：原样投，不追加、不裁剪。
    const posted = await context.deliver(draft, 'deliverable', { sourceType: POST_DELIVERY_SOURCE_TYPE, sourceId: context.requestKey })
    if (!posted.ok) return report('deliver-failed', posted.code)

    // 2) 署名：单独一条 part，只有一行；用当前角色名，不带「 · 时刻」。
    const signed = await context.deliver(`—— ${currentRoleNameOf(context.botName)}`, 'signature', { sourceType: POST_DELIVERY_SOURCE_TYPE, sourceId: `${context.requestKey}:signature` })
    if (!signed.ok) return report('deliver-failed', signed.code)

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
      writeAskBotWorkLog(input.workLog, record)
    } catch (error) {
      console.warn('askbot-record-failed', {
        requestKey: context.requestKey,
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
}
