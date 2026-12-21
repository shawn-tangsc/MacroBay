import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'
import { configureMacroResearchRuntime, macroResearchSyncPolicyPathSchedules } from '@capabilities/macro-research'
import type { MacroResearchPlatformPorts } from '@capabilities/macro-research'

const tempDirs: string[] = []
afterEach(() => {
  configureMacroResearchRuntime(undefined)
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fakeJobRuntime(): JobRuntime & { scheduled: Set<string> } {
  const scheduled = new Set<string>()
  return {
    scheduled,
    registerHandler: vi.fn(),
    setSchedule: vi.fn((definition: { id: string }) => { scheduled.add(definition.id) }),
    removeSchedule: vi.fn((id: string) => { scheduled.delete(id) }),
    listSchedules: () => [...scheduled].map(id => ({ id })),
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
  } as unknown as JobRuntime & { scheduled: Set<string> }
}

function createFixture(dataDir: string, jobRuntime: JobRuntime, methods: string[]) {
  const state = { policyEnabled: true }
  const backend = {
    repository: {
      listEffectiveMonthAsOf: () => [],
      getEffectiveEventAsOf: () => undefined
    },
    policyPathFacts: { readLatestMeeting: () => undefined, read: () => undefined, readLatestDecision: () => undefined, readLatestDecisionBefore: () => undefined, readLatestSep: () => undefined },
    policyPathObservations: { list: () => ({ observations: [] }) },
    policyPathMarketLinks: { read: () => undefined },
    calendarQueryService: { nextFomcMeeting: () => ({ state: 'unavailable' }), upcomingFomcMeetings: () => ({ state: 'unavailable' }) },
    zodiacHallWriter: { record: vi.fn() },
    database: {} as never,
    writeLayer: {} as never
  }
  const ports: MacroResearchPlatformPorts = {
    now: () => '2026-12-22T00:00:00.000Z',
    newId: () => 'id-1',
    productId: 'market-intelligence',
    dataDir,
    jobRuntime,
    ipc: { register: (_productId, method) => { methods.push(method) } },
    platformFetch: vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
    readPorts: {
      get: <T = unknown>(capabilityId: string): T | undefined => {
        if (capabilityId === 'event-watch') return { calendarBackend: () => backend } as T
        if (capabilityId === 'intelligence') {
          return {
            sourceProfileStore: { resolveProfile: async (sourceId: string) => ({ enabled: sourceId === 'policy-path-market' ? state.policyEnabled : false }) },
            listMetricEvents: () => []
          } as T
        }
        if (capabilityId === 'market-watch') return { queryMacroMarketSnapshot: () => undefined } as T
        return undefined
      }
    }
  }
  return { ports, state }
}

describe('macro-research unified runtime', () => {
  it('registers rates snapshot and policy path IPC and arms/drops the policy-path schedule with the source switch', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'macro-research-runtime-'))
    tempDirs.push(dataDir)
    const jobRuntime = fakeJobRuntime()
    const methods: string[] = []
    const { ports, state } = createFixture(dataDir, jobRuntime, methods)
    const lifecycle = configureMacroResearchRuntime(ports)
    expect(lifecycle).toBeDefined()
    await lifecycle?.start()
    expect(methods).toContain('intelligence.macro.ratesSnapshot.query')
    expect(methods).toContain('intelligence.macro.policyPath.read')
    expect(methods).toContain('marketAnalysis.getManualMacroState')
    expect(methods).toContain('marketAnalysis.startManualMacroRead')
    expect(methods).toContain('marketAnalysis.pushManualMacroConclusion')
    const jobId = 'market-intelligence.collect-policy-path'
    await vi.waitFor(() => expect(jobRuntime.scheduled.has(jobId)).toBe(true))

    state.policyEnabled = false
    await macroResearchSyncPolicyPathSchedules()
    await vi.waitFor(() => expect(jobRuntime.scheduled.has(jobId)).toBe(false))

    state.policyEnabled = true
    await macroResearchSyncPolicyPathSchedules()
    await vi.waitFor(() => expect(jobRuntime.scheduled.has(jobId)).toBe(true))
  })
})
