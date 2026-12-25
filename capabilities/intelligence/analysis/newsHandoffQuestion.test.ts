import { describe, expect, it } from 'vitest'

import { NEWS_SENTIMENT_EVENT_KINDS } from '../schema/newsSentiment'
import {
  NEWS_HANDOFF_CANDIDATE_EVENT_KINDS,
  isNewsHandoffCandidate,
  parseNewsHandoffObject
} from './newsHandoffQuestion'
import { newsSingleShotUserMessage } from './newsInterpretationRounds'

/** 测试用池内闭集（生产从契约常量传入，这里只放测试自己的副本）。 */
const POOL = ['BTC', 'ETH', 'AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META', 'TSLA', 'AVGO', 'QQQ', 'SPY'] as const

describe('突发交接判定：对象解析与闭集/池/候选校验（#84）', () => {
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

  it('题面：一次写清 5 类 type / 3 类 confirmation 闭集、池内清单、候选 releaseKey 与不写时刻/键/方向', () => {
    const text = newsSingleShotUserMessage({
      language: 'zh-CN',
      title: '英伟达 CEO 黄仁勋辞任',
      itemId: 'item-1',
      publishedAt: '2026-12-23T21:02:13.000Z',
      readingsBlock: '这次没有可用读数',
      pool: POOL,
      releaseCandidates: [
        { releaseKey: 'us-cpi|2026-12', title: 'CPI', scheduledAt: '2026-12-23T21:30:00.000Z' },
        { releaseKey: 'us-fomc-decision|2026-12-17', title: 'FOMC', scheduledDate: '2026-12-17', isFomc: true }
      ]
    })
    expect(text).toContain('type ∈ personnel|corporate-action|policy|geopolitical|other')
    expect(text).toContain('confirmation ∈ official|multi-source|rumor')
    expect(text).toContain(`instruments 是池内标的代码数组，只能从这个闭集里选：${POOL.join(', ')}`)
    expect(text).toContain('gaps 写缺什么')
    expect(text).toContain('不确定时取保守档')
    expect(text).toContain('不要写方向、点位、仓位、止损或交易建议')
    expect(text).toContain('不要写确认时刻、事件键')
    expect(text).toContain('- us-cpi|2026-12：CPI')
    expect(text).toContain('- us-fomc-decision|2026-12-17：FOMC（2026-12-17，仅日期）（FOMC）')
    expect(text).toContain('标题：英伟达 CEO 黄仁勋辞任')

    // 题面按真正的 eventKind 候选集写（corporate/policy/enforcement/etf-approval/other），
    // 不能把 handoff 的 type 五值误当 eventKind 候选集。
    const handoffIntro = text.split('\n').find(line => line.startsWith('⑨ handoff'))!
    expect(handoffIntro).toContain('score.eventKind 属于下面 5 类交接候选')
    for (const kind of NEWS_HANDOFF_CANDIDATE_EVENT_KINDS) expect(handoffIntro).toContain(kind)
    for (const typeValue of ['personnel', 'corporate-action', 'geopolitical']) {
      expect(handoffIntro).not.toContain(typeValue)
    }
    expect(NEWS_HANDOFF_CANDIDATE_EVENT_KINDS).toEqual(['corporate', 'policy', 'enforcement', 'etf-approval', 'other'])
    expect(NEWS_SENTIMENT_EVENT_KINDS.every(kind =>
      isNewsHandoffCandidate(kind) === (NEWS_HANDOFF_CANDIDATE_EVENT_KINDS as readonly string[]).includes(kind))).toBe(true)
  })

  it('正常对象：五项全解出、标的落池内、依据收下', () => {
    const parsed = parseNewsHandoffObject({
      type: 'personnel', subject: '英伟达 / 黄仁勋', fact: '英伟达宣布黄仁勋辞去 CEO，即刻生效。',
      confirmation: 'official', confirmationBasis: '英伟达官网公告',
      instruments: ['NVDA', 'qqq'], gaps: ['无']
    }, POOL)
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
    const parsed = parseNewsHandoffObject({
      type: 'personnel', confirmation: 'official',
      instruments: ['NVDA', 'AMD'], gaps: ['原文没写生效时间', '单一来源']
    }, POOL)
    expect(parsed!.affectedSymbols).toEqual(['NVDA'])
    expect(parsed!.outOfPoolSymbols).toEqual(['AMD'])
    expect(parsed!.gaps).toEqual(['原文没写生效时间', '单一来源', '池外标的：AMD'])
    // 不是代码形态的词（含空格/整词）不收进池外标的
    expect(parseNewsHandoffObject({
      type: 'other', confirmation: 'rumor', instruments: ['NVDA', 'not a symbol']
    }, POOL)!.outOfPoolSymbols).toEqual([])
  })

  it('形状不合格（type/confirmation 缺或越界、非对象、可选数组形状坏）→ undefined：不算 not-handoff、不猜', () => {
    expect(parseNewsHandoffObject({ subject: '某公司', confirmation: 'official' }, POOL)).toBeUndefined()
    expect(parseNewsHandoffObject({ type: 'personnel', fact: '某件事' }, POOL)).toBeUndefined()
    expect(parseNewsHandoffObject({ type: 'deal', confirmation: 'official' }, POOL)).toBeUndefined()
    expect(parseNewsHandoffObject({ type: 'personnel', confirmation: 'confirmed' }, POOL)).toBeUndefined()
    expect(parseNewsHandoffObject('完全不是对象', POOL)).toBeUndefined()
    expect(parseNewsHandoffObject({ type: 'personnel', confirmation: 'official', instruments: 'NVDA' }, POOL)).toBeUndefined()
    expect(parseNewsHandoffObject({ type: 'personnel', confirmation: 'official', instruments: [1] }, POOL)).toBeUndefined()
    expect(parseNewsHandoffObject({ type: 'personnel', confirmation: 'official', gaps: 'x' }, POOL)).toBeUndefined()
  })

  it('type/confirmation 缺依据、标的空串、gaps 写无：都只缺那项，不判整条失败', () => {
    const parsed = parseNewsHandoffObject({ type: 'other', confirmation: 'rumor', instruments: [], gaps: ['无'] }, POOL)
    expect(parsed).toEqual({
      type: 'other', confirmation: 'rumor',
      affectedSymbols: [], outOfPoolSymbols: [], gaps: []
    })
  })

  it('relatedReleaseKey：只认候选集合内的 releaseKey；候选外/留空/无 → 丢弃留空', () => {
    const base = { type: 'corporate-action', confirmation: 'official', instruments: ['NVDA'] }
    const allowed = ['us-cpi|2026-12', 'us-fomc-decision|2026-12-17']
    expect(parseNewsHandoffObject({ ...base, relatedReleaseKey: 'us-cpi|2026-12' }, POOL, allowed)?.relatedReleaseKey)
      .toBe('us-cpi|2026-12')
    expect(parseNewsHandoffObject({ ...base, relatedReleaseKey: 'made-up|2026-12' }, POOL, allowed)?.relatedReleaseKey)
      .toBeUndefined()
    expect(parseNewsHandoffObject({ ...base, relatedReleaseKey: 'us-cpi|2026-12' }, POOL, [])?.relatedReleaseKey)
      .toBeUndefined()
    expect(parseNewsHandoffObject({ ...base, relatedReleaseKey: '' }, POOL, allowed)?.relatedReleaseKey).toBeUndefined()
    expect(parseNewsHandoffObject({ ...base, relatedReleaseKey: '无' }, POOL, allowed)?.relatedReleaseKey).toBeUndefined()
    expect(parseNewsHandoffObject(base, POOL, allowed)?.relatedReleaseKey).toBeUndefined()
  })
})
