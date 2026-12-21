import { sourceServices } from '@capabilities/data-sources'
const { createSourceProfileStore } = sourceServices
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createIntelligencePipeline } from '../../../../../tools/test-setup/intelligencePipelineTestSupport'
import {createInMemoryProfileStorage } from '@capabilities/data-sources'
import {createIntelligenceRuntimeStateJsonStorage, readIntelligenceRuntimeStateSync } from '@capabilities/data-sources'
import {createIntelligenceRuntimeStateHistoryJsonStorage, readIntelligenceRuntimeStateHistorySync } from '@capabilities/data-sources'

describe('intelligenceRuntimeStateStorage', () => {
  it('persists collection health across reloads', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'intelligence-runtime-state-'))
    const filePath = join(dir, 'intelligence-runtime-state.json')
    const historyPath = join(dir, 'intelligence-runtime-state-history.json')
    const profileStore = createSourceProfileStore(createInMemoryProfileStorage())
    const runtimeStateStorage = createIntelligenceRuntimeStateJsonStorage(filePath)
    const runtimeStateHistoryStorage = createIntelligenceRuntimeStateHistoryJsonStorage(historyPath)

    try {
      const pipeline = createIntelligencePipeline({
        profileStore,
        runtimeStateStorage,
        runtimeStateHistoryStorage
      })

      await pipeline.collectSource({
        sourceId: 'coindesk-rss',
        runId: 'run-1',
        fixtureText: await readFile(join(__dirname, '../../../../../capabilities/data-sources/adapters/fixtures/rss-sample.xml'), 'utf8')
      })

      const health = pipeline.getHealth('coindesk-rss')
      expect(health).toBeDefined()
      expect(health?.lastSuccessAt).toBeTruthy()

      const historyAfterCollect = readIntelligenceRuntimeStateHistorySync(historyPath)
      expect(historyAfterCollect.some((entry) => entry.resourceId === 'coindesk-rss')).toBe(true)

      const reloaded = createIntelligencePipeline({
        profileStore,
        runtimeStateSnapshot: readIntelligenceRuntimeStateSync(filePath),
        runtimeStateStorage,
        runtimeStateHistorySnapshot: readIntelligenceRuntimeStateHistorySync(historyPath),
        runtimeStateHistoryStorage
      })

      const reloadedHealth = reloaded.getHealth('coindesk-rss')
      expect(reloadedHealth).toBeDefined()
      expect(reloadedHealth?.lastSuccessAt).toBeTruthy()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
