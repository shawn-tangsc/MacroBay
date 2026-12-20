import type { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createMarketAnalysisRepository } from './marketAnalysisRepository'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { createWorkLogStore } from './workLogStore'
import { createWorkLogWritePoints } from './workLogWritePoints'
import { recordRunLog } from '@platform/agent-hall/runtime/workLogRunLogTestHelper'

/**
 * 殿上「未羊 · 资金账房」**运行行**那两格（Chief 2026-12-11）。
 *
 * 用户每天看到的正是运行行（`ai-action`），规则触发行一年十几次；只接规则行这格仍然是打卡。
 * 运行行没有触发行可继承（`run:<id>` 与 `trigger:<ledgerId>` 是两个键），只能从**这次运行
 * 自己的快照**算：`capitalWorkLogContentOfRun` → `capitalWorkLogContent`。
 *
 * 判据落在写出来的那一行上：`title_params_json.object` 是「指标 · 数值」，`payload_json.summary`
 * 是两行读数。读不到快照时写缺口句而不是 `{}`，也不替别的模块编内容。
 */
const T0 = '2026-12-11T00:00:00.000Z'
const T1 = '2026-12-11T00:01:00.000Z'

function seed(facts: readonly Record<string, unknown>[]): DatabaseSync {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  const database = sqlite.database
  createMarketAnalysisRepository({ storage: sqlite })
  database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'market', 'm1', T0, T0, T1, '[]', 0, 0, 1, T0, T0)
  database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('s1', 1, 'g1', T0, T0, 'h1', 'p1', JSON.stringify(facts), '[]', '[]', '[]', '{}', T0, '1')
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,analysis_kind,module_id,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at,started_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    'run-goat', 1, 'market', 'capital', 'g1', 's1', 'h1', 'initial', 'signal.capital.stablecoin-daily-arrival',
    'idem:run-goat', 'running', 1, '1', '1', '1', 1, T0, T0
  )
  return database
}

const points = (database: DatabaseSync) => createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })

const goatRows = (database: DatabaseSync): readonly Record<string, unknown>[] =>
  database.prepare("select * from agent_hall_work_log where actor_key='zodiac-goat' order by seq asc").all() as Record<string, unknown>[]

describe('资金面运行行：写点接上了对象与摘要，不是空 {}', () => {
  it('成功那一行带「稳定币 1 日净流 · -1.2 亿」与两行读数', () => {
    // 到货规则比的是 1 日净流；总量给万亿档，摘要要读得出量级。
    const database = seed([
      { metric: 'current-usd', value: 2_820_000_000_000 },
      { metric: 'change-1d-usd', value: -120_000_000 },
      { metric: 'change-7d-usd', value: -1_200_000_000 }
    ])
    const workLog = points(database)
    expect(recordRunLog(workLog, 'run-goat', 'succeeded', T1)).toBe(true)

    const rows = goatRows(database)
    expect(rows).toHaveLength(1)
    const title = JSON.parse(String(rows[0]!.title_params_json)) as Record<string, unknown>
    const payload = JSON.parse(String(rows[0]!.payload_json)) as Record<string, unknown>
    expect(title.object).toBe('稳定币 1 日净流 · -1.2 亿')
    expect(title).not.toEqual({})
    const summary = String(payload.summary)
    expect(summary.split('\n')).toHaveLength(2)
    expect(summary).toContain('稳定币总量 2.82 万亿')
    expect(summary).toContain('资金面：')
    // 一条记录一个指标：对象里只出现这一条规则的主指标。
    expect(String(title.object).match(/·/g)).toHaveLength(1)
  })

  it('快照里一个资金面读数都没有时写缺口句，不写 {}、也不编数', () => {
    const database = seed([])
    const workLog = points(database)
    recordRunLog(workLog, 'run-goat', 'succeeded', T1)
    const row = goatRows(database)[0]!
    const title = JSON.parse(String(row.title_params_json)) as Record<string, unknown>
    const payload = JSON.parse(String(row.payload_json)) as Record<string, unknown>
    expect(title.object).toBe('资金面读数 · 这次没读到')
    expect(String(payload.summary)).toContain('没有读到')
  })
})
