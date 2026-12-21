import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import type { ProductCacheRegistrar } from '@platform/storage/cache-governance/productCacheRegistrar'
import { createJobRuntime } from '@platform/jobs'
import { configureIntelligenceRuntime } from './intelligenceRuntime'

describe('intelligence unified runtime cache registration', () => {
  it('registers the translation records cache when the platform supplies registerCache', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'intelligence-runtime-cache-'))
    const registrations: Array<{ productId: string; cacheId: string }> = []
    const registerCache: ProductCacheRegistrar = (productId, registration) => {
      registrations.push({ productId, cacheId: registration.cacheId })
      return () => undefined
    }
    const jobRuntime = createJobRuntime()
    try {
      const lifecycle = configureIntelligenceRuntime({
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
      // The platform only arms source-owned schedules when the configure lifecycle's start runs.
      // Missing this return is how every collector silently stopped after the product service layer
      // was removed; assert the hook exists and really initializes the sources runtime.
      expect(typeof lifecycle?.start).toBe('function')
      await expect(lifecycle?.start()).resolves.toBeUndefined()
    } finally {
      configureIntelligenceRuntime(undefined)
      jobRuntime.stopAll()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
