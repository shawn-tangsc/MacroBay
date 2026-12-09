/**
 * Owner: platform/desktop/main/composition。
 *
 * 迟到回复的装配（2026-12-09）：把频道侧的投递入口交给旁路的 feed 事件源。
 *
 * 为什么单独成文件：`channelsAndJobs.ts` 已到 500 行上限。这里只做「构造 + 注入」两件事，
 * **投递本身仍只走 `ChannelDeliveryService.deliver()`**（唯一出口，内容去重也在那一层）。
 */

import type { ChannelDeliveryResult } from '../../../ai/agent-platform/channels'
import {
  createChannelLateReplyDelivery,
  type ChannelLateReplyDelivery
} from '../../../ai/agent-platform/channels/channelLateReply'
import {
  findChannelConversationByKeyHash,
  hasActiveDispatchForConversation
} from '../../../ai/agent-platform/channels/channelLateReplyLookup'
import { setLateReplySink } from '../bypassEmbed/bypassEmbedDsBotChat'

type LateReplyDatabase = Parameters<typeof findChannelConversationByKeyHash>[0]

export function wireChannelLateReplies(input: {
  database: LateReplyDatabase
  deliver: (request: {
    channelId: string
    agentId: string
    conversationId: string
    source: 'agent-notify'
    sourceId: string
    text: string
  }) => Promise<ChannelDeliveryResult>
  log?: (event: string, fields?: Record<string, unknown>) => void
}): ChannelLateReplyDelivery {
  const delivery = createChannelLateReplyDelivery({
    findConversation: (conversationHash: string) => findChannelConversationByKeyHash(input.database, conversationHash),
    hasActiveDispatch: (conversationId: string) => hasActiveDispatchForConversation(input.database, conversationId),
    deliver: (request) => input.deliver(request),
    ...(input.log === undefined ? {} : { log: input.log })
  })
  // 旁路那边拿到这个 sink 后，feed 上「同一个频道会话又产出一轮 bot 文本」就能交到这里。
  setLateReplySink((event) => delivery.deliver(event))
  return delivery
}
