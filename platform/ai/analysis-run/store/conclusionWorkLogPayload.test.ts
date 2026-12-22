import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import {
  WORK_LOG_ACTION_STATUS,
  WORK_LOG_ANALYSIS_SUMMARY_KEY,
  WORK_LOG_UNIFIED_EVENT_KIND
} from '@platform/agent-hall/contracts/workLog'
import {
  configureWorkRecordRuntime,
  resetWorkRecordRuntimeForTests,
  type WorkRecordStorePort
} from '@platform/agent-hall/runtime/records'
import { AGENT_HALL_WORK_LOG_TABLE, insertWorkLogRow } from '@platform/agent-hall/store/workLogStore'

import type { EvidenceSnapshot } from '../contracts/analysisEvidence'
import type { AnalysisRun } from '../contracts/analysisRun'
import type { AnalysisSummary, EventGroup } from '../contracts/analysisOutput'
import { buildAnalysisSnapshotHash } from '../freeze/hash'
import { createConclusionStore } from './conclusionStore'
import { createMarketAnalysisRepository } from './marketAnalysisRepository'
import { createMarketAnalysisSqlite } from './sqlite'

const asOf = '2026-12-10T10:00:00.000Z'
const later = '2026-12-10T10:05:00.000Z'
const dirs: string[] = []

afterEach(() => {
  resetWorkRecordRuntimeForTests()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function group(): EventGroup {
  return {
    id: 'mi-eg-1', schemaVersion: 1, status: 'monitoring', groupType: 'macro', mergeKey: 'X|1',
    firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-12-10T11:00:00.000Z',
    eventRefs: ['item-1'], triggerCount: 1, reviewCount: 0, currentSummaryId: null,
    supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
  }
}

function snapshot(): EvidenceSnapshot {
  const facts = [{
    factId: 'fact-A', domain: 'macro' as const, subject: 'US CPI', metric: 'actual', value: '3.2', unit: 'percent',
    sourceId: 'source-fed', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const,
    confidence: 1, comparability: 'comparable' as const, evidenceRefId: 'ev-A'
  }]
  const evidenceRefs = [{
    evidenceRefId: 'ev-A', sourceId: 'source-fed', sourceLabel: '官方', itemId: 'item-1', occurredAt: asOf,
    publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf,
    excerptHash: createHash('sha256').update('ev-A').digest('hex')
  }]
  return {
    id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf,
    snapshotHash: buildAnalysisSnapshotHash({ profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts, missingDomains: [], caveats: [], evidenceRefs }),
    profileId: 'crypto-market-analysis-v1', facts, missingDomains: [], caveats: [], evidenceRefs,
    sourceHealth: [{ sourceId: 'source-fed', status: 'healthy' as const, asOf }], createdAt: asOf,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
}

function run(): AnalysisRun {
  const snap = snapshot()
  return {
    id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-1', snapshotId: snap.id,
    snapshotHash: snap.snapshotHash, analysisPhase: 'initial', triggerKey: 'market.manual',
    idempotencyKey: 'run-1', status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: 'provider', modelId: 'model',
    policyVersion: 'policy.v1', promptVersion: 'market-prompt.v1', skillVersion: 'market-skill.v1',
    outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null,
    validationMode: null, queuedAt: asOf, startedAt: null, completedAt: null
  }
}

function summary(): AnalysisSummary {
  return {
    id: 'mi-as-1', schemaVersion: 3, analysisKind: 'market', analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
    knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
    scenarios: [{ asset: 'BTC', horizon: '0-15m', baseCase: '震荡', conditions: ['守住支撑'], invalidation: '跌破支撑', status: 'pending' }],
    directions: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: ['ev-A'], createdAt: later
  }
}

/** 把工作记录机械层的端口接到真实表上：写入经唯一入口 `insertWorkLogRow`。 */
function portOf(database: ReturnType<typeof createMarketAnalysisSqlite>['database']): WorkRecordStorePort {
  return {
    latestOf: (workKey) => {
      const row = database
        .prepare(`select revision, payload_json from ${AGENT_HALL_WORK_LOG_TABLE} where work_key = ? order by revision desc limit 1`)
        .get(workKey) as Record<string, unknown> | undefined
      if (row === undefined) return undefined
      return { revision: Number(row.revision), payload: JSON.parse(String(row.payload_json)) as Record<string, unknown> }
    },
    append: (input) =>
      insertWorkLogRow(database, {
        workKey: input.workKey,
        revision: input.revision,
        actorKey: input.actorKey,
        occurredAt: input.occurredAt,
        recordedAt: input.recordedAt,
        eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
        status: input.terminal ?? WORK_LOG_ACTION_STATUS[input.event],
        titleKey: input.titleKey,
        payloadSchemaVersion: 1,
        ...(input.moduleId === undefined ? {} : { moduleId: input.moduleId }),
        ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams }),
        ...(input.detailRef === undefined ? {} : { detailRef: input.detailRef }),
        ...(input.payload === undefined ? {} : { payload: input.payload })
      }),
    hasRowAt: (workKey, occurredAt) =>
      database.prepare(`select 1 from ${AGENT_HALL_WORK_LOG_TABLE} where work_key = ? and occurred_at = ?`).get(workKey, occurredAt) !== undefined,
    hasTerminalRow: (workKey) =>
      database.prepare(`select 1 from ${AGENT_HALL_WORK_LOG_TABLE} where work_key = ? and status in ('succeeded','failed','stopped','refused','skipped') limit 1`).get(workKey) !== undefined,
    transaction: (run) => run()
  }
}

it('成功结论写进工作记录 payload，run_id / event_group_id / conclusion_version 由唯一写入口派生，旧摘要表删了仍读得到', () => {
  const dir = mkdtempSync(join(tmpdir(), 'macro-conclusion-'))
  dirs.push(dir)
  const storage = createMarketAnalysisSqlite(join(dir, 'market-analysis.sqlite'))
  const repository = createMarketAnalysisRepository({
    storage,
    createWorkLogStore: () => ({} as never),
    createWorkLogWritePoints: () => ({
      runLogRowFor: (runId: string, status: string) =>
        status === 'succeeded'
          ? {
              actorKey: 'zodiac-rat', workKey: `run:${runId}`, titleKey: 'hall.title', detailRef: { runId },
              moduleId: null, startedAt: asOf, queuedAt: asOf, alreadyHasStatus: false
            }
          : undefined,
      refusalRecorded: () => false,
      triggerDecided: () => false
    }) as never,
    signalEvidence: { adapter: {} as never, parse: () => null, json: () => null, mostSevereSkipped: (queued: never) => queued } as never,
    rewriteRefusedError: () => new Error('signal-ledger-rewrite-refused'),
    triggerPolicy: { moduleIdOfTriggerKey: () => undefined, mismatchError: 'analysis-module-id-mismatch', analysisRunLineOf: () => 'market' },
    timelinePageItems: 20
  })
  configureWorkRecordRuntime(portOf(storage.database))
  repository.migrate()
  repository.appendEventGroup(group())
  repository.appendSnapshot(snapshot())
  repository.enqueueRun(run())
  expect(repository.claimRun('mi-ar-1', asOf)).toBe(true)
  repository.commitSuccessfulAnalysis({ runId: 'mi-ar-1', summary: summary(), predictions: [] })

  const row = storage.database
    .prepare(`select run_id, event_group_id, conclusion_version, payload_json from ${AGENT_HALL_WORK_LOG_TABLE} where run_id = ?`)
    .get('mi-ar-1') as Record<string, unknown> | undefined
  expect(row).toBeDefined()
  expect(row?.run_id).toBe('mi-ar-1')
  expect(row?.event_group_id).toBe('mi-eg-1')
  expect(row?.conclusion_version).toBe(1)
  expect((JSON.parse(String(row?.payload_json)) as Record<string, unknown>)[WORK_LOG_ANALYSIS_SUMMARY_KEY]).toMatchObject({ id: 'mi-as-1' })

  // 旧表退役后只读新落点：迁移不再建摘要表（表不存在即已退役），三个读口照样答。
  expect(storage.database
    .prepare("select name from sqlite_master where type = 'table' and name = 'mi_analysis_summaries'")
    .get()).toBeUndefined()
  const conclusions = createConclusionStore(storage.database)
  expect(conclusions.getConclusionForRun('mi-ar-1')).toMatchObject({ id: 'mi-as-1', analysisRunId: 'mi-ar-1', version: 1 })
  expect(conclusions.getConclusionById('mi-as-1')).toMatchObject({ id: 'mi-as-1' })
  expect(conclusions.getLatestConclusionForGroup('mi-eg-1')).toMatchObject({ id: 'mi-as-1' })
  expect(conclusions.latestConclusionVersion('mi-eg-1')).toBe(1)
  repository.close()
})
