import { describe, expect, it } from 'vitest'

import { NEWS_SENTIMENT_EVENT_KINDS } from '../schema/newsSentiment'
import {
  isNewsHandoffCandidate,
  newsHandoffQuestion,
  parseNewsHandoffAnswer
} from './newsHandoffQuestion'

/** 测试用池内闭集（生产从契约常量传入，这里只放测试自己的副本）。 */
const POOL = ['BTC', 'ETH', 'AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META', 'TSLA', 'AVGO', 'QQQ', 'SPY'] as const

describe('突发交接判定题面与解析（A7 / S2）', () => {
  it('候选筛：只认 13 类里的 5 个候选类，缺席/不在闭集/常规新闻一律不进候选', () => {
    for (const kind of ['corporate', 'policy', 'enforcement', 'etf-approval', 'other']) {
      expect(isNewsHandoffCandidate(kind), kind).toBe(true)
    }
    for (const kind of ['macro-release', 'exploit', 'halt', 'listing', 'delisting', 'market-move', 'etf-flow', 'capital-flow']) {
      expect(isNewsHandoffCandidate(kind), kind).toBe(false)
    }
    expect(isNewsHandoffCandidate(undefined)).toBe(false)
    expect(isNewsHandoffCandidate('')).toBe(false)
    expect(isNewsHandoffCandidate('made-up')).toBe(false)
    expect(NEWS_SENTIMENT_EVENT_KINDS.every(kind => typeof isNewsHandoffCandidate(kind) === 'boolean')).toBe(true)
  })

  it('题面：6 行键值格式、5 类 type 与 3 类 confirmation 的闭集、池内清单、保守档、不写时刻/键/方向', () => {
    const text = newsHandoffQuestion({
      title: '英伟达 CEO 黄仁勋辞任',
      itemId: 'item-1',
      publishedAt: '2026-12-23T21:02:13.000Z',
      articleText: 'Nvidia said Jensen Huang resigned as CEO.',
      pool: POOL,
      peerSources: [
        { sourceId: 'reuters', title: 'Nvidia CEO resigns', publishedAt: '2026-12-23T21:05:00Z', url: 'https://example.com/r' }
      ]
    })
    expect(text).toContain('type=personnel|corporate-action|policy|geopolitical|other')
    expect(text).toContain('confirmation=official|multi-source|rumor')
    expect(text).toContain(`instruments=池内标的代码，逗号分隔，只能从这个闭集里选：${POOL.join(', ')}`)
    expect(text).toContain('gaps=缺什么')
    expect(text).toContain('不确定时取保守档')
    expect(text).toContain('不要写方向、点位、仓位、止损或交易建议')
    expect(text).toContain('不要写确认时刻、事件键')
    expect(text).toContain('同一事件的其他来源')
    expect(text).toContain('- reuters：Nvidia CEO resigns')
    expect(text).toContain('标题：英伟达 CEO 黄仁勋辞任')
  })

  it('正常回答：5 项全解出、标的落池内、依据收下', () => {
    const parsed = parseNewsHandoffAnswer([
      'type=personnel | 英伟达公告 CEO 辞任',
      'subject=英伟达 / 黄仁勋',
      'fact=英伟达宣布黄仁勋辞去 CEO，即刻生效。',
      'confirmation=official | 英伟达官网公告',
      'instruments=NVDA, qqq',
      'gaps=无'
    ].join('\n'), POOL)
    expect(parsed).toEqual({
      type: 'personnel',
      subject: '英伟达 / 黄仁勋',
      fact: '英伟达宣布黄仁勋辞去 CEO，即刻生效。',
      confirmation: 'official',
      confirmationBasis: '英伟达官网公告',
      affectedSymbols: ['NVDA', 'QQQ'],
      outOfPoolSymbols: [],
      gaps: []
    })
  })

  it('池外标的由代码剔出来、写进 gaps，不进 affectedSymbols', () => {
    const parsed = parseNewsHandoffAnswer([
      'type=personnel | CEO 辞任',
      'confirmation=official | 公司公告',
      'instruments=NVDA, AMD',
      'gaps=原文没写生效时间；单一来源'
    ].join('\n'), POOL)
    expect(parsed!.affectedSymbols).toEqual(['NVDA'])
    expect(parsed!.outOfPoolSymbols).toEqual(['AMD'])
    expect(parsed!.gaps).toEqual(['原文没写生效时间', '单一来源', '池外标的：AMD'])
  })

  it('形状不合格（type/confirmation 缺或越界）→ undefined：不算 not-handoff、不猜', () => {
    expect(parseNewsHandoffAnswer('subject=某公司\nconfirmation=official', POOL)).toBeUndefined()
    expect(parseNewsHandoffAnswer('type=personnel\nfact=某件事', POOL)).toBeUndefined()
    expect(parseNewsHandoffAnswer('type=deal | 自造类\nconfirmation=official', POOL)).toBeUndefined()
    expect(parseNewsHandoffAnswer('type=personnel\nconfirmation=confirmed', POOL)).toBeUndefined()
    expect(parseNewsHandoffAnswer('完全不是键值回答', POOL)).toBeUndefined()
  })

  it('type/confirmation 缺依据、标的空串、gaps 写无：都只缺那项，不判整条失败', () => {
    const parsed = parseNewsHandoffAnswer([
      'type=other',
      'confirmation=rumor',
      'instruments=无',
      'gaps=无'
    ].join('\n'), POOL)
    expect(parsed).toEqual({
      type: 'other',
      confirmation: 'rumor',
      affectedSymbols: [],
      outOfPoolSymbols: [],
      gaps: []
    })
  })

  it('relatedReleaseKey：题面给候选 releaseKey 并要求只能从中选或留空；没有候选时要求留空', () => {
    const withCandidates = newsHandoffQuestion({
      title: '美国 CPI 高于预期',
      pool: POOL,
      releaseCandidates: [
        { releaseKey: 'us-cpi|2026-12', title: 'CPI', scheduledAt: '2026-12-23T21:30:00.000Z' },
        { releaseKey: 'us-fomc-decision|2026-12-17', title: 'FOMC', scheduledDate: '2026-12-17', isFomc: true }
      ]
    })
    expect(withCandidates).toContain('relatedReleaseKey=')
    expect(withCandidates).toContain('不要自造键')
    expect(withCandidates).toContain('- us-cpi|2026-12：CPI')
    expect(withCandidates).toContain('us-fomc-decision|2026-12-17：FOMC（2026-12-17，仅日期）（FOMC）')
    const without = newsHandoffQuestion({ title: 'x', pool: POOL })
    expect(without).toContain('relatedReleaseKey=')
    expect(without).toContain('可关联的宏观发布：无（relatedReleaseKey 必须留空）')
  })

  it('relatedReleaseKey 解析：候选集合内保留；候选外/留空/无 → 丢弃留空', () => {
    const base = [
      'type=corporate-action | 公司动作',
      'confirmation=official | 公司公告',
      'instruments=NVDA'
    ].join('\n')
    const allowed = ['us-cpi|2026-12', 'us-fomc-decision|2026-12-17']
    expect(parseNewsHandoffAnswer(`${base}\nrelatedReleaseKey=us-cpi|2026-12`, POOL, allowed)?.relatedReleaseKey)
      .toBe('us-cpi|2026-12')
    expect(parseNewsHandoffAnswer(`${base}\nrelatedReleaseKey=made-up|2026-12`, POOL, allowed)?.relatedReleaseKey)
      .toBeUndefined()
    expect(parseNewsHandoffAnswer(`${base}\nrelatedReleaseKey=us-cpi|2026-12`, POOL, [])?.relatedReleaseKey)
      .toBeUndefined()
    expect(parseNewsHandoffAnswer(`${base}\nrelatedReleaseKey=`, POOL, allowed)?.relatedReleaseKey).toBeUndefined()
    expect(parseNewsHandoffAnswer(`${base}\nrelatedReleaseKey=无`, POOL, allowed)?.relatedReleaseKey).toBeUndefined()
    expect(parseNewsHandoffAnswer(base, POOL, allowed)?.relatedReleaseKey).toBeUndefined()
  })
})
