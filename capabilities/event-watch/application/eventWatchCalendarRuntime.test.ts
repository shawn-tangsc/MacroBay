import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'
import { createInMemoryProfileStorage } from '@capabilities/data-sources'
import { createSourceProfileStore } from '@capabilities/data-sources'
import { sourceCatalogReader, sourceItemReader } from '@capabilities/data-sources/browser'
import { createRawRecordStore } from '@capabilities/data-sources'
import { configureEventWatchRuntime, eventWatchCapabilityManifest, getBlsApiCompatibilityProbe } from '@capabilities/event-watch'
import type { EventWatchPlatformPorts } from '@capabilities/event-watch'
import { eventWatchReadPorts } from '@capabilities/event-watch'

const tempDirs: string[] = []
afterEach(() => {
  configureEventWatchRuntime(undefined)
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fakeJobRuntime(): JobRuntime {
  return {
    registerHandler: vi.fn(),
    setSchedule: vi.fn(),
    removeSchedule: vi.fn(),
    listSchedules: () => [],
    enqueueManual: vi.fn(async () => ({})),
    enqueueStartup: vi.fn(async () => ({})),
    enqueueDefinition: vi.fn(async () => ({})),
    waitForRunTerminal: vi.fn(async () => ({ state: 'timeout' as const })),
    cancel: vi.fn(),
    getRun: () => undefined,
    listRecentRuns: () => [],
    listRuns: () => [],
    listRunPage: () => ({ items: [], nextCursor: undefined }),
    listRunAggregates: () => ({ state: 'unavailable' as const, reasonCode: 'run-history-unavailable' as const }),
    recover: () => [],
    stopAll: vi.fn()
  } as unknown as JobRuntime
}

function fixturePorts(dataDir: string, jobRuntime: JobRuntime, methods: string[]): EventWatchPlatformPorts {
  const profileStore = createSourceProfileStore(createInMemoryProfileStorage(), sourceCatalogReader, sourceItemReader)
  return {
    now: () => '2026-12-22T00:00:00.000Z',
    newId: () => 'id-1',
    productId: 'market-intelligence',
    dataDir,
    jobRuntime,
    ipc: { register: (_productId, method) => { methods.push(method) } },
    platformFetch: vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
    getAppLanguage: async () => 'zh-CN',
    getTimeZone: () => 'UTC',
    readPorts: {
      get: <T = unknown>(capabilityId: string): T | undefined => {
        if (capabilityId === 'intelligence') {
          return { sourceProfileStore: profileStore, rawRecordStore: createRawRecordStore(), fetchText: async () => '' } as T
        }
        if (capabilityId === 'data-sources') {
          return {
            sourceCredentials: { getByRef: async () => null },
            requestGovernanceQueue: { close: () => undefined }
          } as T
        }
        return undefined
      }
    },
    structuredModelInvocation: { invoke: vi.fn(async () => ({})) } as never,
    analysisRepository: { getSummaryForRun: () => undefined } as never,
    workLog: { appendWorkLog: vi.fn(), detail: () => ({ items: [] }) } as never
  }
}

describe('event-watch unified calendar runtime', () => {
  it('starts the self-built calendar runtime and registers every declared event-watch IPC channel', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'event-watch-runtime-'))
    tempDirs.push(dataDir)
    const methods: string[] = []
    const platformFetch = vi.fn(async () => new Response('{}', { status: 200 }))
    const ports = {
      ...fixturePorts(dataDir, fakeJobRuntime(), methods),
      platformFetch: platformFetch as unknown as typeof fetch
    }
    const lifecycle = configureEventWatchRuntime(ports)
    expect(lifecycle).toBeDefined()
    lifecycle?.start()
    const declared = (eventWatchCapabilityManifest.ipc ?? []).map(entry => entry.channel)
    expect(declared.length).toBe(41)
    for (const channel of declared) expect(methods).toContain(channel)
    // 日历后端与读口在 start 后真正可用，不是只注册了通道名。
    expect(eventWatchReadPorts.calendarBackend()).toBeDefined()
    expect(eventWatchReadPorts.queryMarketCalendarMonth({ month: '2026-12', asOf: '2026-12-22T00:00:00.000Z' })).toBeDefined()
    // [secret] API 兼容探针由能力运行时从统一端口初始化，初始化本身不发请求。
    expect(getBlsApiCompatibilityProbe()).toBeDefined()
    expect(platformFetch).not.toHaveBeenCalled()
  })
})
