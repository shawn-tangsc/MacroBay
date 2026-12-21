import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import type { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { createWorkLogStore } from '@platform/agent-hall'
import { createWorkLogWritePoints } from '@platform/agent-hall'
import { recordRunLog } from '@platform/agent-hall/runtime/workLogRunLogTestHelper'

/**
 * **辰龙那一格的内容接上了没有**（Chief 2026-12-11）：真库里 `zodiac-dragon` 的行
 * `title_params_json` / `payload_json` 都是 `{}`，殿上只剩一个打卡点。
 *
 * 内容由辰龙那条线自己算（`dragonWorkLogContent`，提交 `2a7ac6313`），写点只负责**接上去**：
 * W3 成功那一行要带上「对象（主指标 · 读数）」与「两行摘要」。判据不只看库里的键，还要看
 * 摘要是两行、且没有 `change10yBp` 这类内部串。
 */
const T0 = '2026-12-11T05:00:00.000Z'
const T1 = '2026-12-11T05:01:00.000Z'

function seed(runInput: Readonly<{ id: string; triggerKey: string; moduleId: string; facts: readonly Record<string, unknown>[] }>): DatabaseSync {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  const database = sqlite.database
  createMarketAnalysisRepository({ storage: sqlite }) // 迁移跑完才有表
  database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'market', 'm1', T0, T0, T1, '[]', 0, 0, 1, T0, T0)
  database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('s1', 1, 'g1', T0, T0, 'h1', 'macro-calendar', JSON.stringify(runInput.facts), '[]', '[]', '[]', '{}', T0, '1')
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,analysis_kind,module_id,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at,started_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    runInput.id, 1, 'market', runInput.moduleId, 'g1', 's1', 'h1', 'initial', runInput.triggerKey,
    `idem:${runInput.id}`, 'running', 1, '1', '1', '1', 1, T0, T0
  )
  return database
}

function insertSummary(database: DatabaseSync, runId: string, conclusion: Record<string, unknown>): void {
  database.prepare(`insert into mi_analysis_summaries
    (id,schema_version,analysis_kind,analysis_run_id,event_group_id,version,payload_json,evidence_refs_json,created_at,archive_ref,archive_hash,archive_bytes,archive_schema_version,archive_status)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    `sum:${runId}`, 1, 'market', runId, 'g1', 1,
    JSON.stringify({ analysisRunId: runId, eventGroupId: 'g1', conclusion }), '[]', T1, null, null, null, null, null
  )
}

const rows = (database: DatabaseSync): readonly Record<string, unknown>[] =>
  database.prepare('select * from agent_hall_work_log order by seq asc').all() as Record<string, unknown>[]

const points = (database: DatabaseSync) => createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })

describe('辰龙那一行：写点接上了内容，不是空 {}', () => {
  it('成功那一行带「美债 10Y · 4.32%」与两行摘要，且没有内部串', () => {
    const database = seed({
      id: 'r1', triggerKey: 'signal.ust-rates.curve-shift', moduleId: 'ust-rates',
      facts: [{ metric: 'us-10y-yield', value: 4.32 }, { metric: 'us-10y-yield-change-1d', value: -9 }]
    })
    insertSummary(database, 'r1', { summary: '长端下行由实际利率主导，对久期资产偏利多' })
    const write = points(database)
    recordRunLog(write, 'r1', 'succeeded', T1)

    const row = rows(database).find((entry) => entry.status === 'succeeded')
    expect(row).toBeDefined()
    const titleParams = JSON.parse(String(row?.title_params_json)) as Record<string, unknown>
    expect(titleParams.object).toBe('美债 10Y · 4.32%')
    const payload = JSON.parse(String(row?.payload_json)) as { summary?: string }
    const lines = String(payload.summary).split('\n')
    expect(lines).toHaveLength(2)
    // 第一行只给变动，不再重写对象（同一事实一行只出现一次，`3f005699c` 按架构师 2026-12-11 口径改的）；
    // 读数本身在标题对象里，上面那条断言已经在看它。
    expect(lines[0]).toBe('单日 −9bp')
    expect(lines[1]).toContain('久期资产')
    expect(String(payload.summary)).not.toMatch(/change10yBp|threshold10yBp|reasonCode|signal\./u)
  })

  it('读数缺席时行照样写，不抛、不留半截', () => {
    // Chief 2026-12-11：读不到读数只留空，不许拿占位词冒充读数；但写点不能因此少写这一行。
    const database = seed({ id: 'r2', triggerKey: 'signal.ust-rates.curve-shift', moduleId: 'ust-rates', facts: [] })
    insertSummary(database, 'r2', { summary: '这条只有结论' })
    recordRunLog(points(database), 'r2', 'succeeded', T1)
    const written = rows(database).filter((entry) => entry.status === 'succeeded')
    expect(written).toHaveLength(1)
  })

  it('不是辰龙的运行照旧走通用推导，不被这条线接管', () => {
    const database = seed({ id: 'r3', triggerKey: 'signal.market-state.range-break-btc', moduleId: 'market-state', facts: [] })
    recordRunLog(points(database), 'r3', 'succeeded', T1)
    const row = rows(database).find((entry) => entry.status === 'succeeded')
    expect(row).toBeDefined()
    // 通用推导给的是市场状态那条规则的名字；辰龙那份内容一个字都不许串过来。
    expect(String(row?.title_params_json ?? '')).not.toContain('美债 10Y')
  })
})
