import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { JobRuntime } from '@platform/jobs'
import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'

import { FUNDS_LEDGER_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'
import { fundsLedgerReadPorts } from '../public-query/capitalConditionsReadPorts'
import {
  createCapitalConditionsCurrentStateStore,
  createCapitalConditionsStateJsonStorage
} from '../capital-conditions/stablecoinCapitalCurrentStateStore'
import { configureFundsLedgerRuntime } from './configureFundsLedgerRuntime'

const PRODUCT_ID = 'market-intelligence'
const VERIFIED_AT = '2026-12-20T00:00:00.000Z'
const AS_OF = '2026-12-20T01:00:00.000Z'

const SNAPSHOT = {
  coreCurrentUsd: 310,
  change1dUsd: 10,
  change1dPercent: 10 / 300 * 100,
  change7dUsd: 10,
  change7dPercent: 10 / 300 * 100,
  change30dUsd: 30,
  change30dPercent: 30 / 280 * 100
} as const

const jobRuntime = { listSchedules: () => [] } as unknown as JobRuntime

function fakePlatformFetch(payloads: { stablecoins: unknown; history: unknown }): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    const payload = url.endsWith('/stablecoincharts/all')
      ? payloads.history
      : url.endsWith('/stablecoins') ? payloads.stablecoins : undefined
    if (payload === undefined) {
      return new Response('null', { status: 404, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })
  }) as unknown as typeof fetch
}

function captureIpc() {
  const handlers = new Map<string, (payload: unknown) => unknown>()
  return {
    handlers,
    ipc: {
      register: (productId: string, method: string, handler: (payload: unknown) => unknown) => {
        handlers.set(`${productId}:${method}`, handler)
      },
      emit: (_channel: string, _payload: unknown) => {}
    }
  }
}

function readPortsWithProfiles(profile: (sourceId: string) => Promise<Readonly<{ enabled: boolean }>>) {
  return createCapabilityReadPortLookup([
    { capabilityId: 'funds-ledger', readPorts: fundsLedgerReadPorts },
    { capabilityId: 'data-sources', readPorts: { crossAssetProfiles: { resolveProfile: profile } } }
  ])
}

function validStablecoinPayload() {
  const asset = (id: string, symbol: string) => ({
    id,
    symbol,
    pegType: 'peggedUSD',
    pegMechanism: 'fiat-backed',
    circulating: { peggedUSD: 200 },
    circulatingPrevDay: { peggedUSD: 190 },
    circulatingPrevWeek: { peggedUSD: 190 },
    circulatingPrevMonth: { peggedUSD: 180 }
  })
  return { peggedAssets: [asset('1', 'USDT'), asset('2', 'USDC')] }
}

/** 逐日序列：固定在过去的 60 天（覆盖 1/7/30 日全部窗口），不随运行日期变化。 */
function historyPayload(): unknown {
  const baseUtcMs = Date.UTC(2025, 0, 1)
  return Array.from({ length: 60 }, (_, index) => {
    const dayMs = baseUtcMs + index * 86_400_000
    const total = 100 + index
    return {
      date: String(dayMs / 1_000),
      totalCirculating: { peggedUSD: total },
      totalCirculatingUSD: { peggedUSD: total }
    }
  })
}

async function writeCurrentState(dataDir: string): Promise<void> {
  const store = createCapitalConditionsCurrentStateStore({
    storage: createCapitalConditionsStateJsonStorage(join(dataDir, 'capital-conditions-state.json'))
  })
  await expect(store.recordSuccess({ snapshot: SNAPSHOT, verifiedAt: VERIFIED_AT }))
    .resolves.toEqual({ state: 'updated' })
}

const directories: string[] = []
async function tempDir(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'funds-ledger-runtime-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  configureFundsLedgerRuntime(undefined)
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true })
  }
})

describe('configureFundsLedgerRuntime read-port binding', () => {
  it('binds the capital-conditions read port and registered IPC to the data directory state', async () => {
    const directory = await tempDir()
    await writeCurrentState(directory)
    const ipc = captureIpc()
    configureFundsLedgerRuntime({
      productId: PRODUCT_ID,
      now: () => AS_OF,
      readPorts: readPortsWithProfiles(async () => ({ enabled: true })),
      dataDir: directory,
      platformFetch: fakePlatformFetch({ stablecoins: validStablecoinPayload(), history: historyPayload() }),
      jobRuntime,
      ipc: ipc.ipc
    })

    await expect(fundsLedgerReadPorts.queryCapitalConditionsSnapshot({ asOf: AS_OF })).resolves.toMatchObject({
      state: 'available',
      coreStablecoins: { currentUsd: 310, verifiedAt: VERIFIED_AT },
      etf: { state: 'unavailable' }
    })

    const handler = ipc.handlers.get(`${PRODUCT_ID}:${FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot}`)
    expect(handler).toBeDefined()
    await expect(handler!({ asOf: AS_OF })).resolves.toMatchObject({
      state: 'available',
      asOf: AS_OF,
      coreStablecoins: { currentUsd: 310, verifiedAt: VERIFIED_AT }
    })
  })

  it('shares the source-refresh stores with the read port so a refresh is visible to the next query', async () => {
    const directory = await tempDir()
    const ipc = captureIpc()
    configureFundsLedgerRuntime({
      productId: PRODUCT_ID,
      now: () => AS_OF,
      readPorts: readPortsWithProfiles(async sourceId => ({ enabled: sourceId === 'defillama-stablecoins' })),
      dataDir: directory,
      platformFetch: fakePlatformFetch({
        stablecoins: validStablecoinPayload(),
        history: historyPayload()
      }),
      jobRuntime,
      ipc: ipc.ipc
    })

    // 第一次查询把查询侧 store 的空状态缓存起来；若刷新与查询各建一份 store，下一次查询仍会读到空。
    await expect(fundsLedgerReadPorts.queryCapitalConditionsSnapshot({ asOf: AS_OF }))
      .resolves.toMatchObject({ state: 'empty' })

    const refresh = fundsLedgerReadPorts.sourceRefresh?.capitalConditions
    expect(refresh).toBeDefined()
    await expect(refresh!.refresh()).resolves.toMatchObject({ state: 'updated' })

    const asOf = new Date(Date.now() + 1_000).toISOString()
    await expect(fundsLedgerReadPorts.queryCapitalConditionsSnapshot({ asOf })).resolves.toMatchObject({
      state: 'available',
      coreStablecoins: { currentUsd: 159 }
    })
    const handler = ipc.handlers.get(`${PRODUCT_ID}:${FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot}`)
    await expect(handler!({ asOf })).resolves.toMatchObject({
      state: 'available',
      coreStablecoins: { currentUsd: 159 }
    })
  })

  it('stays unavailable when the stablecoin source is disabled or the data-sources port is missing', async () => {
    const directory = await tempDir()
    await writeCurrentState(directory)
    const resolveProfile = vi.fn(async (sourceId: string) => ({ enabled: false, sourceId }))

    configureFundsLedgerRuntime({
      productId: PRODUCT_ID,
      now: () => AS_OF,
      readPorts: readPortsWithProfiles(resolveProfile),
      dataDir: directory,
      platformFetch: fakePlatformFetch({ stablecoins: validStablecoinPayload(), history: historyPayload() }),
      jobRuntime
    })
    await expect(fundsLedgerReadPorts.queryCapitalConditionsSnapshot({ asOf: AS_OF })).resolves.toMatchObject({
      state: 'unavailable',
      failureCode: 'capital-conditions-query-unavailable'
    })
    expect(resolveProfile).toHaveBeenCalledWith('defillama-stablecoins')

    configureFundsLedgerRuntime({
      productId: PRODUCT_ID,
      now: () => AS_OF,
      readPorts: createCapabilityReadPortLookup([{ capabilityId: 'funds-ledger', readPorts: fundsLedgerReadPorts }]),
      dataDir: directory,
      platformFetch: fakePlatformFetch({ stablecoins: validStablecoinPayload(), history: historyPayload() }),
      jobRuntime
    })
    await expect(fundsLedgerReadPorts.queryCapitalConditionsSnapshot({ asOf: AS_OF })).resolves.toMatchObject({
      state: 'unavailable',
      failureCode: 'capital-conditions-query-unavailable'
    })
  })
})
