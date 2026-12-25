import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createBloggerMetricsStore, type BloggerMetricsStore } from '../store/bloggerMetricsStore'
import { createMonkeyHandoffStore } from '../store/monkeyHandoffStore'
import { createMonkeyLeadJudgmentStore } from '../store/monkeyLeadJudgmentStore'
import { createMonkeyPostValueStore, type MonkeyPostValueRecord } from '../store/monkeyPostValueStore'
import { cleanupBloggerValueDrop } from './bloggerValueCleanup'

const NOW = '2026-12-25T00:00:00.000Z'
const POSTED = '2026-12-24T22:00:00.000Z'
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function observation() {
  return {
    postKey: 'x-post:100', postId: '100', handle: 'EmberCN',
    url: 'https://x.com/EmberCN/status/100', postedAt: POSTED,
    observedAt: '2026-12-24T23:00:00.000Z', source: 'media' as const,
    counts: { views: 100, likes: 2 }
  }
}

function harness(overrides: Readonly<{ metricsStore?: BloggerMetricsStore | null }> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'blogger-value-cleanup-metrics-'))
  dirs.push(dataDir)
  const valueStore = createMonkeyPostValueStore(':memory:')
  const metricsStore = overrides.metricsStore === undefined
    ? createBloggerMetricsStore(':memory:')
    : overrides.metricsStore === null ? undefined : overrides.metricsStore
  valueStore.recordVerdict({
    postKey: 'x-post:100', postId: '100', verdict: 'drop', contentSig: 'sig',
    judgedAt: NOW, cleanupState: 'pending', now: NOW
  })
  const verdict = valueStore.getVerdict('x-post:100')!
  const deps = {
    now: () => NOW,
    dataDir,
    valueStore,
    readRawRecord: () => undefined,
    findCurrentRawRecord: () => undefined,
    readPayloadBody: () => ({ state: 'missing' as const }),
    rawRemoval: {},
    derivedPurge: {},
    leadJudgmentStore: createMonkeyLeadJudgmentStore(':memory:'),
    handoffStore: createMonkeyHandoffStore(':memory:', { now: () => NOW }),
    ...(metricsStore === undefined ? {} : { metricsStore }),
    log: vi.fn()
  }
  return { dataDir, valueStore, metricsStore, verdict, deps }
}

describe('drop 清理纳入计数指标库', () => {
  it('backup includes samples + latest, deletes them, audits metrics-deleted, and rescan clears re-collected samples', async () => {
    const h = harness()
    h.metricsStore!.recordObservation(observation())
    const result = await cleanupBloggerValueDrop(h.deps, h.verdict, { batchId: 'batch-1' })
    expect(result).toEqual({ state: 'done', removed: true })
    expect(h.metricsStore!.latestByPostKeys(['x-post:100']).size).toBe(0)
    expect(h.metricsStore!.samplesForPost('x-post:100')).toEqual([])
    const done = h.valueStore.getVerdict('x-post:100')!
    expect(done.cleanupState).toBe('done')
    const backupRef = done.backupRef!
    expect(existsSync(join(h.dataDir, backupRef))).toBe(true)
    const backup = JSON.parse(readFileSync(join(h.dataDir, backupRef), 'utf8')) as Record<string, unknown>
    expect((backup.metricSamples as unknown[]).length).toBe(1)
    expect(backup.latestMetrics).toMatchObject({ postKey: 'x-post:100', counts: { views: 100, likes: 2 } })
    const audit = h.valueStore.listAudit({ postKey: 'x-post:100' })
    expect(audit.find((entry) => entry.action === 'metrics-deleted')?.detail).toEqual({ samples: 1, latest: 1 })
    expect(audit.find((entry) => entry.action === 'cleanup-completed')?.detail).toMatchObject({
      metricsSamples: 1, metricsLatest: 1
    })

    // done 后同帖重采再写样本 → 复扫清掉重采样本并记审计。
    h.metricsStore!.recordObservation({ ...observation(), observedAt: '2026-12-24T23:10:00.000Z' })
    const rescan = await cleanupBloggerValueDrop(h.deps, done, { batchId: 'batch-2', rescan: true })
    expect(rescan).toEqual({ state: 'done', removed: true })
    expect(h.metricsStore!.samplesForPost('x-post:100')).toEqual([])
    expect(h.metricsStore!.latestByPostKeys(['x-post:100']).size).toBe(0)
    expect(h.valueStore.listAudit({ postKey: 'x-post:100' })
      .filter((entry) => entry.action === 'metrics-deleted').length).toBe(2)
  })

  it('keep verdict leaves metrics untouched', async () => {
    const h = harness()
    const keep: MonkeyPostValueRecord = { ...h.verdict, verdict: 'keep' }
    h.metricsStore!.recordObservation(observation())
    expect(await cleanupBloggerValueDrop(h.deps, keep, { batchId: 'batch-1' })).toEqual({ state: 'done', removed: false })
    expect(h.metricsStore!.latestByPostKeys(['x-post:100']).size).toBe(1)
    expect(h.metricsStore!.samplesForPost('x-post:100')).toHaveLength(1)
  })

  it('metrics read/delete errors or missing store keep cleanup pending (not done / not "no samples")', async () => {
    const base = createBloggerMetricsStore(':memory:')
    const readFail: BloggerMetricsStore = {
      ...base,
      latestByPostKeys: () => { throw new Error('metrics read failed') }
    }
    const readHarness = harness({ metricsStore: readFail })
    readHarness.metricsStore!.recordObservation(observation())
    expect(await cleanupBloggerValueDrop(readHarness.deps, readHarness.verdict, { batchId: 'batch-1' }))
      .toEqual({ state: 'pending', reason: 'metrics read failed' })
    expect(readHarness.valueStore.getVerdict('x-post:100')?.cleanupState).toBe('pending')

    const deleteFail: BloggerMetricsStore = {
      ...base,
      deletePostMetrics: () => { throw new Error('metrics delete failed') }
    }
    const deleteHarness = harness({ metricsStore: deleteFail })
    deleteHarness.metricsStore!.recordObservation(observation())
    expect(await cleanupBloggerValueDrop(deleteHarness.deps, deleteHarness.verdict, { batchId: 'batch-1' }))
      .toEqual({ state: 'pending', reason: 'metrics delete failed' })
    expect(deleteHarness.valueStore.getVerdict('x-post:100')?.cleanupState).toBe('pending')

    const missing = harness({ metricsStore: null })
    expect(await cleanupBloggerValueDrop(missing.deps, missing.verdict, { batchId: 'batch-1' }))
      .toEqual({ state: 'pending', reason: 'metrics-store-unavailable' })
    expect(missing.valueStore.getVerdict('x-post:100')?.cleanupState).toBe('pending')
  })
})
