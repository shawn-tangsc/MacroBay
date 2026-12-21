import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createJobRuntime } from '@platform/jobs'

import { configureIntelligenceRuntime } from '../analysis/intelligenceRuntime'
import { handleGetSourceHealthTool, handleQueryRelatedEventsTool } from './intelligenceQueryTools'
import { handleGetNewsMaterial, handleQueryNewsSentiment } from './newsTools'

const AS_OF = '2026-12-21T00:00:00.000Z'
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

describe('intelligence tool runtime binding', () => {
  it('binds query and news tools from the self runtime built by configureIntelligenceRuntime', async () => {
    dir = mkdtempSync(join(tmpdir(), 'intelligence-tool-runtime-'))
    jobRuntime = createJobRuntime()
    configureIntelligenceRuntime({
      productId: 'test-product',
      dataDir: dir,
      now: () => AS_OF,
      newId: () => 'id-1',
      jobRuntime,
      workerRuntime: {},
      eventBusRuntime: {},
      ipc: { register: vi.fn(), emit: vi.fn() },
      notifications: { submit: vi.fn(), resolvePushChannels: vi.fn() },
      platformFetch: vi.fn(async () => new Response('{}')),
      structuredModelInvocation: { invoke: vi.fn(async () => ({})) },
      analysisRepository: {},
      readPorts: { get: () => undefined },
      getAppLanguage: async () => 'zh-CN',
      getTimeZone: () => 'UTC',
      getProviderState: async () => ({}),
      getNetworkSettings: async () => ({}),
      createPlatformWebSocket: () => (class {} as never)
    } as never)

    await expect(handleQueryRelatedEventsTool({ asOf: AS_OF })).resolves.toMatchObject({ asOf: AS_OF })
    await expect(handleGetSourceHealthTool({ asOf: AS_OF })).resolves.toMatchObject({ asOf: AS_OF })

    const news = await handleQueryNewsSentiment({ asOf: AS_OF, window: '24h' }) as Record<string, unknown>
    expect(news.caveats).not.toContain('news-sentiment-unavailable')

    await expect(handleGetNewsMaterial({ itemId: 'missing-item' })).resolves.toMatchObject({
      state: 'unavailable',
      reason: 'material-not-found'
    })
    await expect(handleGetNewsMaterial({ title: 'missing-title', publishedAt: AS_OF })).resolves.toMatchObject({
      state: 'unavailable',
      reason: 'item-not-found'
    })
  })
})
