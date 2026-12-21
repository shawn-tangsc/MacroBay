import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { configureMarketWatchRuntime } from '../analysis/marketStateSnapshot'
import { unifiedRuntimePorts } from '../analysis/__fixtures__/unifiedRuntimePorts'
import { handleGetMarketDivergence } from './marketDivergenceTool'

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
