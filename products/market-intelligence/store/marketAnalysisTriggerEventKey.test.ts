import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import type { AnalysisRun, EvidenceSnapshot, EventGroup } from '@capabilities/briefing/browser'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { createAnalysisRunService } from '../analysis-runtime/analysisLines'
import { createMarketAnalysisRepository, type MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { fromRun, type StoredRow } from '@platform/ai/analysis-run/store/records'

/**
 * 运行行上的 `trigger_event_key`（R44 宏观档的身份）：可空、只追加、不回填。
 *
 * 三态与 `module_id` 同一套：列不存在＝上一版写下的行（确实不知道）、`null`＝新行但没有事件身份、
 * 有值＝这场发布的 eventKey。老库回归证明「读上一版写的行」不会读崩，也不从别的字段反推。
 */
const asOf = '2026-11-27T13:15:00.000Z'
const itemId = 'item-rss:guid:news-1'

const group: EventGroup = {
  id: 'mi-eg-1', schemaVersion: 1, status: 'monitoring', groupType: 'macro', mergeKey: 'signal|macro-calendar|2026-11-27',
  firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-11-27T14:00:00.000Z',
  eventRefs: [itemId], triggerCount: 1, reviewCount: 0, currentSummaryId: null,
  supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
}

function snapshot(): EvidenceSnapshot {
  const facts = [{
    factId: 'fact-A', domain: 'macro' as const, subject: 'US.CPI', metric: 'actual', value: '3.2', unit: 'percent',
    sourceId: 'source-fed', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const,
    confidence: 1, comparability: 'comparable' as const, evidenceRefId: 'ev-A'
  }]
  const evidenceRefs = [{
    evidenceRefId: 'ev-A', sourceId: 'source-fed', sourceLabel: '官方', itemId, occurredAt: asOf,
    publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf,
    excerptHash: createHash('sha256').update('ev-A').digest('hex')
  }]
  return {
    id: 'mi-es-1', schemaVersion: 1, eventGroupId: group.id, asOf, dataCutoff: asOf,
    snapshotHash: buildAnalysisSnapshotHash({ profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts, missingDomains: [], caveats: [], evidenceRefs }),
    profileId: 'crypto-market-analysis-v1', facts, missingDomains: [], caveats: [], evidenceRefs,
    sourceHealth: [{ sourceId: 'source-fed', status: 'healthy' as const, asOf }], createdAt: asOf,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
}

function seed(repository: MarketAnalysisRepository): void {
  repository.appendEventGroup(group)
  repository.appendSnapshot(snapshot())
}

function enqueue(
  repository: MarketAnalysisRepository,
  input: Readonly<{ id: string; moduleId?: 'macro-calendar' | null; triggerEventKey?: string | null }>
): AnalysisRun {
  const service = createAnalysisRunService({ repository, now: () => asOf, idFactory: () => input.id })
  return service.enqueue({
    analysisKind: 'market', eventGroupId: group.id, snapshotId: snapshot().id, snapshotHash: snapshot().snapshotHash,
    analysisPhase: 'initial', triggerKey: 'signal.macro-calendar.release-initial',
    moduleId: input.moduleId === undefined ? 'macro-calendar' : input.moduleId,
    ...(input.triggerEventKey === undefined ? {} : { triggerEventKey: input.triggerEventKey })
  }).run
}

it('writes the release event key of a calendar run into trigger_event_key', () => {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    seed(repository)
    const run = enqueue(repository, { id: 'mi-ar-release', triggerEventKey: 'US.CPI' })
    expect(repository.getRun(run.id)?.triggerEventKey).toBe('US.CPI')
  } finally {
    repository.close()
  }
})

it('writes null when a run has no release identity, instead of leaving the column absent', () => {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    seed(repository)
    const run = enqueue(repository, { id: 'mi-ar-plain' })
    const stored = repository.getRun(run.id)
    expect(stored?.triggerEventKey).toBeNull()
    expect(Object.prototype.hasOwnProperty.call(stored, 'triggerEventKey')).toBe(true)
  } finally {
    repository.close()
  }
})

it('adds the column to a database written before it existed and never invents an event', () => {
  const directory = mkdtempSync(join(tmpdir(), 'mi-analysis-trigger-event-key-'))
  const filePath = join(directory, 'analysis.sqlite')
  let releaseId = ''
  let preserved: Record<string, unknown> = {}
  let columnless: StoredRow = {}
  try {
    const first = createMarketAnalysisSqlite(filePath)
    const repository = createMarketAnalysisRepository({ storage: first })
    try {
      seed(repository)
      releaseId = enqueue(repository, { id: 'mi-ar-old', triggerEventKey: 'US.CPI' }).id
      preserved = first.database.prepare('select status, queued_at from mi_analysis_runs where id = ?').get(releaseId) as Record<string, unknown>
      first.database.exec('alter table mi_analysis_runs drop column trigger_event_key')
      expect((first.database.prepare('pragma table_info(mi_analysis_runs)').all() as Record<string, unknown>[]).map(row => String(row.name)))
        .not.toContain('trigger_event_key')
      // 「列不存在」的真实行：读成字段缺席，不是 null。
      columnless = first.database.prepare('select * from mi_analysis_runs where id = ?').get(releaseId) as StoredRow
      expect(Object.prototype.hasOwnProperty.call(fromRun(columnless), 'triggerEventKey')).toBe(false)
    } finally {
      repository.close()
      first.close()
    }

    const reopenedSqlite = createMarketAnalysisSqlite(filePath)
    const reopened = createMarketAnalysisRepository({ storage: reopenedSqlite })
    try {
      expect((reopenedSqlite.database.prepare('pragma table_info(mi_analysis_runs)').all() as Record<string, unknown>[]).map(row => String(row.name)))
        .toContain('trigger_event_key')
      // 不回填、不从 trigger_key 反推：那一行当年没记事件，就是不知道。
      expect(reopenedSqlite.database.prepare('select trigger_event_key from mi_analysis_runs where id = ?').get(releaseId)).toEqual({ trigger_event_key: null })
      expect(reopened.getRun(releaseId)?.triggerEventKey).toBeNull()
      expect(reopenedSqlite.database.prepare('select status, queued_at from mi_analysis_runs where id = ?').get(releaseId)).toEqual(preserved)
      // 新行照旧写 null（present），与上一版的行不混。
      const fresh = enqueue(reopened, { id: 'mi-ar-fresh' })
      expect(reopened.getRun(fresh.id)?.triggerEventKey).toBeNull()
    } finally {
      reopened.close()
      reopenedSqlite.close()
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
