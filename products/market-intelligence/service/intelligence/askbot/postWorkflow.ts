import type { AskBotWorkflow, AskBotWorkflowContext } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'

import { currentRoleNameOf, writeAskBotWorkLog, type AskBotRecord } from './askBotWorkLogSink'
import type { WorkLogStore } from '../store/workLogStore'

/**
 * 巳蛇发帖台（§13.3，产品侧工作流）：**程序驱动多轮问、投频道、落库**。
 *
 * 平台只给原语：`ask` 问一句话拿正文、`deliver(text, part)` 把一段文本投到发起会话、
 * `reportFailure` 把「这单没出成」的原因交回平台。问几轮、投几次、落不落库，全在这一层。
 *
 * 流程（问法决定哪段是成稿，不靠标记、不切分、不猜）：
 * 1. Q1 派活：素材 + 意图 + 「这是要发给读者的那条」→ 回来的正文原样 `deliver`（part `deliverable`）；
 * 2. Q2 追问：「把判断过程单独交我一份，不进正文」→ 原文写进记录；
 * 3. 落库：`work_key=askbot:<requestKey>`，一行；写失败不影响已经投出去的稿。
 *
 * **署名已取消**（用户 2026-12-10：「署名是最没用的」）：读者只关心说得对不对。
 * 成稿一条投出去，不带任何附加行；「—— 角色名」曾经删过又被覆盖，这次由用例守住
 * （投递次数＋内容逐字相等，不扫词表）。
 *
 * 边界：异常一条都不投，只 `reportFailure` 一次（五类）；Q1 空＝没有可发的输出；Q2 空最多再问一次，
 * 仍空记 `processText: null`；同一 requestKey 重放不重复问/投/写。
 */
export const POST_FAILURE_CODES = ['q1-empty', 'target-unavailable', 'timeout', 'deliver-failed', 'draft-rejected', 'envelope-invalid'] as const
export type PostFailureCode = (typeof POST_FAILURE_CODES)[number]

export type PostWorkflowOutcome =
  | Readonly<{ status: 'delivered'; record: 'written' | 'duplicate' | 'absent' }>
  | Readonly<{ status: 'failed'; code: PostFailureCode }>
  | Readonly<{ status: 'duplicate' }>

export const POST_WORKFLOW_MAX_ASKS = 3

export function questionOne(goal: string): string {
  return [
    `把这次要发的内容写出来：${goal}`,
    '第一行只写 POST 或 REJECT:<code>（code 取 no-angle／data-hollow／review-failed／not-publishable），空一行，之后才是正文；驳回时正文位置写一句原因，不要写稿。',
    '这是要发给读者的那一条——POST 之后只写读者要看的正文。',
    '不要写你的分析过程、判断依据、工作笔记或任何内部分节标题，也不要署名。',
    '纯文本：不要星号、井号、分隔线或表格。'
  ].join('\n')
}

/** 首行信封的闭集：POST 或 REJECT:<code>。 */
export const REJECT_CODES = ['no-angle', 'data-hollow', 'review-failed', 'not-publishable'] as const
export type RejectCode = (typeof REJECT_CODES)[number]

export type PostEnvelope =
  | Readonly<{ kind: 'post'; body: string }>
  | Readonly<{ kind: 'reject'; code: RejectCode }>
  | Readonly<{ kind: 'invalid' }>

/**
 * 只读**首行 token**（形状），不读散文：`POST` 后面是正文；`REJECT:<code>` 后面是原因。
 * 不合规（首行不是这两个、或 code 不在闭集）→ `invalid`，由调用方向模型重问一次；
 * 再不合规按「没有可发布的输出」处理——**不判内容好坏**（`envelope-invalid` 与「稿子不好」两回事）。
 */
export function parsePostEnvelope(answer: string): PostEnvelope {
  const breakAt = answer.indexOf('\n')
  const firstLine = (breakAt === -1 ? answer : answer.slice(0, breakAt)).trim()
  const rest = breakAt === -1 ? '' : answer.slice(breakAt + 1)
  if (firstLine === 'POST') {
    // 去掉 token 行，以及它后面那一个空行；余下原样交出去（不 trim 正文内部）。
    return { kind: 'post', body: rest.startsWith('\n') ? rest.slice(1) : rest }
  }
  if (firstLine.startsWith('REJECT:')) {
    const code = firstLine.slice('REJECT:'.length).trim()
    return (REJECT_CODES as readonly string[]).includes(code)
      ? { kind: 'reject', code: code as RejectCode }
      : { kind: 'invalid' }
  }
  return { kind: 'invalid' }
}

export const ENVELOPE_RETRY_QUESTION = [
  '上一句的第一行不合规：第一行必须是 POST 或 REJECT:<code>（code 取 no-angle／data-hollow／review-failed／not-publishable），空一行之后才是正文。',
  '请重答：第一行只写那个 token，空一行再写正文或原因。'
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
 * **驳回终态走「首行信封」**（Chief 2026-12-10 第三案）：不动平台的 ask 签名、不新开工具面，
 * 让 Q1 的答案自带一行结构 token（POST / REJECT:<code>）。只判首行，不读散文；
 * 信封不合规的错误码是 `envelope-invalid`，与「稿子写得不好」严格分开。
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

    async function askOnce(question: string): Promise<string | null> {
      try {
        return await context.ask(question)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message.includes('timeout')) { await report('timeout'); return null }
        if (message.includes('target-unavailable') || message.includes('not-found') || message.includes('unknown-bot')) {
          await report('target-unavailable', message)
          return null
        }
        throw error
      }
    }

    // Q1 只问一次：答案的**首行是信封**（POST / REJECT:<code>）。只判首行 token——形状，不读散文，
    // 也不猜「这句话像不像驳回」。信封不合规只回问一次，不许把它当稿子。
    const answer = await askOnce(questionOne(context.goal))
    if (answer === null) return
    let envelope = parsePostEnvelope(answer)
    if (envelope.kind === 'invalid') {
      const retry = await askOnce(ENVELOPE_RETRY_QUESTION)
      if (retry === null) return
      envelope = parsePostEnvelope(retry)
    }
    // 仍然不合规：没有可发布的输出，不发；这是形态问题，不判稿、不算内容不合格。
    if (envelope.kind === 'invalid') return report('envelope-invalid')
    // 驳回：不投、不问 Q2、不写记录；原因码原样回报。
    if (envelope.kind === 'reject') return report('draft-rejected', envelope.code)

    const draft = envelope.body.trim()
    if (draft === '') {
      // 没有输出可发：不投半稿。
      return report('q1-empty')
    }

    // 1) 成稿与署名同一条：正文 + 空行 + 末行「—— <角色当前名>」。
    //    署名单独投是第二条气泡（只有六个字），手机上像没发完、读者还要复制两次；
    //    并入同一条后读者只需删掉末一行。名字取映射后的纯角色名，后缀不在这里剥。
    const deliverable = `${draft}\n\n—— ${currentRoleNameOf(context.botName)}`
    const posted = await context.deliver(deliverable, 'deliverable', { sourceType: POST_DELIVERY_SOURCE_TYPE, sourceId: context.requestKey })
    if (!posted.ok) return report('deliver-failed', posted.code)

    // 2) 过程：最多再追问一次；仍空就是 absent（记 null，不写空串）。
    let processText = (await context.ask(QUESTION_TWO)).trim()
    let asks = 2
    if (processText === '' && asks < POST_WORKFLOW_MAX_ASKS) {
      asks += 1
      processText = (await context.ask(QUESTION_TWO)).trim()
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
      writeAskBotWorkLog(input.workLog, record)
    } catch (error) {
      console.warn('askbot-record-failed', {
        requestKey: context.requestKey,
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
}
