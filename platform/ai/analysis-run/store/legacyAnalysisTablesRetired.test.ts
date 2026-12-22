import { describe, expect, it } from 'vitest'

import { migrateAnalysisSchema } from './migration'
import { marketAnalysisStoragePolicy } from './marketAnalysisRepository'
import { createMarketAnalysisSqlite } from './sqlite'

/**
 * S5 步骤 3 反向守卫：迁移跑到当前版本（8）时，五张退役旧表在 `sqlite_master` 里 0 命中。
 *
 * 旧表删了、启动 ensure 又把 CREATE 建回来，是这次退役最容易漏的一步——故意放回一条
 * `create table if not exists mi_analysis_summaries ...` 时本用例必须红。
 */
const RETIRED_TABLES = [
  'mi_analysis_summaries',
  'mi_analysis_timeline',
  'mi_analysis_predictions',
  'mi_analysis_prediction_verifications',
  'mi_analysis_prediction_ledger'
] as const

describe('S5 旧表退役：迁移不再建五张旧表', () => {
  it('迁移到版本 8 后 sqlite_master 五表 0 命中，保留的表与工作记录表都在', () => {
    expect(marketAnalysisStoragePolicy.schemaVersion).toBe(8)
    const sqlite = createMarketAnalysisSqlite(':memory:')
    try {
      migrateAnalysisSchema(sqlite.database, marketAnalysisStoragePolicy.schemaVersion)
      const tables = (sqlite.database.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name: string }>)
        .map(row => row.name)
      for (const table of RETIRED_TABLES) expect(tables).not.toContain(table)
      expect(tables).toEqual(expect.arrayContaining([
        'mi_analysis_event_groups',
        'mi_analysis_snapshots',
        'mi_analysis_runs',
        'mi_analysis_trigger_ledger',
        'mi_analysis_request_refusals',
        'agent_hall_work_log'
      ]))
      const indexes = (sqlite.database.prepare("select name from sqlite_master where type = 'index'").all() as Array<{ name: string }>)
        .map(row => row.name)
      expect(indexes).not.toEqual(expect.arrayContaining(['idx_mi_analysis_summary_group_version']))
      expect(sqlite.database.prepare('select max(version) as version from mi_analysis_migrations').get()).toEqual({ version: 8 })
    } finally {
      sqlite.close()
    }
  })
})
