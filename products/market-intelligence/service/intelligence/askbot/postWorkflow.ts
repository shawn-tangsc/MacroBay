import { createHash } from 'node:crypto'

import type { AskBotWorkflow, AskBotWorkflowContext } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'

import type { AppendVersionInput, CreatePostInput, PublishAttemptResult } from '../../../contracts/publishBoard'

import { writeAskBotWorkLog, type AskBotRecord } from './askBotWorkLogSink'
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
 * 3. **正文末尾没有任何署名**（用户 2026-12-10「署名是最没用的」）：系统不追加，写手也不写。
 * 4. **Q2 追问过程**：原文写进记录；没拿到记 `processText: null`。
 * 5. **落库**：`work_key=askbot:<requestKey>`，一行；写失败不影响已投出去的稿。
 *
 * 边界：异常一条都不投，只 `reportFailure` 一次（五类）；Q1 空＝没有可发的输出；重放不重复。
 */
export const POST_FAILURE_CODES = ['q1-empty', 'target-unavailable', 'timeout', 'deliver-failed', 'draft-rejected', 'envelope-invalid'] as const
export type PostFailureCode = (typeof POST_FAILURE_CODES)[number]

export type PostWorkflowOutcome =
  | Readonly<{ status: 'delivered'; record: 'written' | 'duplicate' | 'absent' }>
  | Readonly<{ status: 'failed'; code: PostFailureCode }>
  | Readonly<{ status: 'duplicate' }>

export const POST_WORKFLOW_MAX_ASKS = 3

/** 留痕写口（表已建，见 `publishBoardStore`）：投递成功后才调用，失败只记日志、不重投。 */
export type PublishBoardRecorder = Readonly<{
  createPost: (input: CreatePostInput) => void
  appendVersion: (input: AppendVersionInput) => 'written' | 'existing'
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
const titleOf = (draft: string): string => draft.split('\n').find((line) => line.trim() !== '')?.trim() ?? ''

/**
 * 出稿闸：**封闭提问**，只认「能」/「不能」两个开头。
 *
 * 为什么不用「正文首行加标记」那套：那等于逼模型按我们的分类交结构化文本，用户已否过同类
 * 做法；这里只问一个封闭问题，分类依据是「我们问的那句」和「它回的那一个词」，不读散文。
 */
export const GATE_QUESTION = [
  '这一单能不能出稿？只能回一个「能」字，或回「不能」＋一句为什么，不要写成稿、不要交半稿。'
].join('\n')

/**
 * 出稿闸要把**这一单要写什么**一起交代过去（2026-12-10 真机）。
 *
 * 只问「能不能出稿」而不带素材，目标只能答「不能——没给要写的新闻条目，也没给可核的读数」，
 * 于是每一单都被正确驳回：闸没错，是问法漏了上下文。
 */
export function gateQuestion(goal: string): string {
  return [
    '这一单要出的是一篇能直接发给读者的帖子。读者原话与素材如下：',
    `「${goal}」`,
    GATE_QUESTION
  ].join('\n')
}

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
  /** 留痕写口；没注入就只记日志（发帖照常，记录缺一行）。 */
  board?: PublishBoardRecorder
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

    // 出稿闸：**白名单**——只有答「能」才继续；其余一律按驳回（不投、不问 Q2、不写记录）。
    // 为什么不用黑名单：黑名单会把「不行／做不了／这单出不了」当成稿子继续往下写，
    // 最后把失败说明发到读者手机上；白名单最坏是漏发一条。空答＝没有可发布的输出，
    // 与「驳回」分开（envelope-invalid）。原因原话进 detail，不改写。
    let gate: string
    try {
      gate = (await context.ask(gateQuestion(context.goal))).trim()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('timeout')) return report('timeout')
      if (message.includes('target-unavailable') || message.includes('not-found') || message.includes('unknown-bot')) {
        return report('target-unavailable', message)
      }
      throw error
    }
    // 白名单：不是「能」就不写稿。空答单独一码（没有可发布的输出），其余按驳回、原因原话交回。
    if (gate === '') return report('envelope-invalid')
    if (gate !== '能') return report('draft-rejected', gate)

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

    // 成稿**原样**投：不加署名、不加任何追加（用户 2026-12-10「署名是最没用的」）。
    const posted = await context.deliver(draft, 'deliverable', { sourceType: POST_DELIVERY_SOURCE_TYPE, sourceId: context.requestKey })
    if (!posted.ok) return report('deliver-failed', posted.code)

    // 留痕（设计 §5.34）：投递成功后才写——publish_post / version / attempt 各一行。
    // 写失败**不影响已经投出去的稿**：只记日志，不重投、不撤回；outcome 记 `record:'absent'`。
    // 同一 requestKey 重放：post 唯一键撞上就继续，版本与尝试各自幂等。
    if (input.board !== undefined && context.caller.sessionId !== undefined) {
      try {
        const postId = context.requestKey
        const version = 1
        const at = input.now?.() ?? Date.now()
        try {
          input.board.createPost({ id: postId, state: 'published', originKind: 'reader', now: at })
        } catch (error) {
          if (!String(error).includes('UNIQUE constraint failed')) throw error
        }
        input.board.appendVersion({
          postId,
          version,
          title: titleOf(draft),
          bodyJson: JSON.stringify({ paragraphs: draft.split(/\n{2,}/u) }),
          bodyText: draft,
          contentHash: sha256Hex(draft),
          origin: 'writer',
          editor: 'writer',
          now: at
        })
        input.board.appendAttempt({
          postId, version, attemptedAt: at, channelId: context.caller.sessionId, result: 'sent', attemptNo: 1
        })
      } catch (error) {
        console.warn(JSON.stringify({
          marker: 'askbot-record-absent', requestKey: context.requestKey, status: 'delivered', record: 'absent',
          message: error instanceof Error ? error.message : String(error)
        }))
      }
    }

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
