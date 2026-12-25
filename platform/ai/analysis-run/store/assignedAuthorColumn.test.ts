import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import type { AnalysisRun } from '../contracts/analysisRun'
import type { EventGroup } from '../contracts/analysisOutput'
import type { EvidenceSnapshot } from '../contracts/analysisEvidence'
import { buildAnalysisSnapshotHash } from '../freeze/hash'
import { createMarketAnalysisRepository } from './marketAnalysisRepository'
import { createMarketAnalysisSqlite } from './sqlite'
import { ensureRunColumns } from './columns'
import { fromRun } from './records'

const asOf = '2026-12-25T08:30:00.000Z'
const itemId = 'item-rss:guid:news-1'

function group(): EventGroup {
  return {
    id: 'mi-eg-1', schemaVersion: 1, status: 'monitoring', groupType: 'macro', mergeKey: `US.CPI|mi-eg-1`,
    firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-12-25T09:00:00.000Z',
    eventRefs: [itemId], triggerCount: 1, reviewCount: 0, currentSummaryId: null,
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
    evidenceRefId: 'ev-A', sourceId: 'source-fed', sourceLabel: '官方', itemId, occurredAt: asOf,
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

function run(id: string, overrides: Readonly<Partial<AnalysisRun>> = {}): AnalysisRun {
  return {
    id, schemaVersion: 1, analysisKind: 'news', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1',
    snapshotHash: snapshot().snapshotHash, analysisPhase: 'initial', triggerKey: 'signal.news-sentiment.strong-story',
    idempotencyKey: `key-${id}`, status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null,
    policyVersion: 'v1', promptVersion: 'p1', skillVersion: 's1', outputSchemaVersion: 1,
    jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null,
    queuedAt: asOf, startedAt: null, completedAt: null,
    ...overrides
  }
}

function repository() {
  return createMarketAnalysisRepository({
    storage: createMarketAnalysisSqlite(':memory:'),
    createWorkLogStore: () => ({} as never),
    createWorkLogWritePoints: () => ({ runLogRowFor: () => undefined, refusalRecorded: () => false, triggerDecided: () => false } as never),
    signalEvidence: { adapter: {} as never, parse: () => null, json: () => null, mostSevereSkipped: (queued: never) => queued } as never,
    rewriteRefusedError: () => new Error('signal-ledger-rewrite-refused'),
    triggerPolicy: {
      moduleIdOfTriggerKey: () => undefined,
      mismatchError: 'analysis-module-id-mismatch',
      analysisRunLineOf: () => 'news'
    },
    timelinePageItems: 20
  })
}

describe('mi_analysis_runs.assigned_author_agent_id：幂等加列 + 三态读写', () => {
  it('旧库没有这一列：ensureRunColumns 补列且可重复调用；旧行读回 null（不编造）', () => {
    const database = new DatabaseSync(':memory:')
    database.exec('create table mi_analysis_runs (id text primary key, author_bot_id text, trigger_key text)')
    database.prepare('insert into mi_analysis_runs (id, author_bot_id) values (?,?)').run('old-run', 'session-old')
    const before = fromRun(database.prepare('select * from mi_analysis_runs where id=?').get('old-run') as Record<string, unknown>)
    expect('assignedAuthorAgentId' in before).toBe(false)

    ensureRunColumns(database)
    ensureRunColumns(database)
    const columns = (database.prepare('pragma table_info(mi_analysis_runs)').all() as Array<{ name: unknown }>).map(row => String(row.name))
    expect(columns).toContain('assigned_author_agent_id')
    const after = fromRun(database.prepare('select * from mi_analysis_runs where id=?').get('old-run') as Record<string, unknown>)
    expect(after.assignedAuthorAgentId).toBeNull()

    database.prepare('update mi_analysis_runs set assigned_author_agent_id=? where id=?').run('zodiac-monkey-news-a', 'old-run')
    const bound = fromRun(database.prepare('select * from mi_analysis_runs where id=?').get('old-run') as Record<string, unknown>)
    expect(bound.assignedAuthorAgentId).toBe('zodiac-monkey-news-a')
    database.close()
  })

  it('升级迁移：加列同笔把迁移前已存在的新闻 run 回填为旧作者 zodiac-monkey；非新闻不碰；重复迁移幂等不改新行', () => {
    const database = new DatabaseSync(':memory:')
    database.exec('create table mi_analysis_runs (id text primary key, analysis_kind text, status text, trigger_key text)')
    const insert = database.prepare('insert into mi_analysis_runs (id, analysis_kind, status) values (?,?,?)')
    insert.run('news-queued', 'news', 'queued')
    insert.run('news-running', 'news', 'running')
    insert.run('news-done', 'news', 'succeeded')
    insert.run('market-queued', 'market', 'queued')
    ensureRunColumns(database)
    const read = (id: string): unknown => (database.prepare('select assigned_author_agent_id as v from mi_analysis_runs where id=?').get(id) as { v: unknown }).v
    expect(read('news-queued')).toBe('zodiac-monkey')
    expect(read('news-running')).toBe('zodiac-monkey')
    expect(read('news-done')).toBe('zodiac-monkey')
    expect(read('market-queued')).toBeNull()

    // 迁移之后新建的无绑定新闻行：再跑一次迁移也不会被回填（列已存在即跳过）
    insert.run('news-new-unbound', 'news', 'queued')
    ensureRunColumns(database)
    expect(read('news-new-unbound')).toBeNull()
    expect(read('news-queued')).toBe('zodiac-monkey')
    database.close()
  })

  it('列已存在（迁移已完成）：不再回填任何行，已有非空值不被覆盖', () => {
    const database = new DatabaseSync(':memory:')
    database.exec('create table mi_analysis_runs (id text primary key, analysis_kind text, assigned_author_agent_id text, trigger_key text)')
    const insert = database.prepare('insert into mi_analysis_runs (id, analysis_kind, assigned_author_agent_id) values (?,?,?)')
    insert.run('news-legacy-null', 'news', null)
    insert.run('news-bound', 'news', 'zodiac-monkey-news-a')
    insert.run('news-bound-other', 'news', 'zodiac-monkey-news-b')
    insert.run('market-null', 'market', null)
    ensureRunColumns(database)
    const read = (id: string): unknown => (database.prepare('select assigned_author_agent_id as v from mi_analysis_runs where id=?').get(id) as { v: unknown }).v
    expect(read('news-legacy-null')).toBeNull()
    expect(read('news-bound')).toBe('zodiac-monkey-news-a')
    expect(read('news-bound-other')).toBe('zodiac-monkey-news-b')
    expect(read('market-null')).toBeNull()
    database.close()
  })

  it('新闻类旧行：analysis_kind=news 或 module_id=news-sentiment 或新闻 trigger_key 都回填；普通 market 不回填', () => {
    const database = new DatabaseSync(':memory:')
    database.exec('create table mi_analysis_runs (id text primary key, analysis_kind text, module_id text, trigger_key text, status text)')
    const insert = database.prepare('insert into mi_analysis_runs (id, analysis_kind, module_id, trigger_key, status) values (?,?,?,?,?)')
    insert.run('kind-news', 'news', 'market-state', 'signal.market-state.sharp-move-btc', 'queued')
    insert.run('module-news', 'market', 'news-sentiment', 'manual.refresh', 'running')
    insert.run('trigger-manual-news', 'market', null, 'news.manual', 'running')
    insert.run('trigger-signal-news', 'market', null, 'signal.news-sentiment.strong-story', 'queued')
    insert.run('normal-market', 'market', 'market-state', 'signal.market-state.sharp-move-btc', 'queued')
    insert.run('normal-calendar', 'market', 'macro-calendar', 'calendar.refresh', 'queued')
    ensureRunColumns(database)
    const read = (id: string): unknown => (database.prepare('select assigned_author_agent_id as v from mi_analysis_runs where id=?').get(id) as { v: unknown }).v
    expect(read('kind-news')).toBe('zodiac-monkey')
    expect(read('module-news')).toBe('zodiac-monkey')
    expect(read('trigger-manual-news')).toBe('zodiac-monkey')
    expect(read('trigger-signal-news')).toBe('zodiac-monkey')
    expect(read('normal-market')).toBeNull()
    expect(read('normal-calendar')).toBeNull()

    // 迁移后新建的新闻行即使三类列都像新闻，也不再补（列已存在即跳过）
    insert.run('news-new-after', 'news', 'news-sentiment', 'signal.news-sentiment.strong-story', 'queued')
    ensureRunColumns(database)
    expect(read('news-new-after')).toBeNull()
    expect(read('kind-news')).toBe('zodiac-monkey')
    database.close()
  })

  it('enqueueRun 落库绑定并读回；未写绑定的行读回 null（新行未绑 → fail-closed 可区分）', () => {
    const repo = repository()
    repo.appendEventGroup(group())
    repo.appendSnapshot(snapshot())
    const bound = repo.enqueueRun(run('mi-ar-a', { assignedAuthorAgentId: 'zodiac-monkey-news-a' }))
    expect(bound.created).toBe(true)
    expect(bound.run.assignedAuthorAgentId).toBe('zodiac-monkey-news-a')
    expect(repo.getRun('mi-ar-a')?.assignedAuthorAgentId).toBe('zodiac-monkey-news-a')

    const unbound = repo.enqueueRun(run('mi-ar-b', { assignedAuthorAgentId: null, idempotencyKey: 'key-mi-ar-b' }))
    expect(unbound.run.assignedAuthorAgentId).toBeNull()
    expect(repo.getRun('mi-ar-b')?.assignedAuthorAgentId).toBeNull()
  })
})
