import { describe, expect, it } from 'vitest'

import type { EventHandoffRecord } from '../contracts/monkeyHandoff'
import { createMonkeyHandoffStore } from '../store/monkeyHandoffStore'
import type { NewsHandoffAnswer } from './newsHandoffQuestion'
import {
  buildNewsHandoffWrite,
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
