import type { PushSourceHit } from '../../notifications/runtime/notificationPushSource'
import {
  buildResolvedReplyContext,
  buildUnresolvedReplyContext,
  type ReplyContextLanguage
} from '../../ai/agent-platform/channels/channelReplyContext'
import type { ReplyLookup } from '../../ai/agent-platform/channels/ChannelInboundExecutionCoordinator'
import type { ChannelTurnMaterial } from '../../ai/agent-platform/channels/currentChannelTurn'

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
  /** 被引用那条是不是本 bot 发的：决定「预期查不到」还是「真缺口」。 */
  replyToFromBot?: boolean
}) => Promise<{ kind: 'resolved' | 'unresolved'; text: string; lookup: ReplyLookup; hasQuotedText: boolean; material?: ChannelTurnMaterial }>

export function createChannelReplyContext(input: {
  findSource: (query: {
    channelId: string
    providerMessageId: string
    language: ReplyContextLanguage
  }) => Promise<PushSourceHit | null>
  agentNameOf: (agentId: string) => Promise<string | undefined>
  getLanguage: () => Promise<ReplyContextLanguage>
}): ChannelReplyContextBuilder {
  return async ({ channelId, replyToProviderMessageId, replyToProviderText, replyToFromBot }) => {
    const language = await input.getLanguage()
    const hit = await input.findSource({ channelId, providerMessageId: replyToProviderMessageId, language })
    if (hit === null) {
      // 查不到也分两种：被引用那条是我们自己发的普通回答/成稿（这类我们压根不记上游 id，预期内），
      // 还是连「谁发的」都拿不到（判不了归属，这才是真缺口）。
      // 两种「查不到」：知道被引用那条是谁发的（我们发的回答/成稿、或别人的消息）→ 我们本来就不记它的 id；
      // 连作者都拿不到（老消息/删了）→ 判不了归属，这才是证据缺口。
      const lookup: ReplyLookup = replyToFromBot === undefined ? 'missing' : 'not-recorded'
      // 查不到来源不等于不知道他在回什么：Telegram 给的引用原文照样交给模型。
      const quoted = replyToProviderText?.trim() ?? ''
      return {
        kind: 'unresolved',
        lookup,
        // 「查不到来源」和「连引用原文都没有」是两件事：后者才是模型手里真的没有任何素材。
        hasQuotedText: quoted.length > 0,
        ...(quoted.length === 0 ? {} : { material: { text: quoted, lookup } as ChannelTurnMaterial }),
        text: buildUnresolvedReplyContext({ language, channelId, ...(quoted.length === 0 ? {} : { quotedText: quoted }) })
      }
    }
    const name = await input.agentNameOf(hit.agentId)
    return {
      kind: 'resolved',
      lookup: 'push-record',
      hasQuotedText: hit.text.trim().length > 0,
      ...(hit.text.trim().length === 0 ? {} : {
        material: {
          // 素材块要「标题 + 正文」：有标题就给，没标题只给正文（不拿正文首行冒充标题）。
          text: hit.body ?? hit.text,
          ...(hit.title === undefined ? {} : { title: hit.title }),
          sourceAgentId: hit.agentId,
          ...(name === undefined ? {} : { sourceAgentName: name }),
          ...(hit.sentAt === undefined ? {} : { sentAt: hit.sentAt }),
          // 结构化素材 id（2026-12-14）：生成帖子那条路要拿它回取原文。
          // 老记录没有这个字段就是没有——不从正文里认「素材 id：」那行（那是猜）。
          ...(hit.sourceItemId === undefined ? {} : { itemId: hit.sourceItemId }),
          lookup: 'push-record' as const
        }
      }),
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
