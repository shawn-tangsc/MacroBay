/**
 * Owner: platform/desktop/main/composition。
 *
 * 入站回复关联那一行日志的字段（2026-12-10）。抽出来有两个理由：
 *  - `channelsAndJobs` 正好贴着 500 行上限，加一行就超；
 *  - 「查不到」有三种，写法必须只有一处，否则下次有人又会写成一句含糊的 `source-not-found`。
 */
import type { ReplyLookup } from '../../../ai/agent-platform/channels/ChannelInboundExecutionCoordinator'

export type ReplyLinkEvent =
  | { kind: 'resolved' | 'unresolved'; replyToProviderMessageId: string; lookup: ReplyLookup; hasQuotedText: boolean }
  | { kind: 'no-reply-to' }

export function replyLinkLogFields(event: ReplyLinkEvent): Record<string, unknown> {
  if (event.kind === 'no-reply-to') return { hasReplyTo: false }
  return {
    hasReplyTo: true,
    resolved: event.kind === 'resolved',
    replyToProviderMessageId: event.replyToProviderMessageId,
    // 三种「查不到」分开：预期内（我们不记这类消息的 id）与真缺口（连作者都拿不到）不是一回事。
    lookup: event.lookup,
    // 模型手里到底有没有被引用那条的正文。没有它，「引用回一句」就只剩一句没有素材的话。
    hasQuotedText: event.hasQuotedText,
    ...(event.lookup === 'push-record' ? {} : { reason: 'source-not-found' })
  }
}
