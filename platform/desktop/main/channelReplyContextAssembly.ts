import type { PushSourceHit } from '../../notifications/runtime/notificationPushSource'
import {
  buildResolvedReplyContext,
  buildUnresolvedReplyContext,
  type ReplyContextLanguage
} from '../../ai/agent-platform/channels/channelReplyContext'

/**
 * 装配层：把「这条推送是谁发的」查询接成 coordinator 需要的 `replyContext`。
 *
 * 为什么单独抽出来：`channelsAndJobs` 是构造顺序密集的装配文件，拼文本的逻辑留在那里
 * 既难测也容易被下一次改动顺手改歪。这里只做三件事——查来源、取角色名、按语言选句，
 * 文本本身仍由 `channelReplyContext` 那一份构建函数产出（不在这里手写第二份）。
 */
export type ChannelReplyContextBuilder = (input: {
  channelId: string
  replyToProviderMessageId: string
  /** 被引用那条的原文（入站带过来）；来源查不到时用它。 */
  replyToProviderText?: string
}) => Promise<{ kind: 'resolved' | 'unresolved'; text: string }>

export function createChannelReplyContext(input: {
  findSource: (query: {
    channelId: string
    providerMessageId: string
    language: ReplyContextLanguage
  }) => Promise<PushSourceHit | null>
  agentNameOf: (agentId: string) => Promise<string | undefined>
  getLanguage: () => Promise<ReplyContextLanguage>
}): ChannelReplyContextBuilder {
  return async ({ channelId, replyToProviderMessageId, replyToProviderText }) => {
    const language = await input.getLanguage()
    const hit = await input.findSource({ channelId, providerMessageId: replyToProviderMessageId, language })
    if (hit === null) {
      // 查不到来源不等于不知道他在回什么：Telegram 给的引用原文照样交给模型。
      return {
        kind: 'unresolved',
        text: buildUnresolvedReplyContext({ language, channelId, ...(replyToProviderText === undefined ? {} : { quotedText: replyToProviderText }) })
      }
    }
    const name = await input.agentNameOf(hit.agentId)
    return {
      kind: 'resolved',
      text: buildResolvedReplyContext({
        channelId,
        sourceAgentId: hit.agentId,
        ...(name === undefined ? {} : { sourceAgentName: name }),
        ...(hit.sentAt === undefined ? {} : { sentAt: hit.sentAt }),
        quotedText: hit.text,
        language
      })
    }
  }
}
