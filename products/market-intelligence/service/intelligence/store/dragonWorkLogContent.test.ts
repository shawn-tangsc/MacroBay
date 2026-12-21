import { describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'

import { createMarketAnalysisRepository } from './marketAnalysisRepository'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { dragonWorkLogContentOfRun } from '@capabilities/macro-research'

const T0 = '2026-12-10T21:46:00.000Z'

/** 真库那两行空 `{}` 的同一种运行：曲线触发、快照里有美债读数、摘要里有结论。 */
function seedRun(database: DatabaseSync, input: Readonly<{
  runId: string
  triggerKey: string
  moduleId: string | null
  facts: readonly Record<string, unknown>[]
  summary: Record<string, unknown> | null
}>): void {
  database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    's1', 1, 'g1', T0, T0, 'h1', 'p1', JSON.stringify(input.facts), '[]', '[]', '[]', '{}', T0, '1')
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,analysis_kind,module_id,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at,started_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    input.runId, 1, 'market', input.moduleId, 'g1', 's1', 'h1', 'initial', input.triggerKey,
    `idem:${input.runId}`, 'succeeded', 1, '1', '1', '1', 1, T0, T0)
  if (input.summary !== null) {
    database.prepare(`insert into mi_analysis_summaries
      (id,schema_version,analysis_kind,analysis_run_id,event_group_id,version,payload_json,evidence_refs_json,created_at)
      values (?,?,?,?,?,?,?,?,?)`).run(
      'sum-1', 3, 'market', input.runId, 'g1', 1, JSON.stringify(input.summary), '[]', T0)
  }
}

function freshDatabase(): DatabaseSync {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  // 仓库构造即建表（与写点用例同一做法），这里只要那三张读回用的表。
  createMarketAnalysisRepository({ storage: sqlite })
  sqlite.database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'market', 'm1', T0, T0, T0, '[]', 0, 0, 1, T0, T0)
  return sqlite.database
}

describe('写点调用口：从这条运行自己的库读回内容', () => {
  it('曲线运行：对象＝美债 10Y · 4.32%，摘要＝读数 + 这条运行的结论', () => {
    const database = freshDatabase()
    seedRun(database, {
      runId: 'run-curve', triggerKey: 'signal.ust-rates.curve-shift', moduleId: 'ust-rates',
      facts: [
        { metric: 'us-10y-yield', value: 4.32, unit: 'percent' },
        { metric: 'us-10y-yield-change-1d', value: -9, unit: 'bp' }
      ],
      summary: { conclusion: { summary: '长端下行压住美元指数，风险资产的折现成本略降。' } }
    })
    const content = dragonWorkLogContentOfRun(database, 'run-curve')
    expect(content?.titleParams.object).toBe('美债 10Y · 4.32%')
    expect(content?.payload.summary).toContain('长端下行压住美元指数')
    expect(content?.payload.summary?.split('\n')).toHaveLength(2)
    database.close()
  })

  it('摘要缺 `conclusion` 时用四段式的「接下来」兜底，不写空、不写内部串', () => {
    const database = freshDatabase()
    seedRun(database, {
      runId: 'run-narrative', triggerKey: 'signal.ust-rates.curve-shift', moduleId: 'ust-rates',
      facts: [{ metric: 'us-10y-yield', value: 4.92, unit: 'percent' }],
      summary: { sessionNarrative: { kind: 'ust-rates', expectation: '情景：若美元继续走强，风险资产承压。' } }
    })
    const content = dragonWorkLogContentOfRun(database, 'run-narrative')
    expect(content?.titleParams.object).toBe('美债 10Y · 4.92%')
    expect(content?.payload.summary).toContain('情景：若美元继续走强')
    expect(content?.payload.summary).not.toContain('change10yBp')
    database.close()
  })

  it('不属于辰龙的运行返回 undefined（别的线不在这一手上编内容）', () => {
    const database = freshDatabase()
    seedRun(database, {
      runId: 'run-rat', triggerKey: 'signal.market-state.range-break-btc', moduleId: 'market-state',
      facts: [{ metric: 'us-10y-yield', value: 4.32, unit: 'percent' }],
      summary: { conclusion: { summary: '子鼠的结论。' } }
    })
    expect(dragonWorkLogContentOfRun(database, 'run-rat')).toBeUndefined()
    database.close()
  })
})
