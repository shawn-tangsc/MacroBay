import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createJobRuntime, type JobRuntime } from '@platform/jobs'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'

import {
  briefingCapabilityManifest,
  briefingReadPorts,
  briefingRuntimeConfigured,
  configuredBriefingRuntime,
  configureBriefingRuntime,
  createDailyBriefingSqliteStore,
  DAILY_BRIEFING_IPC_METHODS,
  DAILY_BRIEFING_JOB
} from '@capabilities/briefing'

let runtime: JobRuntime | undefined
let dir: string | undefined

afterEach(() => {
  configureBriefingRuntime(undefined)
  runtime?.stopAll()
  runtime = undefined
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  dir = undefined
})

type Harness = Readonly<{
  ports: CapabilityRuntimePorts
  registered: Array<{ productId: string; channel: string }>
  listeners: Array<(change: Readonly<{ changedKeys: readonly string[] }>) => void>
  setTimeZone: (timeZone: string) => void
}>

function harness(readPorts: CapabilityRuntimePorts['readPorts'] = { get: () => undefined }): Harness {
  dir = mkdtempSync(join(tmpdir(), 'briefing-rt-'))
  runtime = createJobRuntime()
  const registered: Array<{ productId: string; channel: string }> = []
  const listeners: Array<(change: Readonly<{ changedKeys: readonly string[] }>) => void> = []
  let timeZone = 'Asia/Shanghai'
  const ports = {
    productId: 'capsule-test',
    dataDir: dir,
    now: () => '2026-12-21T00:00:00.000Z',
    newId: () => 'id',
    log: vi.fn(),
    jobRuntime: runtime,
    workerRuntime: {} as never,
    eventBusRuntime: {} as never,
    ipc: {
      register: (productId: string, channel: string) => { registered.push({ productId, channel }) },
      emit: vi.fn()
    },
    notifications: {
      submit: vi.fn(async () => ({ kind: 'accepted' })) as never,
      redeliverPush: (async () => { throw new Error('unused') }) as never,
      clearAlarmByIdentity: (() => undefined) as never
    },
    platformFetch: (async () => { throw new Error('unused') }) as unknown as typeof fetch,
    getNetworkSettings: async () => ({} as never),
    createPlatformWebSocket: () => (class {} as never),
    getAppLanguage: async () => 'zh-CN',
    getTimeZone: () => timeZone,
    getProviderState: async () => ({} as never),
    structuredModelInvocation: { invoke: vi.fn() } as never,
    analysisRepository: {} as never,
    workLog: {} as never,
    onSettingsCommitted: (listener: (change: Readonly<{ changedKeys: readonly string[] }>) => void) => {
      listeners.push(listener)
      return () => {
        const index = listeners.indexOf(listener)
        if (index >= 0) listeners.splice(index, 1)
      }
    },
    readPorts
  } as unknown as CapabilityRuntimePorts
  return { ports, registered, listeners, setTimeZone: (next) => { timeZone = next } }
}

describe('briefing runtime configure (unified CapabilityRuntimePorts)', () => {
  it('manifest declares unified runtime.configure, runtime.reads, readPorts and 16 IPC channels', () => {
    expect(briefingCapabilityManifest.runtime?.configure).toEqual({
      module: './index.ts',
      export: 'configureBriefingRuntime'
    })
    expect(briefingCapabilityManifest.runtime?.reads).toEqual([
      'data-sources', 'intelligence', 'event-watch', 'sentiment',
      'derivatives', 'funds-ledger', 'market-watch', 'macro-research'
    ])
    expect(briefingCapabilityManifest.readPorts).toEqual({ module: './index.ts', export: 'briefingReadPorts' })
    const ipc = briefingCapabilityManifest.ipc ?? []
    expect(ipc).toHaveLength(16)
    expect(ipc.map((entry) => entry.channel)).toEqual(Object.values(DAILY_BRIEFING_IPC_METHODS))
    expect(ipc.every((entry) => entry.id.startsWith('dailyBriefing.'))).toBe(true)
  })

  it('runtime entry only depends on CapabilityRuntimePorts: no product id literal, no product/generated imports, no legacy port types', () => {
    const source = readFileSync(join(import.meta.dirname, 'configureBriefingRuntime.ts'), 'utf8')
    expect(source).not.toContain('market-intelligence')
    expect(source).not.toContain('@products/')
    expect(source).not.toContain('@capabilities/generated')
    expect(source).not.toContain('BriefingRuntimeIpcPorts')
    expect(source).not.toContain('BriefingRuntimeJobPorts')
    expect(source).toContain('CapabilityRuntimePorts')
  })

  it('self-registers the 16 IPC channels and per-period jobs from ports.ipc.register / ports.jobRuntime', async () => {
    const { ports, registered, listeners } = harness()
    configureBriefingRuntime(ports)
    expect(briefingRuntimeConfigured()).toBe(true)
    expect(configuredBriefingRuntime()?.productId).toBe('capsule-test')
    expect(registered).toHaveLength(16)
    expect(registered.every((call) => call.productId === 'capsule-test')).toBe(true)
    expect(registered.map((call) => call.channel).sort()).toEqual([...Object.values(DAILY_BRIEFING_IPC_METHODS)].sort())
    await vi.waitFor(() => expect(runtime!.listSchedules()).toHaveLength(1))
    const [definition] = runtime!.listSchedules()
    expect(definition?.id).toBe(`${DAILY_BRIEFING_JOB}.default`)
    expect(definition?.handlerId).toBe(DAILY_BRIEFING_JOB)
    expect(definition?.capabilityId).toBe('briefing')
    expect(definition?.trigger).toEqual({ kind: 'cron', expression: '0 7 * * *', timezone: 'Asia/Shanghai' })
    expect(listeners).toHaveLength(1)
  })

  it('reschedules the jobs when the platform reports a timezone commit (reads ports.getTimeZone)', async () => {
    const { ports, listeners, setTimeZone } = harness()
    configureBriefingRuntime(ports)
    await vi.waitFor(() => expect(runtime!.listSchedules()).toHaveLength(1))
    setTimeZone('Europe/London')
    listeners[0]!({ changedKeys: ['timeZone'] })
    await vi.waitFor(() => expect(runtime!.listSchedules()[0]?.trigger).toEqual({
      kind: 'cron', expression: '0 7 * * *', timezone: 'Europe/London'
    }))
  })

  it('binds briefingReadPorts.queryMacroHistoryAsOf to the macro-research read port via ports.readPorts.get', () => {
    const available = {
      state: 'available' as const,
      series: 'us10y' as const,
      seriesId: 'DGS10',
      asOf: '2026-12-20T00:00:00.000Z',
      value: 4.2,
      observedAt: '2026-12-20T00:00:00.000Z',
      method: 'fred',
      sourceUrl: 'https://fred.stlouisfed.org/series/DGS10'
    }
    const get = vi.fn((capabilityId: string) =>
      capabilityId === 'macro-research' ? { queryMacroHistoryAsOf: () => available } : undefined)
    configureBriefingRuntime(harness({ get } as never).ports)
    expect(briefingReadPorts.queryMacroHistoryAsOf({ series: 'us10y', asOf: '2026-12-20T00:00:00.000Z' })).toEqual(available)
    expect(get).toHaveBeenCalledWith('macro-research')
  })

  it('reads a missing read port as a missing answer (never fabricated data)', () => {
    configureBriefingRuntime(harness().ports)
    expect(briefingReadPorts.queryMacroHistoryAsOf({ series: 'us10y', asOf: '2026-12-20T00:00:00.000Z' })).toBeUndefined()
  })

  it('clears the runtime and read port binding when called with undefined (platform dispose path)', () => {
    const { ports, listeners } = harness({
      get: (capabilityId: string) => capabilityId === 'macro-research'
        ? { queryMacroHistoryAsOf: () => undefined }
        : undefined
    } as never)
    configureBriefingRuntime(ports)
    expect(listeners).toHaveLength(1)
    configureBriefingRuntime(undefined)
    expect(briefingRuntimeConfigured()).toBe(false)
    expect(configuredBriefingRuntime()).toBeUndefined()
    expect(briefingReadPorts.queryMacroHistoryAsOf({ series: 'us10y', asOf: '2026-12-20T00:00:00.000Z' })).toBeUndefined()
  })

  it('binds queryDailyBriefingListedNewsIds to the daily briefings store (none and available)', async () => {
    configureBriefingRuntime(harness().ports)
    // 读通且当日无简报 → none（不是 unavailable）。
    await expect(briefingReadPorts.queryDailyBriefingListedNewsIds({ date: '2026-12-21' })).resolves.toEqual({
      state: 'none', date: '2026-12-21', readAt: '2026-12-21T00:00:00.000Z'
    })

    const store = createDailyBriefingSqliteStore(join(dir!, 'daily-briefings.sqlite'))
    await store.put({
      date: '2026-12-21',
      periodId: 'default',
      locale: 'zh-CN',
      generatedAt: '2026-12-21T00:00:00.000Z',
      windowStart: '2026-12-20T00:00:00.000Z',
      windowEnd: '2026-12-21T00:00:00.000Z',
      document: {
        schemaVersion: 6,
        policyVersion: 'daily-briefing.v17',
        edition: { date: '2026-12-21', periodId: 'default', locale: 'zh-CN' },
        news: { items: [{ itemId: 'n1' }, { itemId: 'n2' }], macro: [] }
      } as never
    })
    await expect(briefingReadPorts.queryDailyBriefingListedNewsIds({ date: '2026-12-21' })).resolves.toEqual({
      state: 'available',
      date: '2026-12-21',
      editionCount: 1,
      itemIds: ['n1', 'n2'],
      readAt: '2026-12-21T00:00:00.000Z'
    })
  })
})
