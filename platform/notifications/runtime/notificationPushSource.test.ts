import { describe, expect, it } from 'vitest'

import type { NotificationRecord } from '../contracts/notificationContracts'
import { findPushSourceAgent } from './notificationPushSource'

/**
 * 「这条推送是谁发的」的查找。键是 (channelId, 上游 message id)，不是尝试 id。
 */
function record(patch: Partial<NotificationRecord> = {}): NotificationRecord {
  return {
    id: 'notification-1',
    owner: 'product',
    productId: 'market-intelligence',
    sourceId: 'market-intelligence.signal.triggered',
    eventTypeId: 'market-intelligence.signal.triggered',
    delivery: {
      push: {
        state: 'sent-accepted',
        at: '2026-12-06T10:44:00.000Z',
        channels: [{
          channelId: 'channel-a',
          state: 'sent-accepted',
          attemptId: 'attempt-1',
          providerMessageId: '450',
          at: '2026-12-06T10:44:00.000Z'
        }]
      }
    },
    rendered: { 'zh-CN': { title: '申猴 · 情报黑市', body: '收到一条看空 BTC 的条目。', reason: '' } },
    severity: 'info',
    priority: 'normal',
    channels: ['center'],
    state: 'unread',
    actions: [],
    sourceAgentId: 'news-sentiment-analyst',
    occurrenceCount: 1,
    createdAt: '2026-12-06T10:44:00.000Z',
    updatedAt: '2026-12-06T10:44:00.000Z',
    ...patch
  } as NotificationRecord
}

describe('findPushSourceAgent', () => {
  it('finds the producing role by (channelId, upstream message id), with the text that was pushed', () => {
    expect(findPushSourceAgent({
      records: [record()], channelId: 'channel-a', providerMessageId: '450'
    })).toEqual({
      agentId: 'news-sentiment-analyst',
      // 合并文本给「引用原文」用；标题与正文另外各给一份，平台拼素材块时不再拆。
      text: '申猴 · 情报黑市\n收到一条看空 BTC 的条目。',
      title: '申猴 · 情报黑市',
      body: '收到一条看空 BTC 的条目。',
      sentAt: '2026-12-06T10:44:00.000Z'
    })
  })

  it('does not guess: unknown message id, other channel, or a record with no producing role → null', () => {
    expect(findPushSourceAgent({ records: [record()], channelId: 'channel-a', providerMessageId: '999' })).toBeNull()
    expect(findPushSourceAgent({ records: [record()], channelId: 'channel-b', providerMessageId: '450' })).toBeNull()
    expect(findPushSourceAgent({
      records: [record({ sourceAgentId: undefined })], channelId: 'channel-a', providerMessageId: '450'
    })).toBeNull()
  })

  it('matches only the upstream id — never the attempt id', () => {
    // 以前把上游 message id 塞进 attemptId，于是「回复关联」按尝试 id 查，永远查不对。
    expect(findPushSourceAgent({ records: [record()], channelId: 'channel-a', providerMessageId: 'attempt-1' })).toBeNull()
  })

  it('prefers the requested language and falls back to the other one', () => {
    const bilingual = record({
      rendered: {
        'zh-CN': { title: '申猴 · 情报黑市', body: '中文正文', reason: '' },
        'en-US': { title: 'Monkey · Sentiment', body: 'English body', reason: '' }
      }
    })
    expect(findPushSourceAgent({ records: [bilingual], channelId: 'channel-a', providerMessageId: '450', language: 'en-US' })?.text)
      .toContain('English body')
  })

  /**
   * 源头素材 id（2026-12-14）：以前只存在推送正文里一行字，手机回复那条要取原文时只能靠
   * 从文本里认形状；记录里既然有结构化字段，就原样带出，不再猜文本。
   */
  it('带上源头素材 id（结构化），老记录不带这个键就不猜文本', () => {
    const hit = findPushSourceAgent({
      records: [record({ sourceItemId: 'item-binance-square-news:398483682207362' })],
      channelId: 'channel-a',
      providerMessageId: '450'
    })
    expect(hit?.sourceItemId).toBe('item-binance-square-news:398483682207362')
    // 老记录没有这个字段：命中照旧，但不给 id——正文里那行「素材 id：…」不当依据（那是猜）。
    expect(findPushSourceAgent({ records: [record()], channelId: 'channel-a', providerMessageId: '450' })?.sourceItemId)
      .toBeUndefined()
  })
})
