import { afterEach, describe, expect, it } from 'vitest'

import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import type { InstrumentPriceAtInput, InstrumentPriceAtReading } from '@capabilities/shared-contracts'

import { configureInstrumentPriceReads } from '../application/instrumentPriceReader'
import { configureEventTradeStore } from '../application/readModels'
import { createEventTradeSqliteStore } from '../store/eventTradeStore'
import { publishEventTradeRevisions, type PublishEventTradeInput } from '../application/publishEventTrade'
import { eventTradeNotificationEvents, EVENT_TRADE_NOTIFICATION_EVENT_IDS } from './events'
import {
  configureEventTradeNotifications,
  notifyEventTradeExpiryReview,
  notifyEventTradeStopTriggered,
  notifyEventTradeWaitTriggered
} from './eventTradeNotifier'

const PUBLISHED_AT = '2026-12-24T15:15:00.000Z'
const accepted = (request: NotificationSubmitRequest): NotificationSubmitOutcome => ({
  kind: 'accepted',
  recordId: request.eventTypeId,
  levels: ['toast', 'channel'],
  suppressedLevels: []
})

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
    eventKey: 'monkey:story:na',
    eventName: '英伟达 · 高管变动',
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

function setup(submit?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>) {
  const store = createEventTradeSqliteStore(':memory:')
  configureEventTradeStore(store)
  configureInstrumentPriceReads({
    marketWatch: {
      readUsEquityPriceAt: ok,
      readCryptoSpotPriceAt: async (at) => ({
        ok: true,
        price: 90000,
        observedAt: at.at,
        resolution: '5m',
        session: 'continuous',
        sourceId: at.priceBasis.sourceId,
        symbol: at.priceBasis.symbol,
        priceBasis: at.priceBasis
      })
    }
  })
  const requests: NotificationSubmitRequest[] = []
  configureEventTradeNotifications({
    submit: async (request) => {
      requests.push(request)
      return submit === undefined ? accepted(request) : submit(request)
    }
  })
  return { store, requests }
}

afterEach(() => {
  configureEventTradeNotifications(undefined)
  configureEventTradeStore(undefined)
  configureInstrumentPriceReads(undefined)
})

describe('事件交易通知（五类声明与生产端）', () => {
  it('五类声明齐、去重键与契约一致、申请含 toast 与 channel', () => {
    expect(eventTradeNotificationEvents.map((event) => event.id)).toEqual([
      'market-intelligence.event-trade.scheduled-conclusion',
      'market-intelligence.event-trade.sudden-conclusion',
      'market-intelligence.event-trade.stop-triggered',
      'market-intelligence.event-trade.wait-triggered',
      'market-intelligence.event-trade.expiry-review'
    ])
    const byId = new Map(eventTradeNotificationEvents.map((event) => [event.id, event]))
    expect(byId.get(EVENT_TRADE_NOTIFICATION_EVENT_IDS.scheduledConclusion)).toMatchObject({
      category: 'completed',
      dedupeKeyTemplate: 'event-trade-conclusion:{recordId}:{version}',
      dedupeUnit: 'occurrence',
      requestedDisruptionLevels: ['toast', 'channel']
    })
    expect(byId.get(EVENT_TRADE_NOTIFICATION_EVENT_IDS.suddenConclusion)?.dedupeKeyTemplate)
      .toBe('event-trade-sudden-conclusion:{recordId}:{version}')
    expect(byId.get(EVENT_TRADE_NOTIFICATION_EVENT_IDS.stopTriggered)).toMatchObject({
      category: 'reminder', dedupeKeyTemplate: 'event-trade-stop:{recordId}:{version}'
    })
    expect(byId.get(EVENT_TRADE_NOTIFICATION_EVENT_IDS.waitTriggered)?.dedupeKeyTemplate)
      .toBe('event-trade-wait:{eventKey}:{waitWorkVersion}:{instrument}')
    expect(byId.get(EVENT_TRADE_NOTIFICATION_EVENT_IDS.expiryReview)?.dedupeKeyTemplate)
      .toBe('event-trade-review:{recordId}:{version}')
  })

  it('结论落成新 revision 即发：日程走 scheduled、突发走 sudden；重复初始发布不重发；执行不了 / 无 calls 不推', async () => {
    const { store, requests } = setup()
    const scheduled = await publishEventTradeRevisions(input({ eventKey: 'bull:US.CORE_PCE.2026-11', eventSourceType: 'scheduled', calls: [{ ...call, instrument: 'btc' }] }))
    expect(scheduled.state === 'completed' && scheduled.outcomes[0]?.state).toBe('published')
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      eventTypeId: 'market-intelligence.event-trade.scheduled-conclusion',
      producerId: 'event-trade',
      occurredAt: PUBLISHED_AT,
      dedupeVars: { builder: 'template', vars: { recordId: 'zodiac-dragon:bull:US.CORE_PCE.2026-11:btc', version: '1' } },
      titleParams: { eventName: '英伟达 · 高管变动', instrument: 'btc' }
    })
    // 同一初始结论重复扫：existing，不再发
    await publishEventTradeRevisions(input({ eventKey: 'bull:US.CORE_PCE.2026-11', eventSourceType: 'scheduled', calls: [{ ...call, instrument: 'btc' }] }))
    expect(requests).toHaveLength(1)
    // 突发结论
    await publishEventTradeRevisions(input({ calls: [{ ...call, instrument: 'NVDA' }] }))
    expect(requests).toHaveLength(2)
    expect(requests[1]).toMatchObject({
      eventTypeId: 'market-intelligence.event-trade.sudden-conclusion',
      dedupeVars: { builder: 'template', vars: { recordId: 'zodiac-dragon:monkey:story:na:NVDA', version: '1' } }
    })
    // 执行不了（不推）与 pass / 空 calls（发布路径无 revision → 不推）
    configureInstrumentPriceReads({
      marketWatch: {
        readUsEquityPriceAt: async (at) => ({ ok: false, reason: 'session-closed', priceBasis: at.priceBasis } as never)
      }
    })
    await publishEventTradeRevisions(input({
      eventKey: 'monkey:story:blocked', calls: [{ ...call, instrument: 'NVDA' }]
    }))
    expect(requests).toHaveLength(2)
    expect(store.readExecutionBlocks()).toHaveLength(1)
    expect(store.readRevisions()).toHaveLength(2)
  })

  it('提交失败 / 抛异常不挡确定性结果（revision 仍落库、发布仍 completed）', async () => {
    const { store } = setup(async () => { throw new Error('channel down') })
    const result = await publishEventTradeRevisions(input())
    expect(result.state === 'completed' && result.outcomes[0]?.state).toBe('published')
    expect(store.readRevisions()).toHaveLength(1)
    // 平台拒收也不挡
    const second = setup(async (request) => ({ kind: 'rejected', reason: 'copy-missing', eventTypeId: request.eventTypeId } as never))
    const again = await publishEventTradeRevisions(input({ eventKey: 'monkey:story:na-2' }))
    expect(again.state === 'completed' && again.outcomes[0]?.state).toBe('published')
    expect(second.store.readRevisions()).toHaveLength(1)
  })

  it('止损 / 等确认 / 到期复盘三类各自发出并带去重变量', async () => {
    const { requests } = setup()
    await notifyEventTradeStopTriggered({
      recordId: 'zodiac-dragon:bull:US.CORE_PCE.2026-11:btc', version: 2, eventName: '核心 PCE', instrument: 'btc',
      conditionIndex: 0, triggeredAt: PUBLISHED_AT
    })
    await notifyEventTradeWaitTriggered({
      eventKey: 'bull:US.CORE_PCE.2026-11', waitWorkVersion: 1, instrument: 'btc', eventName: '核心 PCE', triggeredAt: PUBLISHED_AT
    })
    await notifyEventTradeExpiryReview({
      recordId: 'zodiac-dragon:bull:US.CORE_PCE.2026-11:btc', version: 2, eventName: '核心 PCE', instrument: 'btc',
      outcome: 'hit', reviewedAt: PUBLISHED_AT
    })
    expect(requests.map((request) => request.eventTypeId)).toEqual([
      'market-intelligence.event-trade.stop-triggered',
      'market-intelligence.event-trade.wait-triggered',
      'market-intelligence.event-trade.expiry-review'
    ])
    expect(requests[0]).toMatchObject({ dedupeVars: { builder: 'template', vars: { recordId: 'zodiac-dragon:bull:US.CORE_PCE.2026-11:btc', version: '2' } } })
    expect(requests[1]).toMatchObject({ dedupeVars: { builder: 'template', vars: { eventKey: 'bull:US.CORE_PCE.2026-11', waitWorkVersion: '1', instrument: 'btc' } } })
    expect(requests[2]).toMatchObject({ dedupeVars: { builder: 'template', vars: { recordId: 'zodiac-dragon:bull:US.CORE_PCE.2026-11:btc', version: '2' } } })
  })
})
