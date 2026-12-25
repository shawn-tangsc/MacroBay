import { describe, expect, it } from 'vitest'

import {
  composeHotTopicCandidateText,
  newHotTopicCandidateOf,
  worthyCandidateOf,
  worthyEnrichedTextOf
} from './candidateSourceMapping'
import type { PostCandidateSourceNewHotTopicItem, PostCandidateSourceWorthyItem } from '../contracts/candidateSourcePort'

const proof = {
  sourceName: 'CoinDesk',
  sourceUrl: 'https://www.coindesk.com/markets/btc-etf/',
  evidence: 'Bitcoin exchange-traded funds took in $482 million on Friday, the strongest single-day inflow in three weeks.',
  evidenceKind: 'fetched-article' as const,
  fetchedAt: '2026-12-26T01:00:00.000Z'
}

const newHotItem: PostCandidateSourceNewHotTopicItem = {
  slug: 'new-topic', topicTag: '#新话题', topicUrl: 'https://www.binance.com/zh-CN/square/hashtag/new-topic',
  rank: 2, discussingCount: 1234567, firstCapturedAt: '2026-12-26T01:30:00.000Z', proof
}

const worthyItem: PostCandidateSourceWorthyItem = {
  slug: 'new-topic', topicTag: '#新话题', topicUrl: newHotItem.topicUrl,
  rank: 2, discussingCount: 1234567, importance: 3, eventKind: 'etf-flow',
  interpretation: '热点解读正文', postReason: '值得发帖：资金流已连续三天为正', interpretedAt: '2026-12-26T02:00:00.000Z',
  proof
}

describe('热点候选 text/url（#85 终稿）', () => {
  it('newHotTopicCandidateOf：text=事实行+空行+来源/证据行（无独立 URL 行、证据全文）；url=proof.sourceUrl', () => {
    const candidate = newHotTopicCandidateOf(newHotItem)!
    expect(candidate).toMatchObject({
      pool: 'material', contentKind: 'link', title: '#新话题',
      url: 'https://www.coindesk.com/markets/btc-etf/',
      sourceKind: 'analysis', sourceRef: 'square-hot-topic:new-topic', sourceLabel: '#新话题',
      idempotencyKey: 'hot-topic:new-topic', submittedBy: 'zodiac-monkey', providerKind: 'agent',
      eventAt: Date.parse('2026-12-26T01:30:00.000Z')
    })
    expect(candidate.text).toBe([
      '#新话题（币安广场热榜第 2 名 · 浏览 1,234,567）',
      '',
      `来源：CoinDesk · ${proof.evidence}`
    ].join('\n'))
    expect(candidate.text).not.toContain('https://')
    expect(candidate.text).not.toContain('binance.com')
  })

  it('缺 proof / proof 不合法（URL 非 http(s)、sourceName/evidence 空）→ 拒绝建候选，不造证明', () => {
    const { proof: _proof, ...withoutProof } = newHotItem
    expect(newHotTopicCandidateOf(withoutProof)).toBeUndefined()
    for (const bad of [
      { ...proof, sourceUrl: 'ftp://example.com/a' },
      { ...proof, sourceUrl: '/relative' },
      { ...proof, sourceName: '  ' },
      { ...proof, evidence: '' }
    ]) {
      expect(newHotTopicCandidateOf({ ...newHotItem, proof: bad }), JSON.stringify(bad)).toBeUndefined()
    }
  })

  it('composeHotTopicCandidateText 顺序：事实行 → 来源/证据行 → 空行 → 解读 → 空行 → 发帖理由；不覆盖证明/已有解读', () => {
    expect(composeHotTopicCandidateText({
      factLine: '#新话题（币安广场热榜第 2 名 · 浏览 1,234,567）', proof,
      interpretation: '热点解读正文', postReason: '发帖理由'
    })).toBe([
      '#新话题（币安广场热榜第 2 名 · 浏览 1,234,567）',
      '',
      `来源：CoinDesk · ${proof.evidence}`,
      '',
      '热点解读正文',
      '',
      '发帖理由'
    ].join('\n'))
    expect(composeHotTopicCandidateText({
      factLine: '#新话题（币安广场热榜第 2 名 · 浏览 1,234,567）', proof
    })).toBe(`#新话题（币安广场热榜第 2 名 · 浏览 1,234,567）\n\n来源：CoinDesk · ${proof.evidence}`)
  })

  it('worthyEnrichedTextOf/worthyCandidateOf 保留证明并保序、url 用 proof.sourceUrl；无 proof 不出候选/不改写', () => {
    const text = worthyEnrichedTextOf(worthyItem)!
    expect(text).toBe([
      '#新话题（币安广场热榜第 2 名 · 浏览 1,234,567）',
      '',
      `来源：CoinDesk · ${proof.evidence}`,
      '',
      '热点解读正文',
      '',
      '值得发帖：资金流已连续三天为正'
    ].join('\n'))
    expect(worthyCandidateOf(worthyItem)).toMatchObject({
      text, url: 'https://www.coindesk.com/markets/btc-etf/',
      sourceRef: 'square-hot-topic:new-topic', idempotencyKey: 'hot-topic:new-topic'
    })
    const { proof: _proof, ...noProof } = worthyItem
    expect(worthyCandidateOf(noProof)).toBeUndefined()
    expect(worthyEnrichedTextOf(noProof)).toBeUndefined()
  })
})
