import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  handleQuerySentimentSeries,
  handleQuerySentimentSnapshot,
  querySentimentSeriesTool,
  querySentimentSnapshotTool,
  SENTIMENT_QUERY_SERIES_HANDLER_ID,
  SENTIMENT_QUERY_SNAPSHOT_HANDLER_ID,
  setSentimentQueryToolPort
} from './sentimentQueryTools'

afterEach(() => setSentimentQueryToolPort(undefined))

describe('sentiment query tools', () => {
  it('declares the two sentiment query tools with stable handler keys and schemas', () => {
    expect([querySentimentSnapshotTool, querySentimentSeriesTool].map(tool => tool.title)).toEqual([
      { 'zh-CN': '情绪快照查询', 'en-US': 'Sentiment snapshot' },
      { 'zh-CN': '情绪序列查询', 'en-US': 'Sentiment series' }
    ])
    expect([querySentimentSnapshotTool, querySentimentSeriesTool].map(tool => tool.handlerKey)).toEqual([
      'query-sentiment-snapshot',
      'query-sentiment-series'
    ])
    expect(SENTIMENT_QUERY_SNAPSHOT_HANDLER_ID).toBe('market-intelligence.query-sentiment-snapshot')
    expect(SENTIMENT_QUERY_SERIES_HANDLER_ID).toBe('market-intelligence.query-sentiment-series')
    for (const tool of [querySentimentSnapshotTool, querySentimentSeriesTool]) {
      expect(tool.schemaVersion).toBe(1)
      expect(tool.readOnly).toBe(true)
      expect(tool.requiresTemporalBoundary).toBe(true)
      expect(tool.requiresApproval).toBe('never')
      expect(tool.timeoutMs).toBe(10_000)
      expect(tool.maxOutputBytes).toBe(64 * 1024)
      expect(tool.inputSchema).toMatchObject({ required: ['asOf'], additionalProperties: false })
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
