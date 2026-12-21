import { afterEach, describe, expect, it } from 'vitest'

import {
  configureAnalysisContextQueryHandler,
  configureCurrentCapabilityQueryDispatch,
  createCapabilityQueryDispatch,
  queryAnalysisContext,
  registerCapabilityQuerySignalProducer,
  resetCapabilityQuerySignalProducersForTests
} from './capabilityQueryDispatch'

const lookup = (entries: Record<string, unknown>) => ({
  get: <T,>(capabilityId: string) => entries[capabilityId] as T | undefined
})

afterEach(() => {
  configureCurrentCapabilityQueryDispatch(undefined)
  configureAnalysisContextQueryHandler(undefined)
  resetCapabilityQuerySignalProducersForTests()
})

describe('capability query dispatch', () => {
  it('routes source health to the intelligence read port', async () => {
    const dispatch = createCapabilityQueryDispatch(lookup({
      intelligence: { getSourceHealth: async (input: { asOf: string }) => ({ state: 'available', asOf: input.asOf }) }
    }))
    await expect(dispatch.getSourceHealth({ asOf: '2026-12-22T00:00:00.000Z' }))
      .resolves.toMatchObject({ state: 'available' })
  })

  it('merges registered signal producers with read-port signals', async () => {
    const dispatch = createCapabilityQueryDispatch(lookup({
      'market-watch': { queryModuleSignals: async () => [{ signal: { dedupeKey: 'market' }, window: {} }] }
    }))
    registerCapabilityQuerySignalProducer('intelligence', { query: async () => [{ signal: { dedupeKey: 'news' }, window: {} }] })
    const entries = await dispatch.queryModuleSignals({ asOf: '2026-12-22T00:00:00.000Z' }) as readonly { signal: { dedupeKey: string } }[]
    expect(entries.map(entry => entry.signal.dedupeKey).sort()).toEqual(['market', 'news'])
  })

  it('assembles module signal read from signals and the analysis repository', async () => {
    const dispatch = createCapabilityQueryDispatch(lookup({}), {
      analysisRepository: {
        listLatestSignalLedgerStates: () => [],
        getRunsByIds: () => ({})
      } as never
    })
    await expect(dispatch.queryModuleSignalRead({ asOf: '2026-12-22T00:00:00.000Z' }))
      .resolves.toMatchObject({ state: 'available', signals: [] })
  })

  it('only answers context queries when both handler and current dispatch are configured', async () => {
    await expect(queryAnalysisContext({ asOf: '2026-12-22T00:00:00.000Z' }))
      .resolves.toMatchObject({ state: 'unavailable', errorCode: 'market-analysis-context-query-unavailable' })
    configureCurrentCapabilityQueryDispatch(createCapabilityQueryDispatch(lookup({})))
    configureAnalysisContextQueryHandler(async () => ({ state: 'available' }))
    await expect(queryAnalysisContext({ asOf: '2026-12-22T00:00:00.000Z' })).resolves.toMatchObject({ state: 'available' })
  })
})
