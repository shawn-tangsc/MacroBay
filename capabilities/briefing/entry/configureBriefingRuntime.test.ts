import { readFileSync } from 'node:fs'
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
  DAILY_BRIEFING_IPC_METHODS,
  type BriefingRuntimePorts
} from '@capabilities/briefing'

let runtime: JobRuntime | undefined

afterEach(() => {
  configureBriefingRuntime(undefined)
  runtime?.stopAll()
  runtime = undefined
})

/** 编译期断言：平台按 `capabilityAssembly` 传进来的统一端口对象能直接喂给本入口。 */
function acceptsUnifiedPorts(ports: CapabilityRuntimePorts): void {
  configureBriefingRuntime(ports)
}

function platformPorts(readPorts: BriefingRuntimePorts['readPorts'] = { get: () => undefined }): BriefingRuntimePorts {
  runtime = createJobRuntime()
  return {
    productId: 'capsule-test',
    dataDir: '/tmp/capsule-test',
    now: () => '2026-12-21T00:00:00.000Z',
    log: vi.fn(),
    jobRuntime: runtime,
    ipc: { register: vi.fn() as never, emit: vi.fn() },
    notifications: {
      submit: vi.fn(async () => ({ state: 'delivered' })) as never,
      redeliverPush: (async () => { throw new Error('unused') }) as never,
      clearAlarmByIdentity: (() => undefined) as never
    },
    getAppLanguage: async () => 'zh-CN',
    getTimeZone: () => 'Asia/Shanghai',
    onSettingsCommitted: (() => () => undefined) as never,
    readPorts
  }
}

describe('briefing runtime configure declaration', () => {
  it('manifest declares runtime.configure pointing at the public entry', () => {
    expect(briefingCapabilityManifest.runtime?.configure).toEqual({
      module: './index.ts',
      export: 'configureBriefingRuntime'
    })
    expect(typeof configureBriefingRuntime).toBe('function')
  })

  it('manifest declares runtime.reads (the unified-port read dependencies) and readPorts', () => {
    expect(briefingCapabilityManifest.runtime?.reads).toEqual([
      'data-sources', 'intelligence', 'event-watch', 'sentiment',
      'derivatives', 'funds-ledger', 'market-watch', 'macro-research'
    ])
    expect(briefingCapabilityManifest.readPorts).toEqual({ module: './index.ts', export: 'briefingReadPorts' })
    expect(briefingReadPorts.queryMacroHistoryAsOf).toBeTypeOf('function')
  })

  it('manifest declares all 16 IPC methods from the pure contract table', () => {
    const declared = briefingCapabilityManifest.ipc
    expect(declared?.module).toBe('./ipc/registerDailyBriefingIpc.ts')
    expect(declared?.export).toBe('registerDailyBriefingIpc')
    expect(declared?.methods).toEqual(Object.values(DAILY_BRIEFING_IPC_METHODS))
    expect(declared?.methods).toHaveLength(16)
  })

  it('runtime entry takes the unified ports: no product id literal, no product-custom ipc/jobs objects', () => {
    const source = readFileSync(join(import.meta.dirname, 'configureBriefingRuntime.ts'), 'utf8')
    expect(source).not.toContain('market-intelligence')
    expect(source).not.toContain('@products/')
    expect(source).not.toContain('@capabilities/generated')
    expect(source).not.toContain('BriefingRuntimeIpcPorts')
    expect(source).not.toContain('BriefingRuntimeJobPorts')
    expect(source).toContain('CapabilityRuntimePorts')
  })
})

describe('configureBriefingRuntime(ports)', () => {
  it('accepts a full CapabilityRuntimePorts and keeps it as the configured platform ports', () => {
    const ports = platformPorts()
    acceptsUnifiedPorts(ports as CapabilityRuntimePorts)
    expect(briefingRuntimeConfigured()).toBe(true)
    expect(configuredBriefingRuntime()?.productId).toBe('capsule-test')
    expect(configuredBriefingRuntime()?.jobRuntime).toBe(ports.jobRuntime)
    expect(configuredBriefingRuntime()?.ipc).toBe(ports.ipc)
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
    configureBriefingRuntime(platformPorts({ get } as never))
    expect(briefingReadPorts.queryMacroHistoryAsOf({
      series: 'us10y', asOf: '2026-12-20T00:00:00.000Z'
    })).toEqual(available)
    expect(get).toHaveBeenCalledWith('macro-research')
  })

  it('reads nothing as a missing answer (undefined), never as fabricated data, when the read port is absent', () => {
    configureBriefingRuntime(platformPorts())
    expect(briefingReadPorts.queryMacroHistoryAsOf({
      series: 'us10y', asOf: '2026-12-20T00:00:00.000Z'
    })).toBeUndefined()
  })

  it('clears the ports and read port binding when called with undefined (test cleanup)', () => {
    configureBriefingRuntime(platformPorts({
      get: (capabilityId: string) => capabilityId === 'macro-research'
        ? { queryMacroHistoryAsOf: () => undefined }
        : undefined
    } as never))
    expect(briefingRuntimeConfigured()).toBe(true)
    configureBriefingRuntime(undefined)
    expect(briefingRuntimeConfigured()).toBe(false)
    expect(configuredBriefingRuntime()).toBeUndefined()
    expect(briefingReadPorts.queryMacroHistoryAsOf({
      series: 'us10y', asOf: '2026-12-20T00:00:00.000Z'
    })).toBeUndefined()
  })
})
