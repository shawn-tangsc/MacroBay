import { describe, expect, it } from 'vitest'

import { createNotificationCopyPort } from '@platform/notifications/contracts/notificationCopyPort'
import type { NotificationRecord } from '@platform/notifications/contracts/notificationContracts'
import { formatPushText } from '@platform/notifications/delivery/channelPushPort'
import { notificationCopy } from '@platform/i18n/notificationCopy'
import { createNotificationDelivery } from '@platform/notifications/runtime/notificationRuntimeDelivery'

import {
  SQUARE_HOT_TOPICS_NEW_PROOF_LIMITS,
  renderSquareHotTopicsNewBatch,
  squareHotTopicsNewBatchKey,
  type SquareHotTopicsNewBatch
} from './hotTopicsNewArrivalSentences'

const proof = (overrides: Partial<{ sourceName: string; sourceUrl: string; evidence: string }> = {}) => ({
  sourceName: 'CoinDesk',
  sourceUrl: 'https://www.coindesk.com/markets/btc/',
  evidence: 'Bitcoin ETF inflows returned on Friday.',
  evidenceKind: 'fetched-article' as const,
  fetchedAt: '2026-12-26T01:00:00.000Z',
  ...overrides
})

function batchOf(items: SquareHotTopicsNewBatch['items']): SquareHotTopicsNewBatch {
  return { batchKey: squareHotTopicsNewBatchKey(items.map((item) => item.tag)), capturedAt: '2026-12-26T01:05:00.000Z', items }
}

describe('新上榜热点推送证明行（#85 §7）', () => {
  it('每条事实行下单独一行「来源：{source} · {evidence}」/「Source: ...」，条目间无空行、无链接/动作、reasonKind internal', () => {
    const zh = renderSquareHotTopicsNewBatch(batchOf([
      { rank: 1, tag: '#BTC ETF', discussingCount: 990412, proof: proof() },
      { rank: 4, tag: '#ETH', discussingCount: 79373, proof: proof({ sourceName: 'The Block', evidence: 'Ethereum validators approve an upgrade.' }) }
    ]), 'zh-CN')
    expect(zh).toEqual({
      title: '🐵 申猴 · 新上榜热点 2 条',
      body: [
        '1. #BTC ETF（第1 · 浏览 990,412）',
        '来源：CoinDesk · Bitcoin ETF inflows returned on Friday.',
        '2. #ETH（第4 · 浏览 79,373）',
        '来源：The Block · Ethereum validators approve an upgrade.'
      ].join('\n'),
      reason: '这一轮热点榜有新上榜的话题，推给你看看。',
      reasonKind: 'internal'
    })
    const en = renderSquareHotTopicsNewBatch(batchOf([
      { rank: 1, tag: '#BTC ETF', discussingCount: 990412, proof: proof() }
    ]), 'en-US')
    expect(en).toEqual({
      title: '🐵 Monkey · 1 new hot topics',
      body: [
        '1. #BTC ETF (No. 1 · 990,412 views)',
        'Source: CoinDesk · Bitcoin ETF inflows returned on Friday.'
      ].join('\n'),
      reason: 'New topics appeared on the hot board this round, so here they are.',
      reasonKind: 'internal'
    })
  })

  it('缺来源/证据或不合法的条目不渲染也不计数；来源名缺失回退域名；来源行不拼 URL/不写未知', () => {
    const view = renderSquareHotTopicsNewBatch(batchOf([
      { rank: 1, tag: '#NoProof' },
      { rank: 2, tag: '#BadProof', proof: proof({ sourceUrl: 'ftp://example.com/a' }) },
      { rank: 3, tag: '#ValidHostFallback', proof: proof({ sourceName: '   ' }) },
      { rank: 4, tag: '#ValidMissingEvidence', proof: proof({ evidence: '   ' }) },
      { rank: 5, tag: '#Valid', proof: proof() }
    ]), 'zh-CN')
    expect(view?.title).toBe('🐵 申猴 · 新上榜热点 2 条')
    expect(view?.body).toBe([
      '1. #ValidHostFallback（第3）',
      '来源：coindesk.com · Bitcoin ETF inflows returned on Friday.',
      '2. #Valid（第5）',
      '来源：CoinDesk · Bitcoin ETF inflows returned on Friday.'
    ].join('\n'))
    expect(view?.body).not.toContain('coindesk.com/markets')
    expect(view?.body).not.toContain('来源：未知')
    expect(SQUARE_HOT_TOPICS_NEW_PROOF_LIMITS.evidence).toEqual({ 'zh-CN': 60, 'en-US': 120 })
    expect(SQUARE_HOT_TOPICS_NEW_PROOF_LIMITS.source).toEqual({ 'zh-CN': 24, 'en-US': 48 })
  })

  it('证据/来源空白折叠成一行并按语言码点截断（zh 60/en 120；来源 zh 24/en 48，含省略号、不拆 emoji）', () => {
    const longEvidence = '😀'.repeat(150) + '\n\n  more text'
    const longSource = '来源机构名称很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长'
    const zh = renderSquareHotTopicsNewBatch(batchOf([
      { rank: 1, tag: '#T', proof: proof({ evidence: longEvidence, sourceName: longSource }) }
    ]), 'zh-CN')!
    const zhLines = zh.body.split('\n')
    expect(zhLines[1]).toContain('来源：')
    const zhEvidence = zhLines[1]!.split(' · ')[1]!
    expect(Array.from(zhEvidence)).toHaveLength(60)
    expect(zhEvidence.endsWith('…')).toBe(true)
    expect(Array.from(zhLines[1]!.split(' · ')[0]!.replace(/^来源：/u, ''))).toHaveLength(24)

    const en = renderSquareHotTopicsNewBatch(batchOf([
      { rank: 1, tag: '#T', proof: proof({ evidence: longEvidence, sourceName: longSource }) }
    ]), 'en-US')!
    const enLine = en.body.split('\n')[1]!
    const enEvidence = enLine.split(' · ')[1]!
    expect(Array.from(enEvidence)).toHaveLength(120)
    expect(enEvidence.endsWith('…')).toBe(true)
    expect(Array.from(enLine.split(' · ')[0]!.replace(/^Source: /u, ''))).toHaveLength(48)
    // 证据空白折叠：没有换行/连续空白
    expect(enEvidence).not.toContain('\n')
    expect(enEvidence).not.toMatch(/ {2,}/u)
  })

  it('reasonKind:internal → 手机实发只含 title+空行+body，不含 reason 句', async () => {
    const rendered = renderSquareHotTopicsNewBatch(batchOf([
      { rank: 1, tag: '#BTC ETF', proof: proof() }
    ]), 'zh-CN')!
    const en = renderSquareHotTopicsNewBatch(batchOf([
      { rank: 1, tag: '#BTC ETF', proof: proof() }
    ]), 'en-US')!
    const record = {
      id: 'record-hot-1', owner: 'market-intelligence', sourceId: 'market-intelligence.square-hot-topics',
      eventTypeId: 'market-intelligence.square-hot-topics.new-topics', productId: 'market-intelligence',
      delivery: {}, severity: 'info', priority: 'normal', channels: ['center', 'channel'],
      state: 'unread', actions: [], occurrenceCount: 1,
      rendered: { 'zh-CN': rendered, 'en-US': en },
      createdAt: '2026-12-26T01:05:00.000Z', updatedAt: '2026-12-26T01:05:00.000Z'
    } as unknown as NotificationRecord
    const delivery = createNotificationDelivery({
      clock: { now: () => new Date('2026-12-26T01:05:00.000Z'), timeZone: () => 'UTC' },
      now: () => '2026-12-26T01:05:00.000Z',
      diagnostics: () => undefined,
      copy: createNotificationCopyPort({ platform: notificationCopy, products: undefined })
    })
    const content = await delivery.resolveContent(record, 'zh-CN')
    expect(content.reasonInternal).toBe(true)
    expect(content.reason).toBe('这一轮热点榜有新上榜的话题，推给你看看。')
    const pushText = formatPushText(content)
    expect(pushText).toBe(`🐵 申猴 · 新上榜热点 1 条\n\n${rendered.body}`)
    expect(pushText).not.toContain('推给你看看')
    expect(pushText).not.toContain('这一轮热点榜')
  })
})
