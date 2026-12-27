import { describe, expect, it, vi } from 'vitest'

import type { IntelligenceSourceConfig } from '@capabilities/data-sources'

import { getIntelligenceAdapter } from '../adapters/adapterRegistry'
import { createXBloggersAdapter } from './xBloggersAdapter'
import { setXBloggersMetricsPort, type XBloggersMetricsObservation } from './xBloggersMetricsSink'

const NOW = new Date('2026-12-24T05:00:00.000Z')

function configWith(accounts: readonly Record<string, unknown>[], overrides: Record<string, unknown> = {}): IntelligenceSourceConfig {
  return {
    sourceId: 'x-bloggers',
    sourceName: 'X blogger posts',
    sourceGroup: 'mainstream-news',
    adapterType: 'rest-api-poller',
    executionMode: 'polling',
    enabled: true,
    category: 'mainstream-news',
    trustLevel: 'medium',
    language: 'en',
    collectionPreset: 'balanced',
    desiredRuntimeState: 'polling',
    parserStrategy: 'x-bloggers-v1',
    noisePolicy: 'balanced',
    scopePolicy: 'all',
    rawArchiveEnabled: true,
    retentionMode: 'balanced',
    autoReplayAfterParserUpgrade: true,
    adapterConfig: {
      apiBaseUrl: 'https://api.fxtwitter.com/2',
      accounts,
      maxAgeDays: 7,
      maxPostsPerPoll: 30,
      maxAccountsPerPoll: 20,
      maxRequestsPerRound: 20,
      ...overrides
    }
  } as IntelligenceSourceConfig
}

function row(input: { id: string; handle?: string; createdAt: string; text?: string; media?: unknown; metrics?: Readonly<Record<string, unknown>> }): Record<string, unknown> {
  return {
    type: 'status',
    id: input.id,
    url: `https://x.com/${input.handle ?? 'Cobie'}/status/${input.id}`,
    text: input.text ?? `Opinion post ${input.id}`,
    created_at: input.createdAt,
    created_timestamp: Math.floor(Date.parse(input.createdAt) / 1000),
    lang: 'en',
    author: { id: '1', screen_name: input.handle ?? 'Cobie', name: input.handle ?? 'Cobie' },
    media: input.media ?? { all: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg', width: 100, height: 100 }], photos: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg', width: 100, height: 100 }] },
    replying_to: null,
    reposted_by: null,
    ...(input.metrics ?? {})
  }
}

function mediaBody(rows: readonly unknown[]): string {
  return JSON.stringify({ code: 200, results: rows, cursor: { top: 't', bottom: 'b' } })
}

function fakeFetch(routes: (url: string) => string) {
  const calls: string[] = []
  return {
    calls,
    fetchText: async (url: string) => {
      calls.push(url)
      return routes(url)
    }
  }
}

describe('xBloggersAdapter', () => {
  it('collects /media per whitelisted account, skips filters, sorts newest first and writes raw-only records', async () => {
    const accounts = [{ restId: '111' }, { restId: '222' }]
    const { calls, fetchText } = fakeFetch((url) => {
      if (url.endsWith('/profile/id:111/media')) {
        return mediaBody([
          row({ id: '1001', createdAt: 'Wed Dec 23 10:00:00 +0000 2026', handle: 'Cobie' }),
          row({ id: '1002', createdAt: 'Wed Dec 23 09:00:00 +0000 2026', handle: 'Cobie', text: '' }),
          row({ id: '1003', createdAt: 'Wed Dec 23 08:00:00 +0000 2026', handle: 'Cobie', media: {} })
        ])
      }
      if (url.endsWith('/profile/id:222/media')) {
        return mediaBody([
          row({ id: '2001', createdAt: 'Wed Dec 23 11:00:00 +0000 2026', handle: '0xngmi' }),
          row({ id: '1001', createdAt: 'Wed Dec 23 10:00:00 +0000 2026', handle: 'Cobie' })
        ])
      }
      throw new Error(`unexpected url: ${url}`)
    })
    const logs: string[] = []
    const adapter = createXBloggersAdapter({ now: () => NOW, log: (line) => logs.push(line) })
    const records = await adapter.collect({ config: configWith(accounts), runId: 'run-1', fetchText })
    expect(records.map((record) => record.sourceDedupeKey)).toEqual(['x:post:2001', 'x:post:1001'])
    expect(records.every((record) => record.sourceId === 'x-bloggers')).toBe(true)
    expect(records[0]?.payloadMetaJson).toContain('"handle":"0xngmi"')
    expect(calls).toEqual([
      'https://api.fxtwitter.com/2/profile/id:111/media',
      'https://api.fxtwitter.com/2/profile/id:222/media'
    ])
    expect(calls.every((url) => !url.includes('lang=') && !url.startsWith('https://x.com/'))).toBe(true)
    expect(logs).toEqual([])
    const parsed = adapter.parseRawRecord({ config: configWith(accounts), rawRecord: { ...records[0]! } })
    expect(parsed.externalId).toBe('2001')
    expect(parsed.title).toBe('@0xngmi · Opinion post 2001')
  })

  it('skips known post keys before emitting and marks clean zero-new rounds emptyIsNormal', async () => {
    const accounts = [{ restId: '111' }]
    const rows = [row({ id: '1001', createdAt: 'Wed Dec 23 10:00:00 +0000 2026' })]
    const { calls, fetchText } = fakeFetch(() => mediaBody(rows))
    const adapter = createXBloggersAdapter({ now: () => NOW, log: () => undefined })
    const first = await adapter.collect({ config: configWith(accounts), runId: 'run-1', fetchText })
    expect(first.map((record) => record.sourceDedupeKey)).toEqual(['x:post:1001'])
    calls.length = 0
    const second = await adapter.collectDetailed!({
      config: configWith(accounts),
      runId: 'run-2',
      fetchText,
      isKnownDuplicate: (key) => key === 'x:post:1001'
    })
    expect(second).toEqual({ records: [], emptyIsNormal: true })
    expect(calls).toEqual(['https://api.fxtwitter.com/2/profile/id:111/media'])
  })

  it('re-emits posts whose stored parserVersion is older, keeping the same dedupe key, and skips current versions', async () => {
    const accounts = [{ restId: '111' }]
    const rows = [
      row({ id: '1001', createdAt: 'Wed Dec 23 10:00:00 +0000 2026' }),
      row({ id: '2001', createdAt: 'Wed Dec 23 09:00:00 +0000 2026' })
    ]
    const { fetchText } = fakeFetch(() => mediaBody(rows))
    const adapter = createXBloggersAdapter({ now: () => NOW, log: () => undefined })
    const outcome = await adapter.collectDetailed!({
      config: configWith(accounts),
      runId: 'run-2',
      fetchText,
      isKnownDuplicate: () => true,
      existingRecordParserVersion: (key) => key === 'x:post:1001' ? 'x-bloggers-v1' : 'x-bloggers-v3'
    })
    expect(outcome.records.map((record) => record.sourceDedupeKey)).toEqual(['x:post:1001'])
    expect(outcome.records[0]?.refreshExisting).toBe(true)
    expect(outcome.records[0]?.parserVersion).toBe('x-bloggers-v3')
    expect(outcome.records[0]?.payloadBody).toContain('"media"')
    expect(outcome.emptyIsNormal).toBeUndefined()
    const allStale = await adapter.collectDetailed!({
      config: configWith(accounts),
      runId: 'run-3',
      fetchText,
      existingRecordParserVersion: () => 'x-bloggers-v1'
    })
    expect(allStale.records).toHaveLength(2)
    expect(allStale.records.every((record) => record.refreshExisting === true)).toBe(true)
  })

  it('backfills an older stored post outside the /media page via /2/status/<id>', async () => {
    const accounts = [{ restId: '111' }]
    const { calls, fetchText } = fakeFetch((url) => {
      if (url.endsWith('/profile/id:111/media')) {
        return mediaBody([row({ id: '1002', createdAt: 'Wed Dec 23 10:00:00 +0000 2026' })])
      }
      if (url.endsWith('/status/1001')) {
        return JSON.stringify({ code: 200, status: row({ id: '1001', createdAt: 'Wed Dec 23 09:00:00 +0000 2026' }) })
      }
      throw new Error(`unexpected url: ${url}`)
    })
    const adapter = createXBloggersAdapter({ now: () => NOW, log: () => undefined })
    const outcome = await adapter.collectDetailed!({
      config: configWith(accounts),
      runId: 'run-1',
      fetchText,
      existingRecordParserVersion: (key) => key === 'x:post:1001' ? 'x-bloggers-v1' : 'x-bloggers-v3',
      existingRecords: () => [
        { sourceDedupeKey: 'x:post:1001', parserVersion: 'x-bloggers-v1' },
        { sourceDedupeKey: 'x:post:1002', parserVersion: 'x-bloggers-v3' },
        { sourceDedupeKey: 'x:post:1001', parserVersion: 'x-bloggers-v1' }
      ]
    })
    expect(calls).toEqual([
      'https://api.fxtwitter.com/2/profile/id:111/media',
      'https://api.fxtwitter.com/2/status/1001'
    ])
    expect(outcome.records.map((record) => [record.sourceDedupeKey, record.refreshExisting])).toEqual([
      ['x:post:1001', true]
    ])
    expect(outcome.records[0]?.payloadBody).toContain('"media"')
  })

  it('parser-upgrade refresh failure emits no replacement, so the old raw record stays and is retried next round', async () => {
    const accounts = [{ restId: '111' }]
    const { calls, fetchText } = fakeFetch((url) => {
      if (url.endsWith('/profile/id:111/media')) return mediaBody([])
      if (url.endsWith('/status/1001')) return JSON.stringify({ code: 404, message: 'not found' })
      throw new Error(`unexpected url: ${url}`)
    })
    const adapter = createXBloggersAdapter({ now: () => NOW, log: () => undefined })
    const run = (runId: string) => adapter.collectDetailed!({
      config: configWith(accounts),
      runId,
      fetchText,
      existingRecordParserVersion: () => 'x-bloggers-v2',
      existingRecords: () => [{ sourceDedupeKey: 'x:post:1001', parserVersion: 'x-bloggers-v2' }]
    })
    expect(await run('run-1')).toEqual({ records: [], emptyIsNormal: true })
    expect(calls).toEqual([
      'https://api.fxtwitter.com/2/profile/id:111/media',
      'https://api.fxtwitter.com/2/status/1001'
    ])
    calls.length = 0
    expect(await run('run-2')).toEqual({ records: [], emptyIsNormal: true })
    expect(calls).toEqual([
      'https://api.fxtwitter.com/2/profile/id:111/media',
      'https://api.fxtwitter.com/2/status/1001'
    ])
  })

  it('keeps 20-request/20-account batch per round and rotates to the remaining accounts next round; posts per round still capped at 30', async () => {
    const accounts = Array.from({ length: 25 }, (_, index) => ({ restId: String(3000 + index) }))
    const { calls, fetchText } = fakeFetch((url) => {
      const match = /\/profile\/id:(\d+)\/media$/.exec(url)
      const index = Number(match?.[1] ?? 0) - 3000
      return mediaBody(Array.from({ length: 5 }, (_, offset) => row({
        id: String(900000 + index * 10 + offset),
        createdAt: new Date(Date.UTC(2026, 11, 20 + (index % 4), 0, offset)).toUTCString(),
        handle: `user${index}`
      })))
    })
    const adapter = createXBloggersAdapter({ now: () => NOW, log: () => undefined })
    const records = await adapter.collect({ config: configWith(accounts), runId: 'run-1', fetchText })
    expect(calls).toHaveLength(20)
    expect(calls.every((url) => url.endsWith('/media'))).toBe(true)
    expect(records).toHaveLength(30)
    expect(calls.some((url) => url.includes('id:3019/'))).toBe(true)
    expect(calls.some((url) => url.includes('id:3024/'))).toBe(false)
    calls.length = 0
    await adapter.collect({ config: configWith(accounts), runId: 'run-2', fetchText })
    expect(calls).toHaveLength(20)
    expect(calls.some((url) => url.includes('id:3024/'))).toBe(true)
  })

  it('returns partialFailure for a failed account while keeping other accounts, and rejects all-fail/empty-whitelist', async () => {
    const logs: string[] = []
    const { fetchText } = fakeFetch((url) => {
      if (url.includes('id:111')) throw new Error('HTTP 404 while fetching x-bloggers.')
      return mediaBody([row({ id: '2001', createdAt: 'Wed Dec 23 11:00:00 +0000 2026', handle: '0xngmi' })])
    })
    const adapter = createXBloggersAdapter({ now: () => NOW, log: (line) => logs.push(line) })
    const outcome = await adapter.collectDetailed!({
      config: configWith([{ restId: '111' }, { restId: '222' }]),
      runId: 'run-1',
      fetchText
    })
    expect(outcome.records.map((record) => record.sourceDedupeKey)).toEqual(['x:post:2001'])
    expect(outcome.partialFailure).toMatchObject({ failedCount: 1, total: 3 })
    expect(outcome.partialFailure?.message).toContain('account 111')
    expect(logs.map((line) => JSON.parse(line).marker)).toEqual(['mi.x-bloggers.account-failed'])

    const allFail = fakeFetch(() => { throw new Error('HTTP 404 while fetching x-bloggers.') })
    await expect(adapter.collectDetailed!({ config: configWith([{ restId: '111' }]), runId: 'run-2', fetchText: allFail.fetchText }))
      .rejects.toThrow('failed for every account')
    const empty = fakeFetch(() => { throw new Error('must not be called') })
    await expect(adapter.collect({ config: configWith([]), runId: 'run-3', fetchText: empty.fetchText }))
      .rejects.toThrow('account whitelist is empty')
    expect(empty.calls).toEqual([])
  })

  it('aborts on 429/5xx/timeout and reports missing apiBaseUrl without calling the network', async () => {
    const abort = fakeFetch((url) => {
      if (url.includes('id:111')) throw new Error('HTTP 503 while fetching x-bloggers.')
      return mediaBody([])
    })
    const adapter = createXBloggersAdapter({ now: () => NOW, log: () => undefined })
    await expect(adapter.collect({ config: configWith([{ restId: '111' }, { restId: '222' }]), runId: 'run-1', fetchText: abort.fetchText }))
      .rejects.toThrow('aborted: HTTP 503')
    expect(abort.calls).toEqual(['https://api.fxtwitter.com/2/profile/id:111/media'])

    const missing = fakeFetch(() => mediaBody([]))
    await expect(adapter.collect({ config: configWith([{ restId: '111' }], { apiBaseUrl: undefined }), runId: 'run-2', fetchText: missing.fetchText }))
      .rejects.toThrow('apiBaseUrl is not configured')
    expect(missing.calls).toEqual([])
  })

  it('registers x-bloggers separately from x-articles and x-accounts', () => {
    const adapter = getIntelligenceAdapter('x-bloggers')
    expect(adapter?.adapterType).toBe('rest-api-poller')
    expect(adapter?.parserVersion).toBe('x-bloggers-v3')
    expect(adapter?.supportedSourceIds).toEqual(['x-bloggers'])
    expect(getIntelligenceAdapter('x-articles')?.supportedSourceIds).toEqual(['x-articles'])
    expect(getIntelligenceAdapter('x-accounts')).toBeUndefined()
  })

  it('records a metrics observation for every media post before dedupe/parser-version skip', async () => {
    const recorded: XBloggersMetricsObservation[] = []
    setXBloggersMetricsPort({
      record: (observation) => { recorded.push(observation) },
      rotationCandidates: () => []
    })
    try {
      const accounts = [{ restId: '111' }]
      const { fetchText } = fakeFetch(() => mediaBody([
        row({ id: '1001', createdAt: 'Wed Dec 23 10:00:00 +0000 2026', metrics: { views: 19156, likes: 10 } }),
        row({ id: '1002', createdAt: 'Wed Dec 23 09:00:00 +0000 2026', metrics: { views: 20 } })
      ]))
      const adapter = createXBloggersAdapter({ now: () => NOW, log: () => undefined })
      const outcome = await adapter.collectDetailed!({
        config: configWith(accounts),
        runId: 'run-1',
        fetchText,
        isKnownDuplicate: () => true,
        existingRecordParserVersion: (key) => key === 'x:post:1001' ? 'x-bloggers-v3' : undefined
      })
      expect(outcome.records).toEqual([])
      expect(recorded.map((entry) => [entry.postId, entry.source, entry.postKey])).toEqual([
        ['1001', 'media', 'x-post:1001'],
        ['1002', 'media', 'x-post:1002']
      ])
      expect(recorded[0]?.observedAt).toBe(NOW.toISOString())
      expect(recorded[0]?.counts).toEqual({ views: 19156, likes: 10 })
    } finally {
      setXBloggersMetricsPort(undefined)
    }
  })

  it('rotation probe uses remaining budget, skips this round media ids, and writes status observations', async () => {
    const recorded: XBloggersMetricsObservation[] = []
    setXBloggersMetricsPort({
      record: (observation) => { recorded.push(observation) },
      rotationCandidates: () => [
        { postKey: 'x-post:1001', postId: '1001' },
        { postKey: 'x-post:1003', postId: '1003' }
      ]
    })
    try {
      const accounts = [{ restId: '111' }]
      const { calls, fetchText } = fakeFetch((url) => {
        if (url.endsWith('/profile/id:111/media')) {
          return mediaBody([row({ id: '1001', createdAt: 'Wed Dec 23 10:00:00 +0000 2026', metrics: { views: 10 } })])
        }
        if (url.endsWith('/status/1003')) {
          return JSON.stringify({ code: 200, status: row({ id: '1003', createdAt: 'Wed Dec 23 09:00:00 +0000 2026', metrics: { views: 33 } }) })
        }
        throw new Error(`unexpected ${url}`)
      })
      const adapter = createXBloggersAdapter({ now: () => NOW, log: () => undefined })
      await adapter.collectDetailed!({
        config: configWith(accounts, { maxRequestsPerRound: 2 }),
        runId: 'run-1',
        fetchText,
        existingRecordParserVersion: () => 'x-bloggers-v3'
      })
      expect(calls).toEqual([
        'https://api.fxtwitter.com/2/profile/id:111/media',
        'https://api.fxtwitter.com/2/status/1003'
      ])
      expect(recorded.map((entry) => [entry.postId, entry.source])).toEqual([
        ['1001', 'media'],
        ['1003', 'status']
      ])
    } finally {
      setXBloggersMetricsPort(undefined)
    }
  })

  it('metrics write failure logs mi.x-bloggers.metrics and does not fail collection', async () => {
    setXBloggersMetricsPort({
      record: () => { throw new Error('metrics db locked') },
      rotationCandidates: () => []
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { fetchText } = fakeFetch(() => mediaBody([
        row({ id: '1001', createdAt: 'Wed Dec 23 10:00:00 +0000 2026', metrics: { views: 10 } })
      ]))
      const adapter = createXBloggersAdapter({ now: () => NOW, log: () => undefined })
      const outcome = await adapter.collectDetailed!({ config: configWith([{ restId: '111' }]), runId: 'run-1', fetchText })
      expect(outcome.records.map((record) => record.sourceDedupeKey)).toEqual(['x:post:1001'])
      expect(warn.mock.calls.map((call) => String(call[0])).join('\n')).toContain('mi.x-bloggers.metrics')
    } finally {
      warn.mockRestore()
      setXBloggersMetricsPort(undefined)
    }
  })

  it('no request budget: rotation probes all candidates; all posts already stored still returns normal empty round', async () => {
    const recorded: XBloggersMetricsObservation[] = []
    setXBloggersMetricsPort({
      record: (observation) => { recorded.push(observation) },
      rotationCandidates: () => [
        { postKey: 'x-post:1003', postId: '1003' },
        { postKey: 'x-post:1004', postId: '1004' }
      ]
    })
    try {
      const { calls, fetchText } = fakeFetch((url) => {
        if (url.endsWith('/profile/id:111/media')) {
          return mediaBody([row({ id: '1001', createdAt: 'Wed Dec 23 10:00:00 +0000 2026', metrics: { views: 10 } })])
        }
        if (url.endsWith('/status/1003')) {
          return JSON.stringify({ code: 200, status: row({ id: '1003', createdAt: 'Wed Dec 23 09:00:00 +0000 2026', metrics: { views: 33 } }) })
        }
        if (url.endsWith('/status/1004')) {
          return JSON.stringify({ code: 200, status: row({ id: '1004', createdAt: 'Wed Dec 23 08:00:00 +0000 2026', metrics: { views: 44 } }) })
        }
        throw new Error(`unexpected ${url}`)
      })
      const adapter = createXBloggersAdapter({ now: () => NOW, log: () => undefined })
      const outcome = await adapter.collectDetailed!({
        config: configWith([{ restId: '111' }]),
        runId: 'run-1',
        fetchText,
        existingRecordParserVersion: () => 'x-bloggers-v3'
      })
      expect(outcome).toEqual({ records: [], emptyIsNormal: true })
      expect(calls).toEqual([
        'https://api.fxtwitter.com/2/profile/id:111/media',
        'https://api.fxtwitter.com/2/status/1003',
        'https://api.fxtwitter.com/2/status/1004'
      ])
      expect(recorded.map((entry) => [entry.postId, entry.source])).toEqual([
        ['1001', 'media'], ['1003', 'status'], ['1004', 'status']
      ])
    } finally {
      setXBloggersMetricsPort(undefined)
    }
  })

  it('rotates account batches across rounds: 28 accounts → 20 /media calls per round, all 28 covered within two rounds (no truncation)', async () => {
    const accounts = Array.from({ length: 28 }, (_, index) => ({ restId: String(index + 1) }))
    const { calls, fetchText } = fakeFetch(() => mediaBody([]))
    const adapter = createXBloggersAdapter({ now: () => NOW, log: () => undefined })
    const first = await adapter.collectDetailed!({ config: configWith(accounts), runId: 'run-1', fetchText })
    expect(first).toEqual({ records: [], emptyIsNormal: true })
    expect(calls).toHaveLength(20)
    expect(calls[0]).toBe('https://api.fxtwitter.com/2/profile/id:1/media')
    expect(calls[19]).toBe('https://api.fxtwitter.com/2/profile/id:20/media')
    calls.length = 0
    const second = await adapter.collectDetailed!({ config: configWith(accounts), runId: 'run-2', fetchText })
    expect(second).toEqual({ records: [], emptyIsNormal: true })
    expect(calls).toHaveLength(20)
    expect(calls.some((url) => url.includes('id:21/media'))).toBe(true)
    expect(calls.some((url) => url.includes('id:28/media'))).toBe(true)
    const covered = new Set([...calls.map((url) => /id:(\d+)\/media/.exec(url)?.[1])])
    // 第一轮覆盖 1..20，第二轮覆盖 21..28（并环绕到开头），两轮并集覆盖全部 28 个。
    for (let index = 1; index <= 20; index += 1) covered.add(String(index))
    expect(covered.size).toBe(28)
  })
})
