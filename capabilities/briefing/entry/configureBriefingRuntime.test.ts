import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createJobRuntime, type JobRuntime } from '@platform/jobs'

import {
  briefingCapabilityManifest,
  briefingRescheduleForDisplayTimeZone,
  briefingRuntimeConfigured,
  configuredBriefingRuntime,
  configureBriefingRuntime,
  DAILY_BRIEFING_IPC_METHODS,
  DAILY_BRIEFING_JOB
} from '@capabilities/briefing'

let runtime: JobRuntime | undefined

afterEach(() => {
  configureBriefingRuntime(undefined)
  runtime?.stopAll()
  runtime = undefined
})

describe('briefing runtime configure declaration', () => {
  it('manifest declares runtime.configure pointing at the public entry', () => {
    expect(briefingCapabilityManifest.runtime?.configure).toEqual({
      module: './index.ts',
      export: 'configureBriefingRuntime'
    })
    expect(typeof configureBriefingRuntime).toBe('function')
  })

  it('manifest declares all 16 IPC methods from the pure contract table', () => {
    const declared = briefingCapabilityManifest.ipc
    expect(declared?.module).toBe('./ipc/registerDailyBriefingIpc.ts')
    expect(declared?.export).toBe('registerDailyBriefingIpc')
    expect(declared?.methods).toEqual(Object.values(DAILY_BRIEFING_IPC_METHODS))
    expect(declared?.methods).toHaveLength(16)
  })

  it('runtime entry takes explicit ports: no product id literal and no product/generated import', () => {
    const source = readFileSync(join(import.meta.dirname, 'configureBriefingRuntime.ts'), 'utf8')
    expect(source).not.toContain('market-intelligence')
    expect(source).not.toContain('@products/')
    expect(source).not.toContain('@capabilities/generated')
  })
})

describe('configureBriefingRuntime(ports)', () => {
  it('registers the 12 daily methods + 4 period methods under the injected productId', () => {
    const calls: Array<{ productId: string; method: string }> = []
    const events: string[] = []
    const service = {
      getToday: vi.fn(), list: vi.fn(), regenerate: vi.fn(), getProgress: vi.fn(), get: vi.fn(),
      listAttempts: vi.fn(), getStorageState: vi.fn(() => ({ state: 'ready' })),
      retryUpgrade: vi.fn(() => ({ state: 'ready' })), publishToPhone: vi.fn()
    }
    configureBriefingRuntime({
      productId: 'capsule-test',
      ipc: {
        register: ((productId: string, method: string) => {
          calls.push({ productId, method })
          events.push(`${productId}:${method}`)
        }) as never,
        service: service as never,
        settings: { getView: vi.fn(), save: vi.fn() } as never,
        deletePeriod: vi.fn() as never,
        periods: {
          list: vi.fn(async () => []),
          create: vi.fn(),
          update: vi.fn(),
          remove: vi.fn()
        } as never
      }
    })
    expect(briefingRuntimeConfigured()).toBe(true)
    expect(configuredBriefingRuntime()?.productId).toBe('capsule-test')
    expect(calls.every((call) => call.productId === 'capsule-test')).toBe(true)
    expect(calls.map((call) => call.method).sort()).toEqual([...Object.values(DAILY_BRIEFING_IPC_METHODS)].sort())
    expect(events).toHaveLength(16)
  })

  it('wires one job definition per period with the injected productId and returns the time-zone reschedule', async () => {
    runtime = createJobRuntime()
    const getToday = vi.fn(async () => ({ state: 'unavailable', failureCode: 'fixture' }))
    configureBriefingRuntime({
      productId: 'capsule-test',
      now: () => '2026-12-21T00:00:00.000Z',
      log: vi.fn(),
      jobs: {
        jobRuntime: runtime,
        service: {
          getToday,
          listAttempts: vi.fn(async () => ({ state: 'available', attempts: [] })),
          wasEditionDeleted: vi.fn(async () => false)
        } as never,
        getLocale: async () => 'zh-CN',
        timeZone: () => 'Asia/Shanghai',
        periods: {
          getPeriods: async () => [{ id: 'default', generationTime: '20:00', windowHours: 24, language: 'zh-CN' }]
        }
      }
    })
    await vi.waitFor(() => expect(runtime!.listSchedules()).toHaveLength(1))
    const [definition] = runtime.listSchedules()
    expect(definition?.id).toBe(`${DAILY_BRIEFING_JOB}.default`)
    expect(definition?.handlerId).toBe(DAILY_BRIEFING_JOB)
    expect(definition?.productId).toBe('capsule-test')
    expect(definition?.trigger).toEqual({ kind: 'cron', expression: '0 20 * * *', timezone: 'Asia/Shanghai' })

    const reschedule = briefingRescheduleForDisplayTimeZone()
    expect(typeof reschedule).toBe('function')
    await reschedule!('Europe/London')
    await vi.waitFor(() =>
      expect(runtime!.listSchedules()[0]?.trigger).toEqual({ kind: 'cron', expression: '0 20 * * *', timezone: 'Europe/London' })
    )
  })

  it('clears the runtime when called with undefined (test cleanup) and tolerates empty ports', () => {
    configureBriefingRuntime({ productId: 'capsule-test' })
    expect(briefingRuntimeConfigured()).toBe(true)
    expect(briefingRescheduleForDisplayTimeZone()).toBeUndefined()
    configureBriefingRuntime(undefined)
    expect(briefingRuntimeConfigured()).toBe(false)
    expect(configuredBriefingRuntime()).toBeUndefined()
    expect(briefingRescheduleForDisplayTimeZone()).toBeUndefined()
  })
})
