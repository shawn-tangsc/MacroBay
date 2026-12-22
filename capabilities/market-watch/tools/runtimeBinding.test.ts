import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { configureMarketWatchRuntime } from '../analysis/marketStateSnapshot'
import { unifiedRuntimePorts } from '../analysis/__fixtures__/unifiedRuntimePorts'
import { handleGetCrossAssetSnapshot } from './crossAssetSnapshotTool'
import { handleGetDashboardFeedStatus } from './dashboardFeedStatusTool'
import { handleGetMarketDivergence } from './marketDivergenceTool'
import { handleGetMacroMarketSnapshot } from './macroMarketSnapshotTool'
import { handleGetPriceCandles } from './priceCandlesTool'

vi.mock('electron', () => ({ net: { fetch: () => Promise.reject(new Error('offline-in-test')) } }))

const AS_OF = '2026-12-21T00:00:00.000Z'
const tempDirs: string[] = []

afterEach(() => {
  configureMarketWatchRuntime(undefined)
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('market-watch tool runtime binding', () => {
  it('binds the divergence tool to the configured runtime read ports', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mw-tool-runtime-'))
    tempDirs.push(dataDir)
    configureMarketWatchRuntime(unifiedRuntimePorts({ dataDir, asOf: AS_OF }))

    await expect(handleGetMarketDivergence({ asOf: AS_OF })).resolves.toMatchObject({
      state: 'unavailable',
      failureCode: 'market-divergence-query-unavailable',
      reason: 'all-legs-missing'
    })
  })

  it('clears the tool binding when the runtime is reset', async () => {
    configureMarketWatchRuntime(undefined)
    const result = await handleGetMarketDivergence({ asOf: AS_OF }) as Record<string, unknown>
    expect(result).toMatchObject({
      state: 'unavailable',
      failureCode: 'market-divergence-query-unavailable',
      asOf: AS_OF
    })
    expect(result.reason).toBeUndefined()
  })
})

describe('market-watch unified runtime tool binding', () => {
  it('binds price candles and cross-asset snapshot readers from unified ports', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'market-watch-tools-'))
    tempDirs.push(dataDir)
    configureMarketWatchRuntime(unifiedRuntimePorts({ dataDir, asOf: AS_OF }))

    const candles = await handleGetPriceCandles({
      symbol: 'QQQ',
      interval: '1d',
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-10T00:00:00.000Z'
    }) as Record<string, unknown>
    expect(candles.state).not.toBe('not-wired')
    expect(candles.failureCode).toBe('source-disabled')

    const snapshot = await handleGetCrossAssetSnapshot({ range: '1h' }) as Record<string, unknown>
    expect(snapshot.reason).not.toBe('not-wired')
    expect(snapshot.interface).toMatchObject({ state: expect.not.stringMatching(/^unknown$/) })
  })

  it('binds the dashboard feed status tool and reads source health from the intelligence read port', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'market-watch-feed-status-'))
    tempDirs.push(dataDir)
    const getSourceHealth = vi.fn(async () => ({
      data: {
        sources: [
          { sourceId: 'fred-rates-liquidity', latestSuccessAt: '2026-12-20T12:00:00.000Z', latestFailureAt: '2026-12-19T12:00:00.000Z' }
        ]
      },
      evidenceRefs: []
    }))
    configureMarketWatchRuntime(unifiedRuntimePorts({
      dataDir,
      asOf: AS_OF,
      readPorts: capabilityId => capabilityId === 'intelligence' ? { getSourceHealth } : undefined
    }))

    const result = await handleGetDashboardFeedStatus() as {
      state: string
      feeds: readonly { sourceId: string; lastSuccessAtMs?: number }[]
    }
    expect(result.state).toBe('available')
    expect(getSourceHealth).toHaveBeenCalledTimes(1)
    expect(getSourceHealth).toHaveBeenCalledWith({ asOf: AS_OF })
    expect(result.feeds.find(feed => feed.sourceId === 'fred-rates-liquidity')?.lastSuccessAtMs)
      .toBe(Date.parse('2026-12-20T12:00:00.000Z'))
    expect(await handleGetDashboardFeedStatus()).not.toMatchObject({ state: 'unavailable' })
  })

  it('binds the macro market snapshot tool from its self-built runtime', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'market-watch-macro-tool-'))
    tempDirs.push(dataDir)
    configureMarketWatchRuntime(unifiedRuntimePorts({ dataDir, asOf: AS_OF }))

    await expect(handleGetMacroMarketSnapshot()).resolves.toMatchObject({
      state: 'empty',
      readings: []
    })
    configureMarketWatchRuntime(undefined)
    await expect(handleGetMacroMarketSnapshot()).resolves.toEqual({ state: 'unavailable' })
  })
})
