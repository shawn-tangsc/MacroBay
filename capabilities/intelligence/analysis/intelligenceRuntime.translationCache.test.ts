import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import type { ProductCacheRegistrar } from '@platform/storage/cache-governance/productCacheRegistrar'
import { createJobRuntime } from '@platform/jobs'
import { configureIntelligenceRuntime } from './intelligenceRuntime'

describe('intelligence unified runtime cache registration', () => {
  it('registers the translation records cache when the platform supplies registerCache', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'intelligence-runtime-cache-'))
    const registrations: Array<{ productId: string; cacheId: string }> = []
    const registerCache: ProductCacheRegistrar = (productId, registration) => {
      registrations.push({ productId, cacheId: registration.cacheId })
      return () => undefined
    }
    const jobRuntime = createJobRuntime()
    try {
      configureIntelligenceRuntime({
        productId: 'test-product',
        dataDir,
        now: () => '2026-01-01T00:00:00.000Z',
        newId: () => 'id-1',
        jobRuntime,
        workerRuntime: {},
        eventBusRuntime: {},
        ipc: { register: vi.fn(), emit: vi.fn() },
        notifications: { submit: vi.fn(async () => ({ ok: true })), redeliverPush: vi.fn(), clearAlarmByIdentity: vi.fn() },
        platformFetch: vi.fn(async () => new Response('{}')),
        structuredModelInvocation: { invoke: vi.fn(async () => ({})) },
        analysisRepository: {},
        readPorts: { get: () => undefined },
        getAppLanguage: async () => 'zh-CN',
        getTimeZone: () => 'UTC',
        getProviderState: async () => ({}),
        registerCache
      } as never)
      expect(registrations).toContainEqual({ productId: 'test-product', cacheId: 'test-product.translation-records' })
    } finally {
      configureIntelligenceRuntime(undefined)
      jobRuntime.stopAll()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
