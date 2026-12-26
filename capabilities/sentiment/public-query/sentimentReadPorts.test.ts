import { describe, expect, it, vi } from 'vitest'

import type { FearGreedPipeline } from './fearGreedDailyPoints'
import {
  configureSentimentReadPorts,
  createSentimentReadPort,
  sentimentReadPorts,
  sentimentReadPortsConfigured
} from './sentimentReadPorts'

const asOf = '2026-11-21T12:00:00.000Z'

function pipeline(input: { metrics?: unknown[]; items?: unknown[] } = {}): FearGreedPipeline {
  return {
    listMetricEvents: () => input.metrics ?? [],
    listItems: () => input.items ?? []
  }
}

function fearGreedDays(days: readonly string[]): { metrics: unknown[]; items: unknown[] } {
  return {
    metrics: days.map((day, index) => ({
      metricEventId: `metric-${day}`, itemId: `item-${day}`, sourceId: 'alternative-fear-greed',
      metricKey: 'FEAR_GREED_INDEX', metricName: 'Fear & Greed Index', metricKind: 'fear-greed',
      actual: 20 + index, releaseTime: `${day}T00:00:00.000Z`,
      comparisonBasis: 'level', surpriseDirection: 'unknown', metricVersion: 'v1'
    })),
    items: days.map((day) => ({
      itemId: `item-${day}`, primaryRawRecordId: `raw-${day}`, canonicalDedupeKey: `dedupe-${day}`,
      sourceId: 'alternative-fear-greed', eventType: 'metric', title: 'Fear & Greed', sourceCategory: 'metric',
      sourceTrust: 'aggregator', detectedAt: `${day}T00:00:00.000Z`, timelineStatus: 'evaluated', normalizerVersion: 'v1'
    }))
  }
}

const historyDays = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']

describe('sentiment read port', () => {
  it('injects the pipeline and keeps the unwired card halves explicit', async () => {
    const readPort = createSentimentReadPort({
      pipeline: pipeline(fearGreedDays(historyDays)),
      readSkewReadiness: () => 'live'
    })

    await expect(readPort.queryFearGreedSnapshot({ asOf })).resolves.toMatchObject({
      state: 'available', score: 24, observedAt: '2026-11-20T00:00:00.000Z'
    })
    const card = await readPort.querySentimentOptionsCard({ asOf, timeZone: 'UTC', windowDays: 30 })
    expect(card.fearGreed.state).toBe('available')
    expect(card.optionSkew).toEqual({
      state: 'unavailable', failureCode: 'option-skew-collect-unavailable', cause: 'connection-unavailable'
    })
    expect(card.vix).toEqual({ state: 'unavailable', failureCode: 'vix-query-unavailable' })
    expect(card.dvol).toEqual({ state: 'not-connected' })
    expect(card.price).toEqual({ state: 'unavailable', failureCode: 'btc-price-query-unavailable' })
  })

  it('feeds the four late-bound readers into the card query and clears them on unbind', async () => {
    const readPort = createSentimentReadPort({
      pipeline: pipeline(fearGreedDays(historyDays)),
      readSkewReadiness: () => 'live'
    })

    const readOptionSkew = vi.fn(() => ({
      points: [{
        day: '2026-11-20', observedAt: '2026-11-20T01:00:00.000Z',
        riskReversal: 2.4, putIv25: 55, callIv25: 52.6, tenorDays: 30 as const,
        expiries: ['2026-12-20', '2027-01-01'] as [string, string],
        underlyingPrice: 90_000
      }]
    }))
    const readVixRecent = vi.fn(() => [
      { atMs: Date.parse('2026-11-20T00:00:00.000Z'), value: 20.5 },
      { atMs: Date.parse('2026-11-16T00:00:00.000Z'), value: 22.1 }
    ])
    const readDvol = vi.fn((index: 'BTC' | 'ETH') => index === 'BTC'
      ? { state: 'available' as const, index: 'BTC' as const, value: 50, observedAt: '2026-11-21T06:00:00.000Z', unit: 'index' as const }
      : { state: 'empty' as const })
    const readBtcDayClose = vi.fn(() => undefined)

    readPort.setOptionSkewReader(readOptionSkew)
    readPort.setVixRecentReader(readVixRecent)
    readPort.setDvolReader(readDvol)
    readPort.setBtcDayCloseReader(readBtcDayClose)

    const card = await readPort.querySentimentOptionsCard({ asOf, timeZone: 'UTC', windowDays: 30 })
    expect(card.optionSkew.state).toBe('available')
    expect(card.vix).toMatchObject({ state: 'available', latestDay: '2026-11-20' })
    expect(card.dvol).toMatchObject({ state: 'connected', btc: { state: 'available' }, eth: { state: 'empty' } })
    expect(card.price.state).toBe('empty')
    expect(readOptionSkew).toHaveBeenCalledTimes(1)
    expect(readVixRecent).toHaveBeenCalledTimes(1)
    expect(readDvol).toHaveBeenCalledWith('BTC')
    expect(readDvol).toHaveBeenCalledWith('ETH')
    expect(readBtcDayClose).toHaveBeenCalled()

    readPort.setOptionSkewReader(undefined)
    readPort.setVixRecentReader(undefined)
    readPort.setDvolReader(undefined)
    readPort.setBtcDayCloseReader(undefined)
    const cleared = await readPort.querySentimentOptionsCard({ asOf, timeZone: 'UTC', windowDays: 30 })
    expect(cleared.optionSkew).toEqual({
      state: 'unavailable', failureCode: 'option-skew-collect-unavailable', cause: 'connection-unavailable'
    })
    expect(cleared.vix).toEqual({ state: 'unavailable', failureCode: 'vix-query-unavailable' })
    expect(cleared.dvol).toEqual({ state: 'not-connected' })
    expect(cleared.price).toEqual({ state: 'unavailable', failureCode: 'btc-price-query-unavailable' })
  })

  it('exposes the DVOL series read port with explicit not-connected / wired states', async () => {
    const readPort = createSentimentReadPort({ pipeline: pipeline(fearGreedDays(historyDays)) })
    await expect(readPort.readDvolSeries({ index: 'BTC', days: 7 })).resolves.toEqual({ state: 'not-connected' })

    const readDvolSeries = vi.fn(() => ({
      state: 'available' as const,
      index: 'BTC' as const,
      points: [{ day: '2026-11-20', observedAt: '2026-11-20T01:00:00.000Z', value: 50 }]
    }))
    readPort.setDvolSeriesReader(readDvolSeries)
    await expect(readPort.readDvolSeries({ index: 'BTC', days: 7 })).resolves.toMatchObject({
      state: 'available', index: 'BTC', points: [{ day: '2026-11-20', value: 50 }]
    })
    expect(readDvolSeries).toHaveBeenCalledWith({ index: 'BTC', days: 7 })

    readPort.setDvolSeriesReader(undefined)
    await expect(readPort.readDvolSeries({ index: 'BTC', days: 7 })).resolves.toEqual({ state: 'not-connected' })
  })

  it('leaves skew not-connected while readiness is planned without touching the bound store', async () => {
    const readPort = createSentimentReadPort({
      pipeline: pipeline(fearGreedDays(historyDays)),
      readSkewReadiness: () => 'planned'
    })
    const readOptionSkew = vi.fn(() => ({ points: [] }))
    readPort.setOptionSkewReader(readOptionSkew)

    const card = await readPort.querySentimentOptionsCard({ asOf, timeZone: 'UTC', windowDays: 30 })
    expect(card.optionSkew).toEqual({ state: 'not-connected' })
    expect(readOptionSkew).not.toHaveBeenCalled()
  })

  it('exposes the configured public read-port object and answers unavailable when unconfigured', async () => {
    configureSentimentReadPorts(undefined)
    expect(sentimentReadPortsConfigured()).toBe(false)
    await expect(sentimentReadPorts.queryFearGreedSnapshot({ asOf })).resolves.toEqual({
      state: 'unavailable', failureCode: 'fear-greed-query-unavailable'
    })
    await expect(sentimentReadPorts.readDvolSeries({ index: 'BTC', days: 7 })).resolves.toEqual({ state: 'not-connected' })
    const unavailableCard = await sentimentReadPorts.querySentimentOptionsCard({
      asOf, timeZone: 'UTC', windowDays: 30
    })
    expect(unavailableCard.optionSkew).toEqual({ state: 'unavailable', failureCode: 'option-skew-query-unavailable' })
    expect(unavailableCard.dvol).toEqual({ state: 'not-connected' })

    configureSentimentReadPorts({
      pipeline: pipeline(fearGreedDays(historyDays)),
      readSkewReadiness: () => 'live',
      readVixRecent: () => [{ atMs: Date.parse('2026-11-20T00:00:00.000Z'), value: 20.5 }]
    })
    expect(sentimentReadPortsConfigured()).toBe(true)
    await expect(sentimentReadPorts.queryFearGreedSnapshot({ asOf })).resolves.toMatchObject({
      state: 'available', score: 24
    })
    const wiredCard = await sentimentReadPorts.querySentimentOptionsCard({ asOf, timeZone: 'UTC', windowDays: 30 })
    expect(wiredCard.fearGreed.state).toBe('available')
    expect(wiredCard.vix).toMatchObject({ state: 'available', latestDay: '2026-11-20' })

    configureSentimentReadPorts(undefined)
    expect(sentimentReadPortsConfigured()).toBe(false)
    await expect(sentimentReadPorts.queryFearGreedSnapshot({ asOf })).resolves.toEqual({
      state: 'unavailable', failureCode: 'fear-greed-query-unavailable'
    })
  })
})
