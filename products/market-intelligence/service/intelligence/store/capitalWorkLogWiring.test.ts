import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createMarketAnalysisRepository } from './marketAnalysisRepository'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'

/**
 * 资金面那格的写侧（Chief 2026-12-11）：真库 `agent_hall_work_log` 里未羊的 `title_params_json` /
 * `payload_json` 全是 `{}`，殿上只剩一个打卡点。
 *
 * 判据：资金面信号在产生时带 `subjectLabel` / `subjectSummary`（`capitalStablecoinSignal`
 * 用 `capitalWorkLogContent` 算好），账本写下规则触发决策时，殿上那一行必须带上它们——
 * 对象是「稳定币 7 日净流 · -12.0 亿」，摘要是两行读数，两列都不许是 `{}`。
 *
 * 运行行的内容（W2/W3 沿用同一条链首行）要落在共享写点里，那份文件正在被另一条线改，
 * 不在本笔（见回信）。
 */
const T0 = '2026-12-11T00:00:00.000Z'
const T1 = '2026-12-11T00:01:00.000Z'

function seed(): { database: DatabaseSync; repository: ReturnType<typeof createMarketAnalysisRepository> } {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  const repository = createMarketAnalysisRepository({ storage: sqlite })
  sqlite.database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'market', 'm1', T0, T0, T1, '[]', 0, 0, 1, T0, T0)
  sqlite.database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('s1', 1, 'g1', T0, T0, 'h1', 'p1', '{}', '[]', '[]', '[]', '{}', T0, '1')
  return { database: sqlite.database, repository }
}

function workLogRows(database: DatabaseSync): readonly Record<string, unknown>[] {
  return database.prepare('select * from agent_hall_work_log order by seq asc').all() as Record<string, unknown>[]
}

describe('资金面殿行的写侧：对象与摘要，不是空 {}', () => {
  it('规则触发行写 signal 的 subject：对象是「稳定币 7 日净流 · -12.0 亿」，摘要是两行读数', () => {
    const { database, repository } = seed()
    const object = '稳定币 7 日净流 · -12.0 亿'
    const summary = '读数：稳定币总量 2.82 万亿，7 日 -12.0 亿\n资金面：在收紧（池子在缩）'
    repository.appendTriggerLedger({
      id: 'ledger-goat', eventGroupId: 'g1', triggerKey: 'signal.capital.stablecoin-flow-7d',
      changeHash: 'c1', decision: 'queued', reasonCode: 'capital-flow-7d', snapshotHash: 'h1',
      analysisRunId: null, createdAt: T0,
      evidence: {
        signalCount: 1,
        signals: [{
          severity: 'medium', observedAt: T0,
          window: { unit: 'calendar-days', amount: 7, upperBoundMs: 7 * 86_400_000 },
          values: { currentUsd: 2_820_000_000_000, netFlowUsd: -1_200_000_000, coveredDays: 7, requiredDays: 7 },
          moduleId: 'capital', ruleId: 'stablecoin-flow-7d', asset: null,
          subjectLabel: object, subjectSummary: summary
        }]
      } as never
    })

    const rows = workLogRows(database)
    expect(rows).toHaveLength(1)
    const row = rows[0]!
    expect(row.actor_key).toBe('zodiac-goat')
    expect(JSON.parse(String(row.title_params_json))).toEqual({ object })
    expect(String(JSON.parse(String(row.payload_json)).summary)).toBe(summary)
    expect(String(row.title_params_json)).not.toBe('{}')
    expect(String(row.payload_json)).not.toBe('{}')
  })
})
