import { describe, expect, it } from 'vitest'

import { replyLinkLogFields } from './channelInboundLog'

/**
 * 入站回复关联那一行的三种「查不到」（2026-12-10）：
 * a 查到推送记录 → lookup=push-record，不带 reason
 * b 我们压根不记这类消息的上游 id（普通回答/成稿/别人的消息）→ lookup=not-recorded
 * c 连被引用那条是谁发的都拿不到 → lookup=missing（真缺口）
 * d 不是回复 → 只有 hasReplyTo:false
 */
describe('channel.inbound-reply-link 的字段', () => {
  it('a 查到推送记录', () => {
    expect(replyLinkLogFields({ kind: 'resolved', replyToProviderMessageId: '450', lookup: 'push-record', hasQuotedText: true }))
      .toEqual({ hasReplyTo: true, resolved: true, replyToProviderMessageId: '450', lookup: 'push-record', hasQuotedText: true })
  })

  it('b 预期内查不到：不是「缺件」，但仍然是 unresolved', () => {
    expect(replyLinkLogFields({ kind: 'unresolved', replyToProviderMessageId: '1037', lookup: 'not-recorded', hasQuotedText: false }))
      .toEqual({ hasReplyTo: true, resolved: false, replyToProviderMessageId: '1037', lookup: 'not-recorded', hasQuotedText: false, reason: 'source-not-found' })
  })

  it('c 判不了归属（连作者都拿不到）→ missing，与 b 分开', () => {
    expect(replyLinkLogFields({ kind: 'unresolved', replyToProviderMessageId: '1038', lookup: 'missing', hasQuotedText: false }))
      .toMatchObject({ lookup: 'missing', reason: 'source-not-found' })
  })

  it('d 不是回复', () => {
    expect(replyLinkLogFields({ kind: 'no-reply-to' })).toEqual({ hasReplyTo: false })
  })
})
