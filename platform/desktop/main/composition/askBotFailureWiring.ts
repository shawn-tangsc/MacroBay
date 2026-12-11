/**
 * Owner: platform/desktop/main/composition。
 *
 * `reportCallerFailure` 的落地（2026-12-10）：读者当面那单没出稿时，让**祖师爷在同一段会话里**
 * 再产出一条消息，说清这一单为什么没有出稿。
 *
 * ## 选的机制与理由（Chief 给的优先级 ①）
 *
 * 复用现有 invoke（频道那台 `sendToDsBot` 端口），以「平台事件」身份喂一条——
 * **不新建「默认频道」路径，也不给投递层加任何兜底频道**：origin 是这次调用自己记下的那条聊天。
 *
 * ## 三条边界
 *
 * ```
 * ① 这一轮不是用户提问：requestId = askbot-failure:<requestKey>（幂等键与读者提问分开），
 *    提示词里写明「不要再派活、不要复述成稿」，防它把补救变成新的循环。
 * ② 它写出来的字由这里**直接投**（part='failure'），不再走 feed 判路——
 *    同一只 bot 服务多条聊天，走 feed 必然 ambiguous；这里 origin 是已知的。
 * ③ 同 part 只投一条：重放记 duplicate（`askbot:<requestKey>:failure` 与成稿、署名各自幂等）。
 * ```
 */

import { deliverAskBotResult, askBotOriginFor } from './askBotAsyncDelivery'
import { sendPlatformEventToCaller } from '../bypassEmbed/bypassEmbedChannelAnswerSource'

/** 已知的工作流失败码 → 给模型看的一句人话（读者台词由它这句自然写成，不拼原话）。 */
const FAILURE_HINTS: Readonly<Record<string, string>> = Object.freeze({
  'workflow-unknown': '这个工作流没有注册',
  'caller-context-missing': '拿不到发起会话的上下文',
  'bot-not-found': '没找到要干活的那个角色',
  'bot-disabled': '那个角色现在是关着的',
  'goal-too-long': '这一单要它做的事太长',
  timeout: '它没在时限内答完',
  'invoke-failed': '它这次没跑起来',
  'empty-answer': '它跑完了但什么都没答出来',
  aborted: '这一单被取消了',
  // 产品侧发帖台自己的码（2026-12-10 真机：读者收到「问题清单是空的」这种自己组织的话）。
  'draft-rejected': '目标把这一稿打回了，它说这一单现在还出不了稿',
  'q1-empty': '它这一轮什么都没写出来（不是拒绝，是没有出字）',
  'envelope-invalid': '它这一轮什么都没答出来',
  'deliver-failed': '稿子写出来了但没发出去',
  'target-unavailable': '那个角色这一刻没能应答'
})

export type AskBotFailureReportInput = Readonly<{
  requestKey: string
  targetBotId: string
  code: string
  detail?: string
  /**
   * 这一单**还在跑**（用户 2026-12-12 真机：群里还在执行，祖师爷却已下结论「没出稿」）。
   * 只有确定终止的三件事（60 秒没人接单 / 12 轮无进度 / 成员明确回 failed）才允许发结论；
   * 仍在跑时报上来的是**进度**，不是失败。
   */
  stillRunning?: boolean
  /** 最近一步（人话，如「青鳞在写正文」）；读不到就写「状态未知」。 */
  lastStep?: string
  /** 从派活到现在等了多久（毫秒）；读不到就不说时长。 */
  waitedMs?: number
}>

/** 给模型的那一段：说清是什么、只回一句失败、不许复述成稿、不许再派活。 */
export function buildFailurePrompt(input: { code: string; detail?: string }): string {
  const hint = FAILURE_HINTS[input.code] ?? '这一单没有出稿'
  return [
    '【平台事件】你刚才安排的那一单没有出稿。',
    `原因类别：${input.code}（${hint}）。`,
    ...(input.detail === undefined || input.detail.trim() === ''
      ? []
      : [`它给的理由（原话，别改写、别省略）：「${input.detail.trim()}」`]),
    '现在只做一件事：用一句人话告诉读者这一单没有出稿，以及原因（就把上面那句人话，连同它给的理由一起说给读者听）。',
    '不要复述成稿、不要预告时间、不要再派任何活、不要给出原因类别的代号或英文码，也不要说「稍后再试」。'
  ].join('\n')
}

/**
 * 仍在跑时发给祖师爷的那一段：只让它说一句进度，**不许下结论、不许说没出稿**。
 * 读不到群状态就写「状态未知，仍在跑」——状态未知不是失败（同「没工具≠不允许」那条口径）。
 */
export function buildProgressPrompt(input: { lastStep?: string; waitedMs?: number; detail?: string }): string {
  const step = input.lastStep?.trim() ?? ''
  const stepText = step === '' ? '状态未知，仍在跑' : `最近一步：${step}`
  const minutes = input.waitedMs === undefined ? '' : `已 ${Math.max(1, Math.round(input.waitedMs / 60_000))} 分钟`
  return [
    '【平台事件】你刚才安排的那一单**还在跑**，没有失败。',
    [stepText, minutes].filter((part) => part !== '').join(' · '),
    ...(input.detail === undefined || input.detail.trim() === '' ? [] : [`已知情况：「${input.detail.trim()}」`]),
    '现在只做一件事：用一句人话说它还在跑、谁在干什么、大概等多久；',
    '不许说「没有出稿」「失败了」「稍后再试」，不许下结论，不许再派活。'
  ].join('\n')
}

export function createAskBotFailureReporter(deps: {
  send?: typeof sendPlatformEventToCaller
  deliver?: typeof deliverAskBotResult
  log?: (event: string, fields?: Record<string, unknown>) => void
}): (input: AskBotFailureReportInput) => Promise<{ ok: true } | { ok: false; code: string }> {
  const send = deps.send ?? sendPlatformEventToCaller
  const deliver = deps.deliver ?? deliverAskBotResult
  /** 已经回告过的单：同一单只问祖师爷一次（问那一轮也要花一次模型调用，重放会白烧）。 */
  const reported = new Set<string>()
  return async (input) => {
    // 每一单报上来先落一行**码**（真机 2026-12-10 23:14：只看到 part=failure、5 个字，
    // 「出稿闸驳回 / 超时 / 空答」在日志里长得一模一样，只能猜）。放在最前面：
    // origin 缺失、端口失败、正文空的单同样要能查到是哪一类失败。
    deps.log?.('ask-bot-failure-reported', {
      requestKey: input.requestKey,
      code: input.code,
      targetBotId: input.targetBotId,
      ...(input.stillRunning === true ? { stillRunning: true } : {})
    })
    if (reported.has(input.requestKey)) {
      // 已经说过一次失败：手机那份已经在，不再叫它说第二遍（与投递层 duplicate 是两道不同的闸）。
      deps.log?.('ask-bot-failure-report-skipped', { requestKey: input.requestKey, reason: 'already-reported' })
      return { ok: true }
    }
    // 先确认这一单有 origin：没有就是「不在读者当面那单里」，一条都不投（不许猜频道）。
    const origin = askBotOriginFor(input.requestKey)
    if (origin === null) {
      deps.log?.('ask-bot-failure-report-skipped', { requestKey: input.requestKey, reason: 'origin-null', code: input.code })
      return { ok: false, code: 'origin-null' }
    }
    // 仍在跑 → 只报进度，不许下结论（用户 2026-12-12：群里还在执行，它却说没出稿）。
    const progress = input.stillRunning === true
    const reply = await send({
      // 与读者提问分开的幂等键：这一轮是平台事件，不是用户那一句；进度与失败再分开一次，
      // 否则「先进度、后结论」会被同一个幂等键吞掉。
      conversationKey: origin.conversationKey,
      requestId: progress
        ? `askbot-progress:${input.requestKey}`
        : `askbot-failure:${input.requestKey}`,
      text: progress
        ? buildProgressPrompt({
          ...(input.lastStep === undefined ? {} : { lastStep: input.lastStep }),
          ...(input.waitedMs === undefined ? {} : { waitedMs: input.waitedMs }),
          ...(input.detail === undefined ? {} : { detail: input.detail })
        })
        : buildFailurePrompt({ code: input.code, ...(input.detail === undefined ? {} : { detail: input.detail }) })
    })
    if (!reply.ok) {
      deps.log?.('ask-bot-failure-report-skipped', {
        requestKey: input.requestKey,
        reason: reply.kind,
        code: input.code
      })
      return { ok: false, code: reply.kind }
    }
    const text = reply.text.trim()
    if (text === '') {
      // 它这一轮什么都没写：不许替它编一句，也不许把「空」当成功。
      deps.log?.('ask-bot-failure-report-skipped', { requestKey: input.requestKey, reason: 'empty-text', code: input.code })
      return { ok: false, code: 'empty-answer' }
    }
    const delivered = await deliver({
      requestKey: input.requestKey,
      text,
      // 进度与结论是两个 part：既不会被投递去重吞掉，也都记在日志里看得出先后。
      part: progress ? 'progress' : 'failure',
      ...(deps.log === undefined ? {} : { log: deps.log })
    })
    if (delivered === 'delivered' || delivered === 'duplicate') {
      reported.add(input.requestKey)
      return { ok: true }
    }
    return { ok: false, code: delivered }
  }
}
