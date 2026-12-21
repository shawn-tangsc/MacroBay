import type { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { migrateAnalysisSchema } from '@platform/ai/analysis-run/store/migration'
import { fearGreedWorkLogContentOfRun, fearGreedWorkLogRunContentProvider } from './fearGreedWorkLogContentOfRun'

const T0 = '2026-12-11T05:00:00.000Z'
const T1 = '2026-12-11T05:01:00.000Z'

function seed(runInput: Readonly<{ id: string; moduleId: string | null }>): DatabaseSync {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  // 建表走平台的分析库迁移（当前 schema 版本 7）：表齐了才插得进夹具。
  migrateAnalysisSchema(sqlite.database, 7)
  const database = sqlite.database
  database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'market', 'm1', T0, T0, T1, '[]', 0, 0, 1, T0, T0)
  database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('s1', 1, 'g1', T0, T0, 'h1', 'fear-greed', '{}', '[]', '[]', '[]', '{}', T0, '1')
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,analysis_kind,module_id,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at,started_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    runInput.id, 1, 'market', runInput.moduleId, 'g1', 's1', 'h1', 'initial', 'signal.fear-greed.fear-greed-index-move',
    `idem:${runInput.id}`, 'running', 1, '1', '1', '1', 1, T0, T0
  )
  return database
}

function insertSummary(database: DatabaseSync, runId: string, facts: readonly Record<string, unknown>[], expectation?: string): void {
  database.prepare(`insert into mi_analysis_summaries
    (id,schema_version,analysis_kind,analysis_run_id,event_group_id,version,payload_json,evidence_refs_json,created_at,archive_ref,archive_hash,archive_bytes,archive_schema_version,archive_status)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    `sum:${runId}`, 1, 'market', runId, 'g1', 1, JSON.stringify({ analysisRunId: runId, eventGroupId: 'g1', facts, ...(expectation === undefined ? {} : { sessionNarrative: { expectation } }) }),
    '[]', T1, null, null, null, null, null
  )
}

describe('寅虎那一行的运行级入口', () => {
  it('本跑落的摘要给出对象与两行摘要（读数、跨档、走向）', () => {
    const database = seed({ id: 'r1', moduleId: 'fear-greed' })
    insertSummary(database, 'r1', [
      { metric: 'fear-greed-index', value: 62 },
      { metric: 'fear-greed-band', value: 'greed' },
      { metric: 'fear-greed-previous-band', value: 'fear' },
      { metric: 'fear-greed-change-points', value: 9 },
      { metric: 'fear-greed-band-streak-days', value: 1 }
    ])
    const content = fearGreedWorkLogContentOfRun(database, 'r1')
    expect(content?.titleParams.object).toBe('恐惧贪婪 62 · 贪婪档')
    const lines = String(content?.payload.summary).split('\n')
    expect(lines[0]).toContain('跨档：恐惧→贪婪')
    expect(lines[1]).toContain('情绪在走高')
  })

  it('还没落摘要（running）返回 undefined：那一刻连读数都还没冻，不编「这次没读到」', () => {
    const database = seed({ id: 'r2', moduleId: 'fear-greed' })
    expect(fearGreedWorkLogContentOfRun(database, 'r2')).toBeUndefined()
  })

  it('别的模块的运行返回 undefined：不在别人的记录上编内容', () => {
    const database = seed({ id: 'r3', moduleId: 'market-state' })
    insertSummary(database, 'r3', [{ metric: 'fear-greed-index', value: 62 }])
    expect(fearGreedWorkLogContentOfRun(database, 'r3')).toBeUndefined()
  })

  it('读库出错只返回 undefined，不抛', () => {
    const database = seed({ id: 'r4', moduleId: 'fear-greed' })
    database.exec('drop table mi_analysis_summaries')
    expect(fearGreedWorkLogContentOfRun(database, 'r4')).toBeUndefined()
  })
})
describe('一句判断从本次结论取首句', () => {
  const facts = [
    { metric: 'fear-greed-index', value: 62 },
    { metric: 'fear-greed-band', value: 'greed' },
    { metric: 'fear-greed-previous-band', value: 'fear' },
    { metric: 'fear-greed-change-points', value: 9 }
  ]

  it('第二行是结论首句原样，后面那半句不搬进来', () => {
    const database = seed({ id: 'r5', moduleId: 'fear-greed' })
    insertSummary(database, 'r5', facts, '情绪已转到贪婪，但资金面没有跟上。若费率转正，这条判断作废。')
    const content = fearGreedWorkLogContentOfRun(database, 'r5')
    expect(String(content?.payload.summary)).toContain('判断：情绪已转到贪婪，但资金面没有跟上。')
    expect(String(content?.payload.summary)).not.toContain('若费率转正')
  })
})

describe('平台运行内容 provider：跑级内容与空值边界', () => {
  const input = (database: DatabaseSync, runId: string, status: 'running' | 'succeeded' = 'succeeded') => ({
    database,
    runId,
    status,
    triggerKey: 'signal.fear-greed.fear-greed-index-move',
    queuedAt: T0
  }) as const

  it('成功那一行给出对象与两行摘要（含跨档与走向）', () => {
    const database = seed({ id: 'p1', moduleId: 'fear-greed' })
    insertSummary(database, 'p1', [
      { metric: 'fear-greed-index', value: 62 },
      { metric: 'fear-greed-band', value: 'greed' },
      { metric: 'fear-greed-previous-band', value: 'fear' },
      { metric: 'fear-greed-change-points', value: 9 },
      { metric: 'fear-greed-band-streak-days', value: 1 }
    ])
    const content = fearGreedWorkLogRunContentProvider(input(database, 'p1'))
    expect(content?.titleParams).toEqual({ object: '恐惧贪婪 62 · 贪婪档' })
    const lines = String(content?.payload?.summary).split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('较上次发布 +9 点')
    expect(lines[0]).toContain('跨档：恐惧→贪婪')
    expect(lines[1]).toContain('情绪在走高')
  })

  it('没有摘要时返回 undefined，由写点层通用推导兜底', () => {
    const database = seed({ id: 'p2', moduleId: 'fear-greed' })
    expect(fearGreedWorkLogRunContentProvider(input(database, 'p2', 'running'))).toBeUndefined()
  })

  it('有摘要但没有指数读数：只留 completeness，不写对象与占位串', () => {
    const database = seed({ id: 'p3', moduleId: 'fear-greed' })
    insertSummary(database, 'p3', [{ metric: 'fear-greed-band', value: 'greed' }])
    const content = fearGreedWorkLogRunContentProvider(input(database, 'p3'))
    expect(content?.titleParams).toEqual({})
    expect(content?.payload?.completeness).toBe('no-reading')
    expect(content?.payload?.summary).toBeUndefined()
    expect(JSON.stringify(content)).not.toContain('没读到')
    expect(JSON.stringify(content)).not.toContain('对象未提供')
  })
})
