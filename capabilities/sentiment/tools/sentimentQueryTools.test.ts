import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  handleQuerySentimentSeries,
  handleQuerySentimentSnapshot,
  SENTIMENT_QUERY_SERIES_HANDLER_ID,
  SENTIMENT_QUERY_SNAPSHOT_HANDLER_ID,
  sentimentQueryAgentCapabilities,
  setSentimentQueryToolPort
} from './sentimentQueryTools'

afterEach(() => setSentimentQueryToolPort(undefined))

describe('sentiment query tools', () => {
  it('declares the two sentiment query tools with stable handler ids and schemas', () => {
    expect(sentimentQueryAgentCapabilities.map(tool => tool.id)).toEqual([
      'query_sentiment_snapshot',
      'query_sentiment_series'
    ])
    expect(sentimentQueryAgentCapabilities.map(tool => tool.handlerId)).toEqual([
      SENTIMENT_QUERY_SNAPSHOT_HANDLER_ID,
      SENTIMENT_QUERY_SERIES_HANDLER_ID
    ])
    for (const tool of sentimentQueryAgentCapabilities) {
      expect(tool.domain).toBe('query')
      expect(tool.kind).toBe('read')
      expect(tool.inputSchema).toMatchObject({ required: ['asOf'] })
      expect(tool.outputSchema).toMatchObject({ required: expect.arrayContaining(['schemaVersion', 'data']) })
    }
  })

  it('returns a named unavailable result rather than an empty envelope when no reader is bound', async () => {
    await expect(handleQuerySentimentSnapshot({ asOf: '2026-12-10T00:00:00.000Z' })).resolves.toEqual({
      state: 'unavailable',
      errorCode: 'sentiment-query-unavailable'
    })
    await expect(handleQuerySentimentSeries({ asOf: '2026-12-10T00:00:00.000Z' })).resolves.toEqual({
      state: 'unavailable',
      errorCode: 'sentiment-query-unavailable'
    })
  })

  it('forwards the input to the injected snapshot and series readers', async () => {
    const snapshot = vi.fn(async () => ({ ok: true, kind: 'snapshot' }))
    const series = vi.fn(async () => ({ ok: true, kind: 'series' }))
    setSentimentQueryToolPort({ querySentimentSnapshot: snapshot, querySentimentSeries: series })
    await expect(handleQuerySentimentSnapshot({ asOf: 'a', maxItems: 3 })).resolves.toEqual({ ok: true, kind: 'snapshot' })
    await expect(handleQuerySentimentSeries({ asOf: 'b', from: 'x' })).resolves.toEqual({ ok: true, kind: 'series' })
    expect(snapshot).toHaveBeenCalledWith({ asOf: 'a', maxItems: 3 })
    expect(series).toHaveBeenCalledWith({ asOf: 'b', from: 'x' })
  })
})
