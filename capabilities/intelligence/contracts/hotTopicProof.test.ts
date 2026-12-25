import { describe, expect, it } from 'vitest'

import {
  hotTopicProofOfRecord,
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

  it('拒绝不安全 URL：localhost / loopback / 私网 / link-local 元数据 / userinfo / 非 http(s)', () => {
    for (const sourceUrl of [
      'http://localhost/a', 'http://127.0.0.1/a', 'http://10.0.0.1/a', 'http://192.168.1.2/a',
      'http://169.254.169.254/latest/meta-data', 'http://[::1]/a', 'https://user:pass@example.com/a',
      'ftp://example.com/a'
    ]) {
      expect(isValidHotTopicProof({ ...proof, sourceUrl }), sourceUrl).toBe(false)
      expect(hotTopicSourceHostnameOf(sourceUrl), sourceUrl).toBeUndefined()
    }
  })

  it('proof 投影可显式要求 proven+eligible=1（worthy 新候选口径）；旧候选默认不看 eligible', () => {
    const record = {
      slug: 'a', topicTag: '#A', topicUrl: 'https://www.binance.com/h/a', rank: 1,
      firstSeenAt: '2026-12-26T01:00:00.000Z', marketInfo: true, state: 'proven' as const,
      attempts: 1, lastErrorCode: 'none' as const, sourceUrl: proof.sourceUrl,
      sourceName: proof.sourceName, evidence: proof.evidence, evidenceKind: proof.evidenceKind,
      proofFetchedAt: proof.fetchedAt, eligible: false, updatedAt: proof.fetchedAt
    }
    expect(hotTopicProofOfRecord(record)?.sourceName).toBe('CoinDesk')
    expect(hotTopicProofOfRecord(record, { requireEligible: true })).toBeUndefined()
    expect(hotTopicProofOfRecord({ ...record, eligible: true }, { requireEligible: true })?.sourceName).toBe('CoinDesk')
  })
})
