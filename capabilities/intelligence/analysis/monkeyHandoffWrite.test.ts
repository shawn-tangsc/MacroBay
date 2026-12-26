import { describe, expect, it } from 'vitest'

import type { EventHandoffRecord, MonkeyHandoffRecord } from '../contracts/monkeyHandoff'
import { createMonkeyHandoffStore } from '../store/monkeyHandoffStore'
import type { NewsHandoffAnswer } from './newsHandoffQuestion'
import {
  buildNewsHandoffWrite,
  buildNewsHandoffWriteForStore,
  buildNewsLeadWrite,
  isNewsLeadCandidate,
  MONKEY_HANDOFF_STALE_AFTER_MS,
  monkeyHandoffMagnitudeTier,
  type NewsHandoffBuildInput
} from './monkeyHandoffWrite'

const NOW = '2026-12-24T01:05:00.000Z'
const OLD = new Date(Date.parse(NOW) - MONKEY_HANDOFF_STALE_AFTER_MS - 60_000).toISOString()

function answer(overrides: Partial<NewsHandoffAnswer> = {}): NewsHandoffAnswer {
  return {
    type: 'corporate-action',
    subject: 'NVIDIA',
    fact: 'NVIDIA 宣布新的资本安排。',
    confirmation: 'official',
    confirmationBasis: '公司官网公告',
    affectedSymbols: ['NVDA'],
    outOfPoolSymbols: [],
    gaps: [],
    ...overrides
  }
}

function rumor(overrides: Partial<NewsHandoffAnswer> = {}): NewsHandoffAnswer {
  return answer({ confirmation: 'rumor', confirmationBasis: '单一来源', ...overrides })
}

function input(overrides: Partial<NewsHandoffBuildInput> = {}): NewsHandoffBuildInput {
  return {
    itemId: 'item-1',
    eventKind: 'corporate',
    answer: answer(),
    title: 'NVIDIA announcement',
    score: 24,
    sensitivity: 'medium',
    interpretationSummary: 'NVIDIA 宣布新的资本安排。',
    publishedAt: '2026-12-24T01:00:00.000Z',
    dataCutoff: NOW,
    now: NOW,
    storyKey: 'story:2026-12-24:item-1',
    sourceId: 'binance-square-news',
    sourceName: 'Binance Square',
    sourceUrl: 'https://example.com/a',
    ...overrides
  }
}

describe('monkeyHandoffMagnitudeTier（产品口径 high=score≥24 / medium 8–23 / low<8）', () => {
  it('边界档位', () => {
    expect(monkeyHandoffMagnitudeTier(39)).toBe('high')
    expect(monkeyHandoffMagnitudeTier(24)).toBe('high')
    expect(monkeyHandoffMagnitudeTier(23)).toBe('medium')
    expect(monkeyHandoffMagnitudeTier(8)).toBe('medium')
    expect(monkeyHandoffMagnitudeTier(7)).toBe('low')
    expect(monkeyHandoffMagnitudeTier(undefined)).toBe('low')
  })
})

describe('relatedReleaseKey（跨源同题，2026-12-24 晚定）', () => {
  it('写入 event：带则写、不带/空留空；answer 里带的也写入', () => {
    expect(buildNewsHandoffWrite(input({ relatedReleaseKey: 'us-cpi|2026-12' }))?.relatedReleaseKey)
      .toBe('us-cpi|2026-12')
    expect(buildNewsHandoffWrite(input())?.relatedReleaseKey).toBeUndefined()
    expect(buildNewsHandoffWrite(input({ relatedReleaseKey: '   ' }))?.relatedReleaseKey).toBeUndefined()
    expect(buildNewsHandoffWrite(input({ answer: answer({ relatedReleaseKey: 'us-cpi|2026-12' }) }))?.relatedReleaseKey)
      .toBe('us-cpi|2026-12')
  })

  it('落库 round-trip：store 读回 relatedReleaseKey；lead 带它会被拒绝', () => {
    const store = createMonkeyHandoffStore(':memory:', { now: () => NOW })
    const write = buildNewsHandoffWrite(input({ relatedReleaseKey: 'us-cpi|2026-12' }))!
    store.upsert(write)
    const stored = store.getByEventKey(`monkey:${write.handoffId}`)
    expect(stored?.handoffKind).toBe('event')
    if (stored?.handoffKind === 'event') expect(stored.relatedReleaseKey).toBe('us-cpi|2026-12')
    expect(() => store.upsert({
      handoffId: 'hot:x',
      handoffKind: 'lead',
      title: 't',
      sourceKind: 'hot-topic',
      sourceRef: {},
      reason: 'r',
      firstSeenAt: NOW,
      dataCutoff: NOW,
      affectedInstruments: [],
      relatedReleaseKey: 'us-cpi|2026-12'
    } as never)).toThrow(/lead-has-event-field:relatedReleaseKey/)
  })
})

describe('buildNewsHandoffWrite：门槛三态与理由码（A8/A9，2026-12-24）', () => {
  it('没有 event_kind 不进候选、也不写记录（不拿 other 猜）', () => {
    expect(buildNewsHandoffWrite(input({ eventKind: undefined }))).toBeUndefined()
  })

  it('有 event_kind 但不是候选 → not-handoff:not-breaking（不调用模型）', () => {
    const write = buildNewsHandoffWrite(input({ eventKind: 'listing', answer: undefined }))
    expect(write).toMatchObject({
      handoffKind: 'event', handoffDecision: 'not-handoff', reasonCode: 'not-breaking',
      type: 'other', confirmation: 'rumor', confirmedAt: null
    })
  })

  it('rumor 永远不是 handoff → pending，confirmedAt 为 null', () => {
    const write = buildNewsHandoffWrite(input({ answer: answer({ confirmation: 'rumor' }) }))
    expect(write).toMatchObject({ handoffDecision: 'pending', confirmedAt: null })
    expect(write?.reasonCode).toBeUndefined()
  })

  it('量级与敏感度都不到 high → not-handoff:low-impact', () => {
    const write = buildNewsHandoffWrite(input({ score: 23, sensitivity: 'medium', answer: answer({ confirmation: 'multi-source' }) }))
    expect(write).toMatchObject({ handoffDecision: 'not-handoff', reasonCode: 'low-impact', magnitude: 'medium', sensitivity: 'medium' })
  })

  it('official + score≥24（magnitude high）→ handoff；代码补 confirmedAt 与池内标的', () => {
    const write = buildNewsHandoffWrite(input())
    expect(write).toMatchObject({
      handoffId: 'story:2026-12-24:item-1',
      handoffKind: 'event',
      messageId: 'item-1',
      type: 'corporate-action',
      confirmation: 'official',
      confirmedAt: NOW,
      firstSeenAt: '2026-12-24T01:00:00.000Z',
      dataCutoff: NOW,
      magnitude: 'high',
      sensitivity: 'medium',
      handoffDecision: 'handoff',
      affectedInstruments: [{ symbol: 'NVDA', kind: 'equity' }],
      sources: [{
        name: 'Binance Square', url: 'https://example.com/a', sourceId: 'binance-square-news', publishedAt: '2026-12-24T01:00:00.000Z'
      }],
      interpretationSummary: '申猴判读：NVIDIA 宣布新的资本安排。'
    })
    expect(write?.reasonCode).toBeUndefined()
  })

  it('sensitivity=high 单独也够门槛（score 只到 medium）', () => {
    const write = buildNewsHandoffWrite(input({ score: 10, sensitivity: 'high' }))
    expect(write).toMatchObject({ handoffDecision: 'handoff', magnitude: 'medium', sensitivity: 'high' })
  })

  it('fact 与 subject 都没有 → not-handoff:missing-evidence', () => {
    const write = buildNewsHandoffWrite(input({ answer: answer({ fact: undefined, subject: undefined }) }))
    expect(write).toMatchObject({ handoffDecision: 'not-handoff', reasonCode: 'missing-evidence' })
  })

  it('从 confirmedAt 起算超过 24 小时 → not-handoff:stale', () => {
    const existing = {
      handoffKind: 'event', handoffDecision: 'not-handoff', confirmation: 'official', confirmedAt: OLD
    } as unknown as EventHandoffRecord
    const write = buildNewsHandoffWrite(input({ existing }))
    expect(write).toMatchObject({ handoffDecision: 'not-handoff', reasonCode: 'stale' })
  })

  it('已 handoff 的记录后续更新（即使这次答 rumor）不降级、仍交', () => {
    const existing = {
      handoffKind: 'event', handoffDecision: 'handoff', confirmation: 'official', confirmedAt: NOW
    } as unknown as EventHandoffRecord
    const write = buildNewsHandoffWrite(input({ existing, answer: answer({ confirmation: 'rumor' }) }))
    expect(write).toMatchObject({ handoffDecision: 'handoff', confirmation: 'official', confirmedAt: NOW })
    expect(write?.reasonCode).toBeUndefined()
  })

  it('池外标的绝不进 affectedInstruments；没有 storyKey 退 item:<itemId>', () => {
    const write = buildNewsHandoffWrite(input({
      storyKey: undefined,
      answer: answer({ affectedSymbols: ['NVDA', 'DOGE'] })
    }))
    expect(write?.affectedInstruments).toEqual([{ symbol: 'NVDA', kind: 'equity' }])
    expect(write?.handoffId).toBe('item:item-1')
  })
})

describe('写回 store：同一 eventKey 幂等升级、不新建（A9）', () => {
  it('首次 handoff → revision 1；同 storyKey 更新 → revision 2、handoffId 不变、confirmedAt 保持', () => {
    const store = createMonkeyHandoffStore(':memory:', { now: () => NOW })
    const first = buildNewsHandoffWrite(input())
    expect(first).toBeDefined()
    const stored = store.upsert(first!)
    expect(stored).toMatchObject({
      eventKey: 'monkey:story:2026-12-24:item-1',
      handoffId: 'story:2026-12-24:item-1',
      revision: 1,
      handoffDecision: 'handoff',
      deliveries: { reader: 'delivered', yishe: 'delivered', chenlong: 'handoff' }
    })
    const existing = store.getByEventKey('monkey:story:2026-12-24:item-1')
    const later = '2026-12-24T01:20:00.000Z'
    const second = buildNewsHandoffWrite(input({
      now: later,
      dataCutoff: later,
      answer: answer({ confirmation: 'multi-source', affectedSymbols: ['NVDA', 'QQQ'] }),
      existing
    }))
    const updated = store.upsert(second!)
    expect(updated).toMatchObject({
      eventKey: 'monkey:story:2026-12-24:item-1',
      handoffId: 'story:2026-12-24:item-1',
      revision: 2,
      confirmation: 'multi-source',
      confirmedAt: NOW
    })
    if (updated.handoffKind !== 'event') return
    expect(updated.affectedInstruments.map(i => i.symbol)).toEqual(['NVDA', 'QQQ'])
    expect(store.queryEvents().items).toHaveLength(1)
  })

  it('not-handoff / pending 不进 queryEvents 读口（只有 handoff 可见）', () => {
    const store = createMonkeyHandoffStore(':memory:', { now: () => NOW })
    store.upsert(buildNewsHandoffWrite(input({ eventKind: 'listing', answer: undefined }))!)
    store.upsert(buildNewsHandoffWrite(input({
      storyKey: 'story:pending', answer: answer({ confirmation: 'rumor' })
    }))!)
    expect(store.queryEvents().items).toEqual([])
  })
})

describe('news lead（#13/#30，2026-12-27）：复用同一轮 handoff 答案与 market 句，+0 模型调用', () => {
  const MARKET = '影响 BTC 现货与托管信心，经交易所净流出传导，一天内可见。'

  it('合格 rumor → lead 字段完整、reason=market 句、不带 event 专属字段', () => {
    const build = input({ answer: rumor(), leadReason: MARKET })
    expect(isNewsLeadCandidate(build)).toBe(true)
    const lead = buildNewsLeadWrite(build)
    expect(lead).toMatchObject({
      handoffId: 'story:2026-12-24:item-1',
      handoffKind: 'lead',
      sourceKind: 'news',
      messageId: 'item-1',
      title: 'NVIDIA announcement',
      subject: 'NVIDIA',
      fact: 'NVIDIA 宣布新的资本安排。',
      reason: MARKET,
      firstSeenAt: '2026-12-24T01:00:00.000Z',
      dataCutoff: NOW,
      affectedInstruments: [{ symbol: 'NVDA', kind: 'equity' }],
      gaps: []
    })
    expect(lead?.sourceRef).toEqual({
      kind: 'news',
      itemId: 'item-1',
      sourceId: 'binance-square-news',
      sourceName: 'Binance Square',
      url: 'https://example.com/a',
      publishedAt: '2026-12-24T01:00:00.000Z'
    })
    for (const forbidden of ['confirmation', 'handoffDecision', 'type', 'magnitude', 'sensitivity', 'relatedReleaseKey']) {
      expect(lead, forbidden).not.toHaveProperty(forbidden)
    }
  })

  it('门槛与 event 共用同一 high 门槛：sensitivity=high 单独够；score 23 + medium 不够', () => {
    expect(isNewsLeadCandidate(input({ answer: rumor(), score: 10, sensitivity: 'high' }))).toBe(true)
    expect(isNewsLeadCandidate(input({ answer: rumor(), score: 24, sensitivity: 'low' }))).toBe(true)
    expect(isNewsLeadCandidate(input({ answer: rumor(), score: 23, sensitivity: 'medium' }))).toBe(false)
    expect(buildNewsLeadWrite(input({ answer: rumor(), score: 23, sensitivity: 'medium' }))).toBeUndefined()
  })

  it('不产 lead：官方/多源、无答案、证据皆空、非候选/无类、过 24h', () => {
    const cases: Array<{ name: string; value: NewsHandoffBuildInput }> = [
      { name: 'official', value: input({ answer: answer({ confirmation: 'official' }) }) },
      { name: 'multi-source', value: input({ answer: answer({ confirmation: 'multi-source' }) }) },
      { name: 'no-answer', value: input({ answer: undefined }) },
      { name: 'no-evidence', value: input({ answer: rumor({ fact: undefined, subject: undefined }) }) },
      { name: 'non-candidate', value: input({ answer: rumor(), eventKind: 'listing' }) },
      { name: 'no-event-kind', value: input({ answer: rumor(), eventKind: undefined }) },
      { name: 'stale', value: input({ answer: rumor(), publishedAt: OLD }) }
    ]
    for (const { name, value } of cases) {
      expect(isNewsLeadCandidate(value), name).toBe(false)
      expect(buildNewsLeadWrite(value), name).toBeUndefined()
    }
  })

  it('reason 回落：leadReason 空白/未传 → fact；fact 缺 → subject；leadReason 取 trim', () => {
    expect(buildNewsLeadWrite(input({ answer: rumor(), leadReason: '   ' }))?.reason).toBe('NVIDIA 宣布新的资本安排。')
    expect(buildNewsLeadWrite(input({ answer: rumor({ fact: undefined }) }))?.reason).toBe('NVIDIA')
    expect(buildNewsLeadWrite(input({ answer: rumor(), leadReason: `  ${MARKET}  ` }))?.reason).toBe(MARKET)
  })

  it('选择器：同键生命周期（已 handoff 不降级 / pending+not-handoff event→lead / lead 刷新与保留 / lead 确认走 event）', () => {
    const handoffEvent = {
      handoffKind: 'event', handoffDecision: 'handoff', confirmation: 'official', confirmedAt: NOW
    } as unknown as EventHandoffRecord
    // 已 handoff 遇本轮非候选仍 handoff（decide 顺序修正）
    expect(buildNewsHandoffWrite(input({ existing: handoffEvent, eventKind: 'listing', answer: undefined })))
      .toMatchObject({ handoffKind: 'event', handoffDecision: 'handoff' })
    expect(buildNewsHandoffWriteForStore(input({ existing: handoffEvent, eventKind: 'listing', answer: undefined })))
      .toMatchObject({ handoffKind: 'event', handoffDecision: 'handoff' })

    const pendingEvent = {
      handoffKind: 'event', handoffDecision: 'pending', confirmation: 'rumor', confirmedAt: null
    } as unknown as EventHandoffRecord
    const notHandoffEvent = {
      handoffKind: 'event', handoffDecision: 'not-handoff', confirmation: 'rumor', confirmedAt: null
    } as unknown as EventHandoffRecord
    const existingLead = {
      handoffKind: 'lead', sourceKind: 'news', sourceRef: { kind: 'news', itemId: 'item-1' }, reason: '旧线索'
    } as unknown as MonkeyHandoffRecord

    expect(buildNewsHandoffWriteForStore(input({ existing: pendingEvent, answer: rumor() })))
      .toMatchObject({ handoffKind: 'lead', sourceKind: 'news' })
    expect(buildNewsHandoffWriteForStore(input({ existing: notHandoffEvent, answer: rumor() })))
      .toMatchObject({ handoffKind: 'lead', sourceKind: 'news' })
    expect(buildNewsHandoffWriteForStore(input({ existing: pendingEvent, answer: rumor(), score: 23, sensitivity: 'medium' })))
      .toMatchObject({ handoffKind: 'event', handoffDecision: 'pending' })

    // 已有 lead：合格 rumor 刷新为 lead；不合格 rumor 不写（保留原 lead）；确认走 event 升级/退出
    expect(buildNewsHandoffWriteForStore(input({ existing: existingLead, answer: rumor(), leadReason: MARKET })))
      .toMatchObject({ handoffKind: 'lead', reason: MARKET })
    expect(buildNewsHandoffWriteForStore(input({ existing: existingLead, answer: rumor(), score: 23, sensitivity: 'medium' })))
      .toBeUndefined()
    expect(buildNewsHandoffWriteForStore(input({ existing: existingLead, answer: answer() })))
      .toMatchObject({ handoffKind: 'event', handoffDecision: 'handoff', confirmation: 'official' })
    expect(buildNewsHandoffWriteForStore(input({ existing: existingLead, answer: answer(), score: 23, sensitivity: 'medium' })))
      .toMatchObject({ handoffKind: 'event', handoffDecision: 'not-handoff', reasonCode: 'low-impact' })
  })

  it('store 往返：lead 进 lead 读口且不进 event 读口；升 event 后 lead 退出、deliveries.chenlong 更新、不降级', () => {
    const store = createMonkeyHandoffStore(':memory:', { now: () => NOW })
    const lead = buildNewsHandoffWriteForStore(input({ answer: rumor(), leadReason: MARKET }))
    expect(lead).toMatchObject({ handoffKind: 'lead' })
    const stored = store.upsert(lead!)
    expect(stored).toMatchObject({
      handoffKind: 'lead', sourceKind: 'news', revision: 1,
      deliveries: { reader: 'delivered', yishe: 'delivered', chenlong: 'lead' }
    })
    expect(store.queryEvents().items).toEqual([])
    expect(store.queryLeadsFiltered({}, (record) => record.sourceKind === 'news').items.map((record) => record.handoffId))
      .toEqual(['story:2026-12-24:item-1'])

    const later = '2026-12-24T01:20:00.000Z'
    const existing = store.getByEventKey('monkey:story:2026-12-24:item-1')
    const upgraded = buildNewsHandoffWriteForStore(input({ now: later, dataCutoff: later, answer: answer(), existing }))
    expect(upgraded).toMatchObject({ handoffKind: 'event', handoffDecision: 'handoff' })
    const storedEvent = store.upsert(upgraded!)
    expect(storedEvent).toMatchObject({
      handoffKind: 'event', handoffDecision: 'handoff', confirmation: 'official',
      firstSeenAt: '2026-12-24T01:00:00.000Z', revision: 2,
      deliveries: { reader: 'delivered', yishe: 'delivered', chenlong: 'handoff' }
    })
    expect(store.queryLeadsFiltered({}, () => true).items).toEqual([])
    expect(store.queryEvents().items.map((record) => record.handoffId)).toEqual(['story:2026-12-24:item-1'])

    // 已 handoff 后再遇 rumor 不降级、仍 handoff。
    const existingEvent = store.getByEventKey('monkey:story:2026-12-24:item-1')
    const again = buildNewsHandoffWriteForStore(input({ now: later, dataCutoff: later, answer: rumor(), existing: existingEvent }))
    expect(store.upsert(again!)).toMatchObject({ handoffKind: 'event', handoffDecision: 'handoff', confirmation: 'official' })
  })
})
