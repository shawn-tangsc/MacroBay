import { describe, expect, it } from 'vitest'

import {
  hotTopicProofLineOf,
  hotTopicProofSourceNameOf,
  hotTopicSourceHostnameOf,
  isValidHotTopicProof
} from './hotTopicProof'

const proof = {
  sourceName: 'CoinDesk',
  sourceUrl: 'https://www.coindesk.com/markets/2026/12/26/btc/',
  evidence: 'Bitcoin rose above $100,000 as ETF inflows returned.',
  evidenceKind: 'fetched-article' as const,
  fetchedAt: '2026-12-26T01:00:00.000Z'
}

describe('热点数据证明契约（#85）', () => {
  it('合法 proof：http(s) 来源页 + 非空 sourceName/evidence + 闭集形态/fetchedAt；其余不合法', () => {
    expect(isValidHotTopicProof(proof)).toBe(true)
    expect(isValidHotTopicProof({ ...proof, evidenceKind: 'search-snippet' })).toBe(true)
    expect(isValidHotTopicProof({ ...proof, publishedAt: '2026-12-26T00:30:00.000Z' })).toBe(true)
    for (const bad of [
      null,
      'text',
      {},
      { ...proof, sourceUrl: 'ftp://example.com/a' },
      { ...proof, sourceUrl: '/relative' },
      { ...proof, sourceUrl: 'https://' },
      { ...proof, sourceName: '   ' },
      { ...proof, evidence: '' },
      { ...proof, evidenceKind: 'other' },
      { ...proof, fetchedAt: 123 }
    ]) {
      expect(isValidHotTopicProof(bad), JSON.stringify(bad)).toBe(false)
    }
  })

  it('来源行使用「来源：{source} · {evidence}」，证据原样不截断；来源名缺失回退域名（小写、去 www/端口/路径）', () => {
    expect(hotTopicProofLineOf(proof)).toBe(`来源：CoinDesk · ${proof.evidence}`)
    expect(hotTopicSourceHostnameOf('https://www.CoinDesk.com:443/markets/a?x=1#y')).toBe('coindesk.com')
    expect(hotTopicSourceHostnameOf('https://sub.example.com/a')).toBe('sub.example.com')
    expect(hotTopicSourceHostnameOf('not-a-url')).toBeUndefined()
    expect(hotTopicSourceHostnameOf('ftp://example.com/a')).toBeUndefined()
    expect(hotTopicProofSourceNameOf({ ...proof, sourceName: '  ' })).toBe('coindesk.com')
    expect(hotTopicProofSourceNameOf({ ...proof, sourceName: ' CoinDesk ' })).toBe('CoinDesk')
    expect(hotTopicProofSourceNameOf({ ...proof, sourceName: '', sourceUrl: 'not-a-url' })).toBeUndefined()
  })
})
