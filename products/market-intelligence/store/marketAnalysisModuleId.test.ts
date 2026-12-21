import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import type { AnalysisRun, EvidenceSnapshot, EventGroup } from '@capabilities/briefing/browser'
import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { createAnalysisRunService } from '../analysis-runtime/analysisLines'
import { createMarketAnalysisRepository, type MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { fromRun, type StoredRow } from '@platform/ai/analysis-run/store/records'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'

/**
 * `module_id`（徽记来源）的判据，四象：
 * 1. 信号键的运行把模块段写进列；
 * 2. 非信号触发（盘口 / 手动 / 日历 / 条目）写 null，而不是缺席；
 * 3. 键里的模块段与写入值分叉即拒（`analysis-module-id-mismatch`）；
 * 4. 上一版安装的库（没有这一列）重开后列被补上，旧行读成 absent——不是 null。
 *
 * 夹具照 `analysisLineRegistry.test.ts`：真 repository → `appendEventGroup` → `appendSnapshot`
 * （`buildAnalysisSnapshotHash`）→ `createAnalysisRunService().enqueue()`。手搓 shape 过不了快照校验。
 */
const asOf = '2026-09-25T08:30:00.000Z'
const itemId = 'item-rss:guid:news-1'

const group: EventGroup = {
  id: 'mi-eg-1', schemaVersion: 1, status: 'monitoring', groupType: 'macro', mergeKey: 'US.CPI|mi-eg-1',
  firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-09-25T09:00:00.000Z',
  eventRefs: [itemId], triggerCount: 1, reviewCount: 0, currentSummaryId: null,
  supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
}

function snapshot(): EvidenceSnapshot {
  const facts = [{
    factId: 'fact-A', domain: 'macro' as const, subject: 'US CPI', metric: 'actual', value: '3.2', unit: 'percent',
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
  input: Readonly<{ id: string; triggerKey: string; moduleId?: ModuleSignalModuleId | null }>
): AnalysisRun {
  const service = createAnalysisRunService({ repository, now: () => asOf, idFactory: () => input.id })
  return service.enqueue({
    analysisKind: 'market', eventGroupId: group.id, snapshotId: snapshot().id, snapshotHash: snapshot().snapshotHash,
    analysisPhase: 'initial', triggerKey: input.triggerKey,
    ...(input.moduleId === undefined ? {} : { moduleId: input.moduleId })
  }).run
}

it('writes the module of a signal run into module_id', () => {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    seed(repository)
    const run = enqueue(repository, { id: 'mi-ar-signal', triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' })

    // 写进去的是那一批信号的模块，不是键里随便一段。
    expect(repository.getRun(run.id)?.moduleId).toBe('market-state')
    expect(repository.records.listRuns({ analysisKind: 'market' })[0]?.moduleId).toBe('market-state')
  } finally {
    repository.close()
  }
})

it('writes null for every non-signal trigger instead of leaving the column absent', () => {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    seed(repository)
    const manual = enqueue(repository, { id: 'mi-ar-manual', triggerKey: 'manual.refresh' })
    const schedule = enqueue(repository, { id: 'mi-ar-schedule', triggerKey: 'schedule.session-1' })
    const calendar = enqueue(repository, { id: 'mi-ar-calendar', triggerKey: 'calendar.refresh' })

    // 新行「没有模块归属」是 null；absent 只属于上一版写下的行，两者不能混。
    for (const run of [manual, schedule, calendar]) {
      const stored = repository.getRun(run.id)
      expect(stored).toBeDefined()
      expect(stored?.moduleId).toBeNull()
      expect(Object.prototype.hasOwnProperty.call(stored, 'moduleId')).toBe(true)
    }
  } finally {
    repository.close()
  }
})

it('refuses a module that disagrees with the signal key', () => {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    seed(repository)
    expect(() => enqueue(repository, { id: 'mi-ar-forked', triggerKey: 'signal.market-state.sharp-move', moduleId: 'funding-rate' }))
      .toThrow('analysis-module-id-mismatch')
    // 信号键缺模块段同样是分叉：键说了一个模块，行上一个都没有。
    expect(() => enqueue(repository, { id: 'mi-ar-blank', triggerKey: 'signal.market-state.sharp-move' }))
      .toThrow('analysis-module-id-mismatch')
  } finally {
    repository.close()
  }
})

it('adds the column to a database written before it existed and never invents a module for its rows', () => {
  const directory = mkdtempSync(join(tmpdir(), 'mi-analysis-module-id-'))
  const filePath = join(directory, 'analysis.sqlite')
  let marketId = ''
  let preserved: Record<string, unknown> = {}
  let columnless: StoredRow = {}
  try {
    const first = createMarketAnalysisSqlite(filePath)
    const repository = createMarketAnalysisRepository({ storage: first })
    try {
      seed(repository)
      // 上一版安装里的一条信号运行：键里有模块段，行上没有这一列——它当时确实不知道模块。
      marketId = enqueue(repository, { id: 'mi-ar-old', triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' }).id
      preserved = first.database.prepare('select status, queued_at from mi_analysis_runs where id = ?').get(marketId) as Record<string, unknown>
      first.database.exec('alter table mi_analysis_runs drop column module_id')
      expect((first.database.prepare('pragma table_info(mi_analysis_runs)').all() as Record<string, unknown>[]).map(row => String(row.name)))
        .not.toContain('module_id')
      // 真实的「列不存在」行：读侧把它读成缺席（字段不出现），不是 null。
      columnless = first.database.prepare('select * from mi_analysis_runs where id = ?').get(marketId) as StoredRow
      expect(Object.prototype.hasOwnProperty.call(columnless, 'module_id')).toBe(false)
      expect(Object.prototype.hasOwnProperty.call(fromRun(columnless), 'moduleId')).toBe(false)
    } finally {
      repository.close()
      first.close()
    }

    const reopenedSqlite = createMarketAnalysisSqlite(filePath)
    const reopened = createMarketAnalysisRepository({ storage: reopenedSqlite })
    try {
      const columns = (reopenedSqlite.database.prepare('pragma table_info(mi_analysis_runs)').all() as Record<string, unknown>[]).map(row => String(row.name))
      expect(columns).toContain('module_id')
      // 老库能读：列补上、行还在、状态与时间原样。
      const old = reopened.getRun(marketId)
      expect(old).toBeDefined()
      expect(reopenedSqlite.database.prepare('select status, queued_at from mi_analysis_runs where id = ?').get(marketId)).toEqual(preserved)
      // 不回填、不猜：键里明明写着 market-state，也不许从键反推回这一列——那一行是「不知道」。
      expect(reopenedSqlite.database.prepare('select module_id from mi_analysis_runs where id = ?').get(marketId)).toEqual({ module_id: null })
      expect(old?.moduleId).toBeNull()
      // 新行照旧写 null（present），与上一版的行不混。
      const fresh = enqueue(reopened, { id: 'mi-ar-fresh', triggerKey: 'manual.refresh' })
      expect(reopened.getRun(fresh.id)?.moduleId).toBeNull()
    } finally {
      reopened.close()
      reopenedSqlite.close()
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
