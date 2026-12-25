import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createJobRuntime } from '@platform/jobs'

import { configureIntelligenceRuntime, configuredIntelligenceSelfRuntime } from '../analysis/intelligenceRuntime'
import { intelligenceReadPorts } from './intelligenceReadPorts'
import { xBloggerRawRecordOf, type XBloggerPost } from '../x-bloggers/xBloggersParser'

const NOW = '2026-12-25T00:00:00.000Z'
const POSTED = '2026-12-24T21:00:00.000Z'
let dir: string | undefined
let jobRuntime: ReturnType<typeof createJobRuntime> | undefined

afterEach(() => {
  configureIntelligenceRuntime(undefined)
  jobRuntime?.stopAll()
  jobRuntime = undefined
  if (dir !== undefined) {
    rmSync(dir, { recursive: true, force: true })
    dir = undefined
  }
})

function configure(): void {
  dir = mkdtempSync(join(tmpdir(), 'intelligence-blogger-metrics-'))
  jobRuntime = createJobRuntime()
  configureIntelligenceRuntime({
    productId: 'test-product',
    dataDir: dir,
    now: () => NOW,
    newId: () => 'id-1',
    jobRuntime,
    workerRuntime: {},
    eventBusRuntime: {},
    ipc: { register: vi.fn(), emit: vi.fn() },
    notifications: { submit: vi.fn(), resolvePurgeChannels: vi.fn(), resolvePushChannels: vi.fn() },
    platformFetch: vi.fn(async () => new Response('{}')),
    structuredModelInvocation: { invoke: vi.fn(async () => ({})) },
    analysisRepository: { listConclusions: () => [], getSummary: () => undefined, predictionsOfConclusion: () => [] },
    readPorts: { get: () => undefined },
    getAppLanguage: async () => 'zh-CN',
    getTimeZone: () => 'UTC',
    getProviderState: async () => ({}),
    getNetworkSettings: async () => ({}),
    createPlatformWebSocket: () => (class {} as never)
  } as never)
}

function observe(observedAt: string, views: number, extra: Partial<{ likes: number }> = {}) {
  return {
    postKey: 'x-post:100', postId: '100', handle: 'EmberCN',
    url: 'https://x.com/EmberCN/status/100', postedAt: POSTED,
    observedAt, source: 'media' as const, counts: { views, ...extra }
  }
}

describe('queryBloggerPostMetrics 只读读口', () => {
  it('returns latest + ordered samples + growth; empty when no observation; unavailable when runtime unwired', async () => {
    configure()
    const store = configuredIntelligenceSelfRuntime()!.bloggerMetricsStore!
    store.recordObservation(observe('2026-12-24T21:10:00.000Z', 100))
    store.recordObservation(observe('2026-12-24T22:00:00.000Z', 300))
    store.recordObservation(observe('2026-12-24T22:30:00.000Z', 600))
    store.recordObservation(observe('2026-12-24T23:30:00.000Z', 1200, { likes: 10 }))

    const result = await intelligenceReadPorts.queryBloggerPostMetrics({ statusId: '100', asOf: NOW })
    expect(result).toMatchObject({
      state: 'available',
      postKey: 'x-post:100',
      publishedAt: POSTED,
      asOf: NOW,
      latest: { observedAt: '2026-12-24T23:30:00.000Z', source: 'media', counts: { views: 1200, likes: 10 } },
      growthState: 'available',
      growth: {
        growthPerHour: 600,
        fromViews: 600,
        toViews: 1200,
        t0ObservedAt: '2026-12-24T22:30:00.000Z',
        t1ObservedAt: '2026-12-24T23:30:00.000Z'
      }
    })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.samples.map((sample) => sample.observedAt)).toEqual([
      '2026-12-24T21:10:00.000Z', '2026-12-24T22:00:00.000Z',
      '2026-12-24T22:30:00.000Z', '2026-12-24T23:30:00.000Z'
    ])
    await expect(intelligenceReadPorts.queryBloggerPostMetrics({ statusId: '999', asOf: NOW }))
      .resolves.toEqual({ state: 'empty' })
    await expect(intelligenceReadPorts.queryBloggerPostMetrics({ asOf: NOW }))
      .resolves.toMatchObject({ state: 'unavailable', reason: 'blogger-metrics-post-key-required' })

    configureIntelligenceRuntime(undefined)
    await expect(intelligenceReadPorts.queryBloggerPostMetrics({ statusId: '100', asOf: NOW }))
      .resolves.toMatchObject({ state: 'unavailable', reason: 'blogger-metrics-store-unavailable' })
  })

  it('readBloggerGrowthAlerts returns triggered we-media rows with identity/trigger fields; unavailable when unwired', async () => {
    configure()
    const self = configuredIntelligenceSelfRuntime()!
    const store = self.bloggerMetricsStore!
    store.recordObservation(observe('2026-12-24T21:10:00.000Z', 100))
    const rawPost: XBloggerPost = {
      id: '100', handle: 'EmberCN', postedAt: POSTED, url: 'https://x.com/EmberCN/status/100',
      text: 'EmberCN 的新帖正文：  这篇帖子讲了 ETF 期权获批与市场影响。', mediaCount: 1
    }
    self.rawRecordStore.appendRawRecord(xBloggerRawRecordOf({
      config: { sourceId: 'x-bloggers' } as never, runId: 'run-1', post: rawPost
    }))
    store.claimGrowthPush({
      postKey: 'x-post:100', channel: 'we-media', state: 'triggered',
      speedPerHour: 3_000, ageBand: '1-2h', thresholdPerHour: 3_000,
      t0ObservedAt: '2026-12-24T21:10:00.000Z', t1ObservedAt: '2026-12-24T21:40:00.000Z', now: NOW
    })
    const result = await intelligenceReadPorts.readBloggerGrowthAlerts({ channel: 'we-media' })
    expect(result).toMatchObject({
      state: 'available',
      alerts: [{
        postKey: 'x-post:100', postId: '100', handle: 'EmberCN',
        url: 'https://x.com/EmberCN/status/100', postedAt: POSTED,
        speedPerHour: 3_000, ageBand: '1-2h', thresholdPerHour: 3_000,
        t0ObservedAt: '2026-12-24T21:10:00.000Z', t1ObservedAt: '2026-12-24T21:40:00.000Z',
        triggeredAt: NOW,
        excerpt: 'EmberCN 的新帖正文： 这篇帖子讲了 ETF 期权获批与市场影响。'
      }]
    })
    await expect(intelligenceReadPorts.readBloggerGrowthAlerts({ channel: 'phone' }))
      .resolves.toMatchObject({ state: 'available', alerts: [] })

    configureIntelligenceRuntime(undefined)
    await expect(intelligenceReadPorts.readBloggerGrowthAlerts({ channel: 'we-media' }))
      .resolves.toMatchObject({ state: 'unavailable', reason: 'blogger-metrics-store-unavailable' })
  })
})
