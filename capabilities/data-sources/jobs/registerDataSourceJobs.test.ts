import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { JobContext, JobHandler, JobRuntime } from '@platform/jobs'

import { INTELLIGENCE_COLLECT_SOURCE_JOB } from '../contracts/jobIds'
import { zeroXRouterSourcePolicy } from '../application/zeroXRouterSourcePolicy'
import {
  derivativesSourceRefresh,
  fundsLedgerSourceRefresh,
  type SourceRuntimeReadPortLookup
} from '../application/sourceRuntimeReadPorts'
import { registerDataSourceSourceJobs } from './registerDataSourceJobs'

const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function lookupOf(ports: Record<string, unknown>): SourceRuntimeReadPortLookup {
  return () => ({
    get: <T,>(capabilityId: string): T | undefined => ports[capabilityId] as T | undefined
  })
}

function captureJobRuntime() {
  const handlers = new Map<string, JobHandler>()
  return {
    handlers,
    runtime: {
      registerHandler(handlerId: string, handler: JobHandler) { handlers.set(handlerId, handler) },
      setSchedule: () => undefined,
      removeSchedule: () => undefined,
      listSchedules: () => [],
      enqueueDefinition: async () => ({ id: 'run-1' })
    } as unknown as JobRuntime
  }
}

function createContext(jobRunId: string): JobContext {
  return {
    jobRunId,
    signal: new AbortController().signal,
    log: vi.fn(async () => undefined),
    progress: vi.fn(async () => undefined)
  }
}

describe('data-sources source refresh read ports', () => {
  it('reads the funds-ledger refresh port from the nested sourceRefresh object', () => {
    const sourceRefresh = {
      capitalConditions: { refresh: vi.fn(async () => ({ state: 'updated' as const })) },
      etfFlowHistory: { refresh: vi.fn(async () => ({ state: 'updated' as const })) }
    }
    const lookup = lookupOf({
      'funds-ledger': { queryCapitalConditionsSnapshot: vi.fn(), sourceRefresh }
    })

    expect(fundsLedgerSourceRefresh(lookup)).toBe(sourceRefresh)
    expect(fundsLedgerSourceRefresh(lookup)?.capitalConditions).toBe(sourceRefresh.capitalConditions)
    expect(fundsLedgerSourceRefresh(lookup)?.etfFlowHistory).toBe(sourceRefresh.etfFlowHistory)
  })

  it('reads the derivatives refresh port from the nested sourceRefresh object', () => {
    const sourceRefresh = {
      fundingRateHistory: { refresh: vi.fn(async () => ({ state: 'updated' as const })) },
      openInterest: { refresh: vi.fn(async () => ({ state: 'updated' as const })) }
    }
    const lookup = lookupOf({
      derivatives: { funding: {}, sourceRefresh }
    })

    expect(derivativesSourceRefresh(lookup)).toBe(sourceRefresh)
    expect(derivativesSourceRefresh(lookup)?.fundingRateHistory).toBe(sourceRefresh.fundingRateHistory)
    expect(derivativesSourceRefresh(lookup)?.openInterest).toBe(sourceRefresh.openInterest)
  })

  it('wires collect jobs through the nested refresh ports so each collector calls refresh', async () => {
    const capitalRefresh = vi.fn(async () => ({ state: 'updated' as const }))
    const etfRefresh = vi.fn(async () => ({ state: 'updated' as const }))
    const fundingRefresh = vi.fn(async () => ({ state: 'updated' as const }))
    const openInterestRefresh = vi.fn(async () => ({ state: 'updated' as const }))
    const lookup = lookupOf({
      'funds-ledger': {
        queryCapitalConditionsSnapshot: vi.fn(),
        sourceRefresh: {
          capitalConditions: {
            refresh: capitalRefresh,
            describeRefresh: () => ({ level: 'info' as const, message: 'Stablecoin refresh: state=updated.' })
          },
          etfFlowHistory: { refresh: etfRefresh }
        }
      },
      derivatives: {
        funding: {},
        sourceRefresh: {
          fundingRateHistory: { refresh: fundingRefresh },
          openInterest: { refresh: openInterestRefresh }
        }
      }
    })
    const dataDir = mkdtempSync(join(tmpdir(), 'data-sources-refresh-'))
    directories.push(dataDir)
    const { handlers, runtime } = captureJobRuntime()
    registerDataSourceSourceJobs({
      dataDir,
      archiveBaseDir: join(dataDir, 'intelligence-archive'),
      jobRuntime: runtime,
      lookup
    })
    const collect = handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)
    expect(collect).toBeDefined()

    await collect!({ sourceId: 'defillama-stablecoins' }, createContext('capital-run'))
    expect(capitalRefresh).toHaveBeenCalledTimes(1)

    await collect!({ sourceId: zeroXRouterSourcePolicy.sourceId }, createContext('etf-run'))
    expect(etfRefresh).toHaveBeenCalledTimes(1)

    await collect!({ sourceId: 'binance-futures-positioning' }, createContext('derivatives-run'))
    expect(fundingRefresh).toHaveBeenCalledTimes(1)
    expect(openInterestRefresh).toHaveBeenCalledTimes(1)
  })
})
