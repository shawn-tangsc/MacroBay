/**
 * Owner: platform/desktop/main/composition。
 *
 * `ask_bot` 的**异步直投**（2026-12-10）：40 秒同步窗口内没拿到结果时，这一单的投递权归这里。
 *
 * ## 三条边界（逐条可判）
 *
 * ```
 * ① origin 在 ask_bot **被调用那一刻**取（`soleInFlightChannelTurn()`），
 *    不按 sessionId 事后反查——一只 bot 服务多条聊天，反查必然 ambiguous（6606da5b7）。
 * ② 同一 requestKey 只直投**一条**：第二次命中记 duplicate 并丢弃。
 *    这是与频道内容去重**不同**的另一道闸：一次重复派活，正文可能不同。
 * ③ origin 为 null（不在频道回合里调的，例如用户在 DSH 界面里直接说话）→ 一条不投，记 origin-null。
 * ```
 *
 * 投递**仍走频道唯一出口** `createChannelLateReplyDelivery().deliver`——这里只决定「投不投、投到哪」。
 */

import type { InFlightChannelTurn } from '../../../ai/agent-platform/channels/currentChannelTurn'
import { soleInFlightChannelTurn } from '../../../ai/agent-platform/channels/currentChannelTurn'
import type { LateReplyEvent } from '../bypassEmbed/bypassEmbedDsBotLateReply'

/** 待补投的 origin 与「已直投」的记录都按 10 分钟过期（与 ask_bot 的幂等窗同长）。 */
const WINDOW_MS = 10 * 60 * 1000

type RememberedOrigin = Readonly<{ conversationKey: string; dispatchId: string; at: number }>

const origins = new Map<string, RememberedOrigin>()
const delivered = new Map<string, number>()

function prune(at: number): void {
  for (const [key, value] of origins) if (at - value.at > WINDOW_MS) origins.delete(key)
  for (const [key, value] of delivered) if (at - value > WINDOW_MS) delivered.delete(key)
}

/**
 * 在 `invoke` 里调用：此刻还在频道回合中，origin 是**已知的**。
 * 取不到（不在频道里调）就不记——后面那次异步结果会按 origin-null 丢掉，不猜。
 */
export function rememberAskBotOrigin(requestKey: string, now: number = Date.now()): InFlightChannelTurn | null {
  if (requestKey === '') return null
  prune(now)
  const turn = soleInFlightChannelTurn()
  if (turn === null) {
    origins.delete(requestKey)
    return null
  }
  origins.set(requestKey, { conversationKey: turn.conversationKey, dispatchId: turn.dispatchId, at: now })
  return turn
}

/** 接线用：包一层 invoke，在**真正发任务的那一刻**把 origin 记下来（不晚于这一次工具调用）。 */
export function captureOriginAtInvoke<T extends { requestKey: string }, R>(
  invoke: (input: T) => Promise<R>
): (input: T) => Promise<R> {
  return async (input: T) => {
    rememberAskBotOrigin(input.requestKey)
    return await invoke(input)
  }
}

export function forgetAskBotOrigin(requestKey: string): void {
  origins.delete(requestKey)
}

export type AskBotAsyncSink = (event: LateReplyEvent) => Promise<unknown>

let sink: AskBotAsyncSink | null = null

/**
 * 接线用：把频道那台投递机包成这里的 sink，并**带上旁路参数**。
 * 旁路只能加在这一层——feed 那条迟到回复仍走原样调用，不许被带偏。
 */
export function askBotSinkFromDelivery(delivery: {
  deliver: (event: {
    conversationKey: string
    text: string
    turnId: string
    skipActiveDispatch?: boolean
  }) => Promise<unknown>
}): AskBotAsyncSink {
  return (event) => delivery.deliver({ ...event, skipActiveDispatch: true })
}

/** 频道装配阶段把「迟到回复投递」这个唯一出口交进来；没交就当没有落点，如实记 no-sink。 */
export function setAskBotAsyncDeliverySink(next: AskBotAsyncSink | null): void {
  sink = next
}

export type AskBotAsyncDeliveryResult = 'delivered' | 'origin-null' | 'duplicate' | 'no-sink' | 'skipped'

export async function deliverAskBotResult(input: {
  requestKey: string
  text: string
  now?: number
  log?: (event: string, fields?: Record<string, unknown>) => void
}): Promise<AskBotAsyncDeliveryResult> {
  const at = input.now ?? Date.now()
  prune(at)
  const text = input.text.trim()
  if (text === '') return 'origin-null'

  // 先判重复：同一次派活的第二份结果一条都不许再发（读者会看到两份不一样的稿）。
  if (delivered.has(input.requestKey)) {
    input.log?.('ask-bot-async-skipped', { reason: 'duplicate', requestKey: input.requestKey })
    return 'duplicate'
  }
  const origin = origins.get(input.requestKey)
  origins.delete(input.requestKey)
  if (origin === undefined) {
    input.log?.('ask-bot-async-skipped', { reason: 'origin-null', requestKey: input.requestKey })
    return 'origin-null'
  }
  const target = sink
  if (target === null) {
    input.log?.('ask-bot-async-skipped', { reason: 'no-sink', requestKey: input.requestKey })
    return 'no-sink'
  }
  delivered.set(input.requestKey, at)
  try {
    const outcome = await target({ conversationKey: origin.conversationKey, text, turnId: `askbot:${input.requestKey}` })
    // 出口那边也可能给出「跳过」（找不到会话等）。**不许把没发出去记成已发**：
    // 撤回标记，留一行带原因的日志，让下一次还有机会。
    const state = (outcome as { state?: unknown } | null)?.state
    if (state === 'skipped' || state === 'failed') {
      delivered.delete(input.requestKey)
      input.log?.('ask-bot-async-skipped', {
        reason: (outcome as { reason?: string }).reason ?? (outcome as { code?: string }).code ?? String(state),
        requestKey: input.requestKey
      })
      return 'skipped'
    }
  } catch (error) {
    // 投失败要能补：把「已直投」撤回，下一次同键还能再试；日志留原文。
    delivered.delete(input.requestKey)
    input.log?.('ask-bot-async-failed', {
      requestKey: input.requestKey,
      reason: error instanceof Error ? error.message : String(error)
    })
    return 'no-sink'
  }
  input.log?.('ask-bot-async-delivered', {
    requestKey: input.requestKey,
    dispatchId: origin.dispatchId,
    conversationKeyLength: origin.conversationKey.length
  })
  return 'delivered'
}

/** 诊断/用例用。 */
export function forgetAskBotAsyncState(): void {
  origins.clear()
  delivered.clear()
  sink = null
}
