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

import type { ChannelDeliverySource } from '../../../ai/agent-platform/channels/ChannelDeliveryContracts'
import type { InFlightChannelTurn } from '../../../ai/agent-platform/channels/currentChannelTurn'
import type { createAskBot } from '@platform/ai/agent/frameworks/dsh/bypassEmbedAskBot'
import { soleInFlightChannelTurn } from '../../../ai/agent-platform/channels/currentChannelTurn'

/** 待补投的 origin 与「已直投」的记录都按 10 分钟过期（与 ask_bot 的幂等窗同长）。 */
const WINDOW_MS = 10 * 60 * 1000

type RememberedOrigin = Readonly<{ conversationKey: string; dispatchId: string; sessionId?: string; at: number }>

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
  origins.set(requestKey, {
    conversationKey: turn.conversationKey,
    dispatchId: turn.dispatchId,
    ...(turn.sessionId === undefined ? {} : { sessionId: turn.sessionId }),
    at: now
  })
  return turn
}

/**
 * 接线用：把 ask 包一层，在**工具被调用的那一刻**记 origin。
 *
 * 为什么不是包 invoke：workflow 是「受理即返回」，工作流本身跑在收发那一轮之后——
 * 到 invoke 时频道回合可能已经结束，那时取 origin 只能拿到 null，读者那单会被当成没 origin 丢掉。
 * `requestKey` 在这里补齐：工具没传就自己生成，保证记住的键与后面 deliver 用的是同一个。
 */
export function withAskOrigin(askBot: ReturnType<typeof createAskBot>): ReturnType<typeof createAskBot> {
  return {
    ...askBot,
    ask: (input) => {
      const requestKey = input.requestKey === undefined || input.requestKey === ''
        ? `ask:${String(Date.now())}:${Math.random().toString(36).slice(2, 10)}`
        : input.requestKey
      rememberAskBotOrigin(requestKey)
      return askBot.ask({ ...input, requestKey })
    }
  }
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

/** 只读：这一单的 origin（失败回告要用它把祖师爷那句话投回去）；没有就是 null，不猜。 */
export function askBotOriginFor(requestKey: string): InFlightChannelTurn | null {
  const origin = origins.get(requestKey)
  return origin === undefined
    ? null
    : {
        conversationKey: origin.conversationKey,
        dispatchId: origin.dispatchId,
        ...(origin.sessionId === undefined ? {} : { sessionId: origin.sessionId }),
        startedAt: origin.at
      }
}

export function forgetAskBotOrigin(requestKey: string): void {
  origins.delete(requestKey)
}

/**
 * `ask_bot` 直投的那一条事件：feed 迟到回复的字段 + 可选的**来源身份**。
 * `source` 原样带给投递那一层（写进 `channel_delivery_attempts.source_type/source_id`），
 * 平台不补前缀、不改名、不删——产品要按它反查「某条判断发出去没有」。
 */
export type AskBotDeliveryEvent = Readonly<{
  conversationKey: string
  text: string
  turnId: string
  skipActiveDispatch?: boolean
  /** 这一投是成稿还是失败句：失败通知必须关内容去重（见 ChannelDeliveryRequest.dedupeContent）。 */
  part?: AskBotDeliveryPart
  source?: Readonly<{ sourceType: ChannelDeliverySource; sourceId: string }>
}>

export type AskBotAsyncSink = (event: AskBotDeliveryEvent) => Promise<unknown>

let sink: AskBotAsyncSink | null = null

/**
 * 接线用：把频道那台投递机包成这里的 sink，并**带上旁路参数**。
 * 旁路只能加在这一层——feed 那条迟到回复仍走原样调用，不许被带偏。
 */
export function askBotSinkFromDelivery(delivery: {
  deliver: (event: AskBotDeliveryEvent) => Promise<unknown>
}): AskBotAsyncSink {
  return (event) => delivery.deliver({
    ...event,
    skipActiveDispatch: true,
    ...(event.part === 'failure' ? { dedupeContent: false } : {})
  })
}

/** 频道装配阶段把「迟到回复投递」这个唯一出口交进来；没交就当没有落点，如实记 no-sink。 */
export function setAskBotAsyncDeliverySink(next: AskBotAsyncSink | null): void {
  sink = next
}

export type AskBotAsyncDeliveryResult = 'delivered' | 'origin-null' | 'duplicate' | 'no-sink' | 'skipped'

/**
 * 一段正文的身份（2026-12-10）：成稿、署名、失败句是**三条**消息，各自幂等、各自可查。
 * `latest` 查记录时要能分清最近那条是哪一类，所以 part 必须进 `source_id`（由 turnId 派生）。
 */
/**
 * 两类（Chief 2026-12-10 定稿）：署名并进成稿，**不再有单独的署名投递**。
 * 已知的就这两类；`(string & {})` 留给将来（产品真要多发一条时按 `requestKey:part` 自动分开），
 * 但它不再是一个「已知的署名档」——`byline` 已随署名并进成稿退场。
 */
/**
 * 投给读者的三种 part（用户 2026-12-12 加 `progress`）：
 * 成稿 / 进度 / 结论性失败。进度与失败分开，既不会被投递去重吞掉，也看得出先后。
 */
export type AskBotDeliveryPart = 'deliverable' | 'failure' | 'progress'

/** 闭集外的 part 一律拒（不猜、不并进 deliverable）：写错档会让去重键互相顶掉。 */
export function asAskBotDeliveryPart(value: string): AskBotDeliveryPart | null {
  return value === 'deliverable' || value === 'failure' || value === 'progress' ? value : null
}

/**
 * 投出去之前**只看一眼、不改一个字**（2026-12-10）：
 * 手机按纯文本发，`**`/`##`/`---` 会原样露出；署名里若带「 · 20…」那是我们给旧副本留的后缀。
 *
 * 这条**只是观察**：结果照原样投出去。内容判断不许拦输出（12-09 那条红线），
 * 要改就改派活话术与成稿契约；这里只负责让真机跑完后有据可查。
 */
export function inspectDeliveryText(text: string): { markdown: boolean; signatureLines: number } {
  return {
    // 手机按纯文本发：成稿里带 ** / ## / --- 就会原样露出。
    markdown: /(\*\*|^#{1,6}\s|^---\s*$)/m.test(text),
    // 署名现在由写帖那一侧拼进正文末尾（「—— <角色名>」）。写帖角色若自己也写一行，
    // 读者会看到两行署名、破折号还不一定一样——真机上这条最像排版坏。只数、不改。
    signatureLines: text.split('\n').filter((line) => /^—{1,2}\s*\S/u.test(line.trim())).length
  }
}

export async function deliverAskBotResult(input: {
  requestKey: string
  text: string
  /** 缺省成稿；状态栏与失败句由产品显式给，平台不猜。 */
  part?: AskBotDeliveryPart
  /** 产品给的来源身份：原样进投递记录，不传就不带。`sourceType` 只用投递契约那个闭集。 */
  source?: Readonly<{ sourceType: ChannelDeliverySource; sourceId: string }>
  now?: number
  log?: (event: string, fields?: Record<string, unknown>) => void
}): Promise<AskBotAsyncDeliveryResult> {
  const at = input.now ?? Date.now()
  prune(at)
  const text = input.text.trim()
  if (text === '') return 'origin-null'

  const part = input.part ?? 'deliverable'
  // 幂等键带 part：同一个 requestKey 的成稿、署名、失败句是三条不同的消息，
  // 但**同一个 part 只投一条**——同一次派活的第二份成稿不许再发（读者会看到两份不一样的稿）。
  const deliveryKey = `${input.requestKey}:${part}`
  // 失败句是**事件**不是稿件：同一单连续两次失败、文案一样，也必须两条都到（2026-12-12）。
  // 所以它既不进 requestKey:part 的幂等，也不复用同一个 sourceId（投递层按 sourceId 幂等）。
  const oncePerRequest = part !== 'failure'
  if (oncePerRequest && delivered.has(deliveryKey)) {
    input.log?.('ask-bot-async-skipped', { reason: 'duplicate', requestKey: input.requestKey, part })
    return 'duplicate'
  }
  // **不删** origin：同一单的成稿、署名、失败句是三条消息，后面的 part 还要用它；
  // 过期交给 `prune`（10 分钟窗）。
  const origin = origins.get(input.requestKey)
  if (origin === undefined) {
    input.log?.('ask-bot-async-skipped', { reason: 'origin-null', requestKey: input.requestKey })
    return 'origin-null'
  }
  const target = sink
  if (target === null) {
    input.log?.('ask-bot-async-skipped', { reason: 'no-sink', requestKey: input.requestKey })
    return 'no-sink'
  }
  if (oncePerRequest) delivered.set(deliveryKey, at)
  try {
    const outcome = await target({
      conversationKey: origin.conversationKey,
      text,
      turnId: `askbot:${input.requestKey}:${part}`,
      part,
      // 失败句每次一个来源身份：投递层按 sourceId 幂等，共用一个就会把第二次当重放。
      ...(part === 'failure'
        ? { source: { sourceType: 'agent-notify' as const, sourceId: `${input.requestKey}:failure@${at}` } }
        : input.source === undefined ? {} : { source: input.source })
    })
    // 出口那边也可能给出「跳过」（找不到会话等）。**不许把没发出去记成已发**：
    // 撤回标记，留一行带原因的日志，让下一次还有机会。
    const state = (outcome as { state?: unknown } | null)?.state
    if (state === 'skipped' || state === 'failed') {
      delivered.delete(deliveryKey)
      input.log?.('ask-bot-async-skipped', {
        reason: (outcome as { reason?: string }).reason ?? (outcome as { code?: string }).code ?? String(state),
        requestKey: input.requestKey,
        part
      })
      return 'skipped'
    }
  } catch (error) {
    // 投失败要能补：把「已直投」撤回，下一次同键还能再试；日志留原文。
    delivered.delete(deliveryKey)
    input.log?.('ask-bot-async-failed', {
      requestKey: input.requestKey,
      reason: error instanceof Error ? error.message : String(error)
    })
    return 'no-sink'
  }
  input.log?.('ask-bot-async-delivered', {
    requestKey: input.requestKey,
    part,
    dispatchId: origin.dispatchId,
    conversationKeyLength: origin.conversationKey.length,
    textLength: text.length,
    ...inspectDeliveryText(text)
  })
  return 'delivered'
}

/** 诊断/用例用。 */
export function forgetAskBotAsyncState(): void {
  origins.clear()
  delivered.clear()
  sink = null
}
