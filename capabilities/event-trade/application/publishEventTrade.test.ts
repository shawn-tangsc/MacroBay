import { afterEach, describe, expect, it } from 'vitest'

import type { InstrumentPriceAtInput, InstrumentPriceAtReading } from '@capabilities/shared-contracts'

import { configureInstrumentPriceReads } from './instrumentPriceReader'
import { configureEventTradeStore } from './readModels'
import { createEventTradeSqliteStore } from '../store/eventTradeStore'
import { publishEventTradeRevisions, type PublishEventTradeInput } from './publishEventTrade'

const PUBLISHED_AT = '2026-12-24T15:15:00.000Z'
const call = {
  instrument: 'NVDA' as const,
  action: 'buy' as const,
  allocation: 'less' as const,
  horizon: '60m' as const,
  stop: [{ kind: 'price' as const, instrument: 'NVDA' as const, comparator: 'below' as const, levelRef: 'start-price' as const }],
  directionProbability: 61,
  directionProbabilityBasis: '依据',
  confidence: 'medium' as const,
  confidenceBasis: '依据',
  basis: '依据',
  evidenceRefIds: ['e1']
}

function input(overrides: Partial<PublishEventTradeInput> = {}): PublishEventTradeInput {
  return {
    eventKey: 'monkey:story:nvda-ceo',
    eventName: '英伟达 · CEO 黄仁勋复职',
    eventSourceType: 'sudden',
    publishedAt: PUBLISHED_AT,
    dataCutoff: '2026-12-24T15:14:00.000Z',
    runId: 'run-1',
    snapshot: { id: 'snap-1', sha256: 'a'.repeat(64) },
    why: '事件依据',
    calls: [call],
    ...overrides
  }
}

function setup(reading: (input: InstrumentPriceAtInput) => Promise<InstrumentPriceAtReading>) {
  const store = createEventTradeSqliteStore(':memory:')
  configureEventTradeStore(store)
  configureInstrumentPriceReads({
    marketWatch: {
      readUsEquityPriceAt: reading,
      readCryptoSpotPriceAt: async (at) => reading(at)
    }
  })
  return store
}

afterEach(() => {
  configureInstrumentPriceReads(undefined)
  configureEventTradeStore(undefined)
})

describe('事件交易发布路径（冻结 revision）', () => {
  const ok = async (at: InstrumentPriceAtInput): Promise<InstrumentPriceAtReading> => ({
    ok: true,
    price: 128.4,
    observedAt: at.at,
    resolution: '5m',
    session: 'regular',
    sourceId: at.priceBasis.sourceId,
    symbol: at.priceBasis.symbol,
    priceBasis: at.priceBasis
  })

  it('把 calls 冻结成 revision：recordId / priceBasis / entry / expiryDueAt=entry.at+60m；初始同一 eventKey 幂等', async () => {
    const store = setup(ok)
    const first = await publishEventTradeRevisions(input())
    expect(first.state).toBe('completed')
    if (first.state !== 'completed') return
    expect(first.outcomes).toEqual([{ instrument: 'NVDA', state: 'published', recordId: 'zodiac-dragon:monkey:story:nvda-ceo:NVDA', version: 1 }])
    const revisions = store.readRevisions()!
    expect(revisions).toHaveLength(1)
    expect(revisions[0]).toMatchObject({
      recordId: 'zodiac-dragon:monkey:story:nvda-ceo:NVDA',
      eventSourceType: 'sudden',
      instrumentKind: 'us-equity',
      entry: { price: 128.4, at: PUBLISHED_AT, observedAt: PUBLISHED_AT, resolution: '5m' },
      expiryDueAt: '2026-12-24T16:15:00.000Z',
      publishedAt: PUBLISHED_AT,
      directionProbability: 61,
      confidence: 'medium'
    })
    // 初始结论重复发布 → existing，不产生第二行
    const again = await publishEventTradeRevisions(input())
    expect(again.state === 'completed' && again.outcomes[0]).toMatchObject({ state: 'existing', version: 1 })
    expect(store.readRevisions()).toHaveLength(1)
    // 窗口内手动重跑 → 另起 version 2，开仓 / 到期不变
    const manual = await publishEventTradeRevisions(input({ mode: 'manual', publishedAt: '2026-12-24T15:25:00.000Z' }))
    expect(manual.state === 'completed' && manual.outcomes[0]).toMatchObject({ state: 'published', version: 2 })
    const after = store.readRevisions()!
    expect(after.map((revision) => revision.version)).toEqual([1, 2])
    expect(after[1]!.expiryDueAt).toBe('2026-12-24T16:25:00.000Z')
  })

  it('美股拿不到同源价 / 时段门挡住 → 这只不判断并写原因，不落 revision；其他标的照出', async () => {
    const store = setup(async (at) => ({
      ok: false,
      reason: at.priceBasis.symbol === 'NVDA' ? 'session-closed' : 'bar-too-old'
    }))
    const result = await publishEventTradeRevisions(input({
      calls: [call, { ...call, instrument: 'btc', directionProbability: 55 }]
    }))
    expect(result.state).toBe('completed')
    if (result.state !== 'completed') return
    expect(result.outcomes).toEqual([
      { instrument: 'NVDA', state: 'not-judged', reason: 'session-closed' },
      { instrument: 'btc', state: 'not-judged', reason: 'bar-too-old' }
    ])
    expect(store.readRevisions()).toEqual([])
  })

  it('形状不合的 call 被拒（概率越界 / 无止损），读口未接线回 not-judged not-wired', async () => {
    const store = setup(ok)
    configureInstrumentPriceReads(undefined)
    const rejected = await publishEventTradeRevisions(input({
      calls: [
        { ...call, directionProbability: 120 },
        { ...call, instrument: 'btc', stop: [] }
      ]
    }))
    expect(rejected.state).toBe('completed')
    if (rejected.state === 'completed') {
      expect(rejected.outcomes).toEqual([
        { instrument: 'NVDA', state: 'rejected', reason: 'invalid-probability' },
        { instrument: 'btc', state: 'rejected', reason: 'invalid-stop' }
      ])
    }
    expect(store.readRevisions()).toEqual([])
    configureInstrumentPriceReads({
      marketWatch: { readUsEquityPriceAt: ok }
    })
    const notWired = await publishEventTradeRevisions(input({ calls: [{ ...call, instrument: 'btc' }] }))
    expect(notWired.state === 'completed' && notWired.outcomes[0]).toEqual({ instrument: 'btc', state: 'not-judged', reason: 'not-wired' })
  })
})
