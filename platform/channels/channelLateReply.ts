import type { ChannelDeliveryResult } from './ChannelDeliveryContracts'

/**
 * **迟到回复**投递：一次频道提问对应一次派发，派发结束这条路就关了；但派发出去的子活
 * （例如祖师爷把帖子交给巳蛇写）可能在几秒后才产出文本，那段字落在会话里、没有任何路能回到手机。
 *
 * 这一层只回答一件事：**这个会话里后来又多出来的一段 bot 文本，要不要、往哪条通道发。**
 *
 * 四条边界（用户 2026-12-09 定的形状）：
 * - **有活跃派发时不立刻发，但不许丢掉**（2026-12-10 真机丢件）：那一轮自己的回复负责它，
 *   立刻发就是双发；可**直接丢掉**会把「子活真正写完的结果」吞掉——05:44:08 就吞了一条。
 *   所以改成有界等待：派发落定后重试，重试仍走同一个出口（内容去重兜底，重复的记 duplicate）；
 * - **只发回发起它的那条通道会话**：按 `conversationHash` 找回会话，找不到就不发（不猜聊天）；
 * - **同一 turn 只发一次**：靠投递层既有的 claim 唯一键去重（`sourceId` 由 turnId 派生），
 *   重放回来的 `replayed` 记为 duplicate，不再发第二遍；
 * - **不新开第二个发送函数**：文本仍走 `ChannelDeliveryService.deliver`（sanitize/纯文本/审计/失败码都在那）。
 *
 * 触发来源不在这里：宿主要把「这个会话产生了新一轮 bot 输出」以事件交进来（`conversationKey` 用我们
 * 给端口的那把会话键）。**不许轮询聊天记录去猜**——那是第二条判定来源。
 */
export type ChannelLateReplyEvent = Readonly<{
  /** 我们交给旁路端口的会话键（= conversationHash）。 */
  conversationKey: string
  text: string
  /** 这一轮 bot 输出的身份：去重键由它派生，同一个 turn 重复上报只发一次。 */
  turnId: string
  /**
   * 旁路「有活跃派发就等一下」那道闸（**只给 ask_bot 的直投用**）。
   *
   * 那道闸是为 feed 事件防双发设计的：同一会话里派发还没落定时，那段文本属于派发自己那一轮。
   * 但 `ask_bot` 的异步结果是**另一次派活**的产出，它有唯一键 `askbot:<requestKey>` 与自己的去重，
   * 不依赖这道闸；让它等反而会出现「祖师爷回合拖长 → 结果被 skip:active-dispatch 丢掉」。
   */
  skipActiveDispatch?: boolean
  /** 关掉内容去重（失败通知用；默认开）。 */
  dedupeContent?: boolean
  /**
   * 产品给的来源身份（2026-12-10）：原样写进 `channel_delivery_attempts.source_type/source_id`，
   * 供「按这条判断反查发没发」用。**不传就维持现状**（`agent-notify` + 由 turnId 派生）。
   *
   * `sourceType` 只收闭集里的值：内容去重只对 `inbound-reply` / `agent-notify` 生效，
   * 放一个产品自造的档进去等于把已有的去重绕过（Chief 2026-12-10 定：不开任意字符串）。
   */
  source?: Readonly<{ sourceType: string; sourceId: string }>
}>

export type ChannelLateReplyOutcome =
  | Readonly<{ state: 'delivered' }>
  | Readonly<{ state: 'duplicate' }>
  | Readonly<{ state: 'skipped'; reason: 'active-dispatch' | 'unknown-conversation' | 'empty-text' }>
  | Readonly<{ state: 'failed'; code: string }>

export type ChannelLateReplyDelivery = {
  deliver: (event: ChannelLateReplyEvent) => Promise<ChannelLateReplyOutcome>
}

export function lateReplySourceId(turnId: string): string {
  return `channel-late-reply:${turnId}`
}

export function createChannelLateReplyDelivery(deps: {
  findConversation: (conversationHash: string) => { channelId: string; conversationId: string; agentId: string } | null
  hasActiveDispatch: (conversationId: string) => boolean
  deliver: (input: {
    channelId: string
    agentId: string
    conversationId: string
    source: 'agent-notify'
    sourceId: string
    text: string
    dedupeContent?: boolean
  }) => Promise<ChannelDeliveryResult>
  log?: (event: string, fields?: Record<string, unknown>) => void
  /**
   * 有活跃派发时的有界等待策略（默认 5 次 × 2 秒 = 10 秒；再长会把 feed 消费拖住）。
   * 等待期间不占住调用方：每次等待后重新问一次 `hasActiveDispatch`；到点还活跃才落 skipped。
   */
  activeDispatchWait?: Readonly<{ attempts: number; intervalMs: number; sleep?: (ms: number) => Promise<void> }>
  /**
   * 投递**真的成功**之后回调一次（`state === 'delivered'`）。
   *
   * 唯一用途是让装配点接「一条迟到回复已经到手机」这个事实（2026-12-10 的换 part 实验）。
   * 三条边界：回调在返回值确定之后才调；回调抛错只吞掉，不许改变这次投递的结果；它同步执行，
   * 谁要做延时动作谁自己排。
   */
  onDelivered?: (outcome: ChannelLateReplyOutcome) => void
}): ChannelLateReplyDelivery {
  return {
    async deliver(event) {
      const text = event.text.trim()
      const conversationKey = event.conversationKey.trim()
      if (text.length === 0 || conversationKey.length === 0 || event.turnId.trim().length === 0) {
        deps.log?.('channel.late-reply.skipped', { reason: 'empty-text', turnId: event.turnId })
        return { state: 'skipped', reason: 'empty-text' }
      }
      const conversation = deps.findConversation(conversationKey)
      if (conversation === null) {
        // 找不到就少发一条，绝不猜聊天：发错人比漏发一条严重得多。
        deps.log?.('channel.late-reply.skipped', { reason: 'unknown-conversation', turnId: event.turnId })
        return { state: 'skipped', reason: 'unknown-conversation' }
      }
      if (event.skipActiveDispatch !== true && deps.hasActiveDispatch(conversation.conversationId)) {
        // 有界等待：派发落定就继续发（这不等于双发——那一轮的正文由它自己负责，
        // 这里等的是**子活后来多出来的那一段**）。到点还活跃才算真的跳过。
        const settled = await waitForActiveDispatchToSettle(deps, conversation.conversationId)
        deps.log?.(settled ? 'channel.late-reply.dispatch-settled' : 'channel.late-reply.skipped', {
          ...(settled ? { waitedMs: settledAfterMs(deps) } : { reason: 'active-dispatch' }),
          turnId: event.turnId,
          channelId: conversation.channelId
        })
        if (!settled) return { state: 'skipped', reason: 'active-dispatch' }
      }
      if (event.skipActiveDispatch === true && deps.hasActiveDispatch(conversation.conversationId)) {
        // 旁路不是静默：谁跳过了这道闸、跳的时候还有没有活跃派发，都要留一行。
        deps.log?.('channel.late-reply.dispatch-gate-bypassed', {
          turnId: event.turnId,
          channelId: conversation.channelId
        })
      }
      const source = event.source
      // 这条路只产出「助手主动发」这一档：闭集外的值（含 inbound-reply 那种带派发所有权的）一律拒。
      if (source !== undefined && source.sourceType !== 'agent-notify') {
        // 闭集外的档一律拒：写进去就绕开了内容去重（那条只认 inbound-reply / agent-notify）。
        deps.log?.('channel.late-reply.failed', {
          turnId: event.turnId,
          channelId: conversation.channelId,
          code: 'delivery-source-not-allowed'
        })
        return { state: 'failed', code: 'delivery-source-not-allowed' }
      }
      const result = await deps.deliver({
        channelId: conversation.channelId,
        agentId: conversation.agentId,
        conversationId: conversation.conversationId,
        // 出站文本只有一个发送函数；`agent-notify` 是「助手主动发」，与派发回复分开记。
        source: 'agent-notify',
        // 产品给了身份就原样用（一条消息一个 id）；没给仍按 turnId 派生。
        sourceId: source?.sourceId ?? lateReplySourceId(event.turnId),
        text,
        ...(event.dedupeContent === undefined ? {} : { dedupeContent: event.dedupeContent })
      })
      if (result.replayed === true) {
        deps.log?.('channel.late-reply.duplicate', { turnId: event.turnId, channelId: conversation.channelId })
        return { state: 'duplicate' }
      }
      if (result.status === 'delivered') {
        deps.log?.('channel.late-reply.delivered', { turnId: event.turnId, channelId: conversation.channelId })
        const delivered: ChannelLateReplyOutcome = { state: 'delivered' }
        try {
          deps.onDelivered?.(delivered)
        } catch {
          // 回调是「事后通知」，它的失败不是投递的失败。
        }
        return delivered
      }
      // 失败按既有失败面处理：码原样带出，不折成一句「发送失败」。
      deps.log?.('channel.late-reply.failed', {
        turnId: event.turnId,
        channelId: conversation.channelId,
        code: result.errorCode ?? result.status
      })
      return { state: 'failed', code: result.errorCode ?? result.status }
    }
  }
}

/**
 * 10 秒：足够覆盖「派发刚收尾、子活结果先到」这个常见窗口，又不至于把 feed 消费拖太久。
 * **局限要写出来**：活跃派发若超过 10 秒（子活跑得比这条长），这条仍会落 skipped——
 * 那属于上游 work 投递的设计问题（地址存成会话 id），不是这一层能补的。
 */
const DEFAULT_ACTIVE_DISPATCH_WAIT = Object.freeze({ attempts: 5, intervalMs: 2_000 })

/** 等派发落定：每 `intervalMs` 问一次，最多 `attempts` 次。只在「还活跃」时等，落定立刻返回。 */
async function waitForActiveDispatchToSettle(
  deps: Parameters<typeof createChannelLateReplyDelivery>[0],
  conversationId: string
): Promise<boolean> {
  const policy: Readonly<{ attempts: number; intervalMs: number; sleep?: (ms: number) => Promise<void> }> =
    deps.activeDispatchWait ?? DEFAULT_ACTIVE_DISPATCH_WAIT
  const sleep = policy.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  for (let attempt = 0; attempt < policy.attempts; attempt += 1) {
    await sleep(policy.intervalMs)
    if (!deps.hasActiveDispatch(conversationId)) return true
  }
  return !deps.hasActiveDispatch(conversationId)
}

function settledAfterMs(deps: Parameters<typeof createChannelLateReplyDelivery>[0]): number {
  const policy: Readonly<{ attempts: number; intervalMs: number }> = deps.activeDispatchWait ?? DEFAULT_ACTIVE_DISPATCH_WAIT
  return policy.attempts * policy.intervalMs
}
