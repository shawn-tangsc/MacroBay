import { afterEach, describe, expect, it } from 'vitest'

import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { migrateAnalysisSchema } from '@platform/ai/analysis-run/store/migration'
import { marketAnalysisStoragePolicy } from '@platform/ai/analysis-run/store/marketAnalysisRepository'
import {
  registerWorkLogRunContentProviders,
  runContentOf,
  currentWorkLogRunContentProviders
} from '@platform/agent-hall/contracts/workLogRunContent'

import { capitalWorkLogRunContentProvider } from './capitalWorkLogContentOfRun'

/**
 * 殿上「未羊 · 资金账房」运行行的内容（原产品 store/capitalWorkLogRunWiring 用例迁回本包）。
 *
 * 能力只交内容：平台 `runContentOf` 依次问注册的 provider，本包 provider 从本次运行自己的快照
 * 算出对象与摘要；写进行记录由写点负责。两例守「有读数」与「一个资金面读数都没有」两种结果。
 */
const T0 = '2026-12-11T00:00:00.000Z'
const T1 = '2026-12-11T00:01:00.000Z'

function seed(facts: readonly Record<string, unknown>[]): ReturnType<typeof createMarketAnalysisSqlite>['database'] {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  const database = sqlite.database
  migrateAnalysisSchema(database, marketAnalysisStoragePolicy.schemaVersion)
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

const previousProviders = currentWorkLogRunContentProviders()
afterEach(() => registerWorkLogRunContentProviders(previousProviders))

function contentOf(database: ReturnType<typeof createMarketAnalysisSqlite>['database']) {
  registerWorkLogRunContentProviders([capitalWorkLogRunContentProvider])
  return runContentOf({
    database,
    runId: 'run-goat',
    status: 'succeeded',
    triggerKey: 'signal.capital.stablecoin-daily-arrival',
    queuedAt: T0
  })
}

describe('资金面运行行：provider 接上了对象与摘要，不是空 {}', () => {
  it('成功那一行带「稳定币 1 日净流 · -1.2 亿」与两行读数', () => {
    // 到货规则比的是 1 日净流；总量给万亿档，摘要要读得出量级。
    const database = seed([
      { metric: 'current-usd', value: 2_820_000_000_000 },
      { metric: 'change-1d-usd', value: -120_000_000 },
      { metric: 'change-7d-usd', value: -1_200_000_000 }
    ])
    const content = contentOf(database)
    expect(content).toBeDefined()
    const title = content!.titleParams as Record<string, unknown>
    const payload = content!.payload as Record<string, unknown>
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
    const content = contentOf(database)
    expect(content).toBeDefined()
    const title = content!.titleParams as Record<string, unknown>
    const payload = content!.payload as Record<string, unknown>
    expect(title.object).toBe('资金面读数 · 这次没读到')
    expect(String(payload.summary)).toContain('没有读到')
  })
})
