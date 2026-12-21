import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'

import {
  createMacroMarketStore,
  macroMarketStoragePolicy,
  type MacroMarketPoint
} from '../../macro-market/macroMarketStore'

export const UNIFIED_AS_OF = '2026-12-20T00:00:00.000Z'

const dataSourcesPort = () => ({
  crossAssetProfiles: {
    getProfile: async () => undefined,
    resolveProfile: async (sourceId: string) => ({ sourceId, enabled: false, credentialRef: null })
  },
  sourceCredentials: { getByRef: async () => null },
  requestGovernanceQueue: { enqueue: async () => undefined, close: () => undefined }
})

type UnifiedPortsInput = Readonly<{
  dataDir: string
  asOf?: string
  newId?: () => string
  calendar?: (input: unknown) => unknown
  ipcRegister?: CapabilityRuntimePorts['ipc']['register']
  readPorts?: (capabilityId: string) => unknown
  registerDisposer?: CapabilityRuntimePorts['registerDisposer']
  analysisRepository?: Partial<CapabilityRuntimePorts['analysisRepository']>
}>

/** 统一 `CapabilityRuntimePorts` 夹具：能力只靠端口就能跑的测试都从这里起。 */
export function unifiedRuntimePorts(input: UnifiedPortsInput): CapabilityRuntimePorts {
  const asOf = input.asOf ?? UNIFIED_AS_OF
  const jobRuntime = new Proxy(
    { listSchedules: () => [], listRuns: () => [] },
    { get: (target, key) => (target as Record<string, unknown>)[key as string] ?? (async () => undefined) }
  )
  return {
    productId: 'test-product',
    dataDir: input.dataDir,
    now: () => asOf,
    newId: input.newId ?? (() => 'fixed-id'),
    jobRuntime,
    platformFetch: async () => { throw new Error('offline-in-test') },
    getNetworkSettings: async () => ({}),
    getTimeZone: () => 'UTC',
    ipc: { register: input.ipcRegister ?? (() => undefined) },
    notifications: { submit: async () => ({ accepted: true }) },
    ...(input.registerDisposer === undefined ? {} : { registerDisposer: input.registerDisposer }),
    readPorts: {
      get: <T = unknown>(capabilityId: string): T | undefined => {
        const override = input.readPorts?.(capabilityId)
        if (override !== undefined) return override as T
        if (capabilityId === 'data-sources') return dataSourcesPort() as T
        if (capabilityId === 'event-watch') {
          return {
            queryMarketCalendarMonth: (queryInput: unknown) => input.calendar?.(queryInput)
              ?? { state: 'unavailable', failureCode: 'query-unavailable' }
          } as T
        }
        if (capabilityId === 'briefing') return { installBriefBackfill: () => undefined } as T
        return undefined
      }
    },
    analysisRepository: {
      getEventGroup: () => undefined,
      listRuns: () => [],
      listEventGroups: () => [],
      appendEventGroup: () => undefined,
      latestQueuedReadingScenarioIndex: () => undefined,
      ...input.analysisRepository
    } as CapabilityRuntimePorts['analysisRepository']
  } as unknown as CapabilityRuntimePorts
}

/** 在能力自建的 `macro-market.sqlite` 里先落点，供统一运行时的宏观读口读取。 */
export function seedMacroMarket(dataDir: string, points: readonly MacroMarketPoint[]): void {
  const store = createMacroMarketStore(join(dataDir, macroMarketStoragePolicy.fileName))
  try {
    store.append(points)
  } finally {
    store.close()
  }
}
