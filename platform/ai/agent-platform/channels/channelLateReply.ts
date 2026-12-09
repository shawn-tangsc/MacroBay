import type { ChannelDeliveryResult } from './ChannelDeliveryContracts'

/**
 * **迟到回复**投递：一次频道提问对应一次派发，派发结束这条路就关了；但派发出去的子活
 * （例如祖师爷把帖子交给巳蛇写）可能在几秒后才产出文本，那段字落在会话里、没有任何路能回到手机。
 *
 * 这一层只回答一件事：**这个会话里后来又多出来的一段 bot 文本，要不要、往哪条通道发。**
 *
 * 四条边界（用户 2026-12-09 定的形状）：
 * - **有活跃派发时不发**：那一轮自己的回复负责它，两条都发就是双发；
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
  }) => Promise<ChannelDeliveryResult>
  log?: (event: string, fields?: Record<string, unknown>) => void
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
      if (deps.hasActiveDispatch(conversation.conversationId)) {
        deps.log?.('channel.late-reply.skipped', {
          reason: 'active-dispatch', turnId: event.turnId, channelId: conversation.channelId
        })
        return { state: 'skipped', reason: 'active-dispatch' }
      }
      const result = await deps.deliver({
        channelId: conversation.channelId,
        agentId: conversation.agentId,
        conversationId: conversation.conversationId,
        // 出站文本只有一个发送函数；`agent-notify` 是「助手主动发」，与派发回复分开记。
        source: 'agent-notify',
        sourceId: lateReplySourceId(event.turnId),
        text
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
