import type { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createMarketAnalysisRepository } from './marketAnalysisRepository'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { createWorkLogStore } from './workLogStore'
import { createWorkLogWritePoints } from './workLogWritePoints'
import { recordRunLog } from '@platform/agent-hall/runtime/workLogRunLogTestHelper'

/**
 * 寅虎那一行的守卫（Chief 2026-12-11）：`title_params_json` / `payload_json` 不许是空 `{}`，
 * 且对象与摘要要读得出「指数 + 档位、读数 + 跨档 + 走向」。
 *
 * 期望值全部从库里读回来，不看写点返回的布尔。
 */
const T0 = '2026-12-11T05:00:00.000Z'
const T1 = '2026-12-11T05:01:00.000Z'

function seed(): { database: DatabaseSync } {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  // 建仓储这一下会跑迁移：表齐了才插得进夹具。
  createMarketAnalysisRepository({ storage: sqlite })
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
    'r1', 1, 'market', 'fear-greed', 'g1', 's1', 'h1', 'initial', 'signal.fear-greed.fear-greed-index-move',
    'idem:r1', 'running', 1, '1', '1', '1', 1, T0, T0
  )
  return { database }
}

function insertSummary(database: DatabaseSync, facts: readonly Record<string, unknown>[]): void {
  database.prepare(`insert into mi_analysis_summaries
    (id,schema_version,analysis_kind,analysis_run_id,event_group_id,version,payload_json,evidence_refs_json,created_at,archive_ref,archive_hash,archive_bytes,archive_schema_version,archive_status)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    'sum1', 1, 'market', 'r1', 'g1', 1, JSON.stringify({ analysisRunId: 'r1', eventGroupId: 'g1', facts }),
    '[]', T1, null, null, null, null, null
  )
}

function succeededRow(database: DatabaseSync): Record<string, unknown> {
  // 只取成功那一行：running 那一行照旧走通用推导（那时还没有摘要，写不出对象是诚实的）。
  return database.prepare(`select * from agent_hall_work_log where status='succeeded' order by seq desc limit 1`).get() as Record<string, unknown>
}

describe('寅虎那一行：对象与摘要不再为空', () => {
  it('成功那一行写出「恐惧贪婪 62 · 贪婪档」与两行摘要（含跨档与走向）', () => {
    const { database } = seed()
    insertSummary(database, [
      { metric: 'fear-greed-index', value: 62 },
      { metric: 'fear-greed-band', value: 'greed' },
      { metric: 'fear-greed-previous-band', value: 'fear' },
      { metric: 'fear-greed-change-points', value: 9 },
      { metric: 'fear-greed-band-streak-days', value: 1 }
    ])
    const points = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    expect(recordRunLog(points, 'r1', 'running', T0)).toBe(true)
    expect(recordRunLog(points, 'r1', 'succeeded', T1)).toBe(true)

    const row = succeededRow(database)
    expect(row.actor_key).toBe('zodiac-tiger')
    expect(JSON.parse(String(row.title_params_json))).toEqual({ object: '恐惧贪婪 62 · 贪婪档' })
    const lines = String(JSON.parse(String(row.payload_json)).summary).split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('较上次发布 +9 点')
    expect(lines[0]).toContain('跨档：恐惧→贪婪')
    expect(lines[1]).toContain('情绪在走高')
  })

  it('没有摘要时退回通用推导：不写对象、不写占位串（推不出对象就不写 titleParams）', () => {
    const { database } = seed()
    const points = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    expect(recordRunLog(points, 'r1', 'running', T0)).toBe(true)
    expect(recordRunLog(points, 'r1', 'succeeded', T1)).toBe(true)

    const row = succeededRow(database)
    const titleParams = JSON.parse(String(row.title_params_json)) as Record<string, unknown>
    expect(Object.prototype.hasOwnProperty.call(titleParams, 'object')).toBe(false)
    expect(String(row.title_params_json)).not.toContain('对象未提供')
    expect(String(row.title_params_json)).not.toContain('没读到')
  })
})

describe('寅虎那一行：读不到读数时留空 + completeness', () => {
  it('有摘要但没有指数读数：titleParams 里没有 object 键，只写 completeness，不写占位串', () => {
    const { database } = seed()
    insertSummary(database, [{ metric: 'fear-greed-band', value: 'greed' }])
    const points = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    expect(recordRunLog(points, 'r1', 'running', T0)).toBe(true)
    expect(recordRunLog(points, 'r1', 'succeeded', T1)).toBe(true)

    const row = succeededRow(database)
    const titleParams = JSON.parse(String(row.title_params_json)) as Record<string, unknown>
    expect(Object.prototype.hasOwnProperty.call(titleParams, 'object')).toBe(false)
    const payload = JSON.parse(String(row.payload_json)) as Record<string, unknown>
    expect(payload.completeness).toBe('no-reading')
    expect(payload.summary).toBeUndefined()
    expect(String(row.title_params_json)).not.toContain('没读到')
    expect(String(row.title_params_json)).not.toContain('对象未提供')
  })
})
