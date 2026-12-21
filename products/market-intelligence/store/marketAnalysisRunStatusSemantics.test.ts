import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { createWorkLogReader } from '@platform/agent-hall/read/workLogReader'

/**
 * 2026-12-20 状态语义落库：正常跳过（score 有效但低于门槛）写 `skipped`（殿上「已跳过」），
 * 事件过时效写 `stale`（殿上「已中止」）；真失败仍写 `failed`。失败 / 跳过行都要有
 * `payload.detail` 的人话原因（殿行不再落「未记录原因」）。
 */
const T0 = '2026-12-19T16:15:54.000Z'
const T1 = '2026-12-19T16:16:10.000Z'

function seed(): Readonly<{ database: DatabaseSync; repository: ReturnType<typeof createMarketAnalysisRepository> }> {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  const repository = createMarketAnalysisRepository({ storage: sqlite })
  sqlite.database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'sentiment', 'signal|news-sentiment|x', T0, T0, T1, '[]', 0, 0, 1, T0, T0)
  sqlite.database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('s1', 1, 'g1', T0, T0, 'h1', 'p1', '[]', '[]', '[]', '[]', '{}', T0, '1')
  return { database: sqlite.database, repository }
}

function insertNewsRun(database: DatabaseSync, id: string): void {
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,analysis_kind,module_id,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at,started_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, 1, 'news', 'news-sentiment', 'g1', 's1', 'h1', 'initial', 'signal.news-sentiment.strong-story',
    `idem:${id}`, 'queued', 1, '1', '1', '1', 1, T0, null
  )
}

function rows(database: DatabaseSync, runId: string): readonly Record<string, unknown>[] {
  return database.prepare(
    `select * from agent_hall_work_log where work_key = ? order by seq asc`
  ).all(workKeyOf(database, runId)) as Record<string, unknown>[]
}

function workKeyOf(database: DatabaseSync, runId: string): string {
  const ledger = database.prepare('select id from mi_analysis_trigger_ledger where analysis_run_id=? limit 1').get(runId) as { id?: string } | undefined
  return ledger?.id === undefined ? `run:${runId}` : `trigger:${ledger.id}`
}

describe('分析运行终态写库与殿行原因（2026-12-20）', () => {
  it('合法低分写 skipped：殿行「已跳过」，payload.detail 说明是正常跳过；且终态后不能再改', () => {
    const { database, repository } = seed()
    insertNewsRun(database, 'run-skip')
    expect(repository.claimRun('run-skip', T0)).toBe(true)
    expect(repository.updateRunStatus({
      id: 'run-skip', status: 'skipped', completedAt: T1,
      failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score=5'
    })).toBe(true)

    expect(repository.getRun('run-skip')).toMatchObject({ status: 'skipped' })
    const terminal = rows(database, 'run-skip').at(-1)!
    expect(terminal.status).toBe('skipped')
    expect(String(terminal.payload_json)).toContain('第一问权重评分有效但低于进列表门槛（得分 5）')
    // 已终态：再写失败不许把它翻成 failed。
    expect(repository.updateRunStatus({ id: 'run-skip', status: 'failed', completedAt: T1, failureCode: 'analysis-provider-error' })).toBe(false)
  })

  it('真失败（再问仍缺 score-missing）写 failed，payload.detail 指出缺 S1', () => {
    const { database, repository } = seed()
    insertNewsRun(database, 'run-miss')
    expect(repository.claimRun('run-miss', T0)).toBe(true)
    expect(repository.updateRunStatus({
      id: 'run-miss', status: 'failed', completedAt: T1,
      failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score-missing:s1'
    })).toBe(true)

    const terminal = rows(database, 'run-miss').at(-1)!
    expect(terminal.status).toBe('failed')
    expect(String(terminal.payload_json)).toContain('第一问权重评分缺项（缺 S1）')
    expect(String(terminal.payload_json)).not.toContain('未记录原因')
  })

  it('事件过时效写 stale：殿行「已中止」，原因写清事件已过时效，不出现「失败」', () => {
    const { database, repository } = seed()
    insertNewsRun(database, 'run-stale')
    expect(repository.claimRun('run-stale', T0)).toBe(true)
    expect(repository.updateRunStatus({
      id: 'run-stale', status: 'stale', completedAt: T1,
      failureCode: 'analysis-event-stale', failureDetailCode: '不能：事件已过时效（2026-12-15 距今 4 天）'
    })).toBe(true)

    const terminal = rows(database, 'run-stale').at(-1)!
    expect(terminal.status).toBe('stopped')
    expect(String(terminal.payload_json)).toContain('事件已过时效')
    expect(String(terminal.payload_json)).not.toContain('失败')
  })

  it('读侧归类：旧的 failed + event-stale 行读出来是已中止（不是失败）+ 人话原因，库里的行不改写', () => {
    const { database, repository } = seed()
    insertNewsRun(database, 'run-old-stale')
    expect(repository.claimRun('run-old-stale', T0)).toBe(true)
    // 模拟历史行：库里写的是 failed。
    expect(repository.updateRunStatus({
      id: 'run-old-stale', status: 'failed', completedAt: T1,
      failureCode: 'analysis-event-stale', failureDetailCode: '不能：事件已过时效（2026-12-15 距今 4 天）'
    })).toBe(true)
    // 库里仍是 failed（历史行不改写）。
    expect(repository.getRun('run-old-stale')?.status).toBe('failed')

    const reader = createWorkLogReader(database, { leadActorKeys: [] })
    const page = reader.list({ includeUnproductive: true })
    const item = page.items.find(candidate => candidate.workKey === workKeyOf(database, 'run-old-stale'))
    expect(item).toBeDefined()
    expect(item?.status).toBe('stopped')
    expect(String(item?.payload?.detail)).toContain('事件已过时效')
  })

  it('旧 failed + 合法低分归一成 skipped 后，与库内 skipped 同口径：默认殿列表都不出现', () => {
    const { database, repository } = seed()
    insertNewsRun(database, 'run-old-low')
    insertNewsRun(database, 'run-new-skip')
    for (const id of ['run-old-low', 'run-new-skip']) expect(repository.claimRun(id, T0)).toBe(true)
    expect(repository.updateRunStatus({
      id: 'run-old-low', status: 'failed', completedAt: T1,
      failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score=0'
    })).toBe(true)
    expect(repository.updateRunStatus({
      id: 'run-new-skip', status: 'skipped', completedAt: T1,
      failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score=2'
    })).toBe(true)

    const reader = createWorkLogReader(database, { leadActorKeys: [] })
    const keysOf = (page: ReturnType<typeof reader.list>): readonly string[] => page.items.map(item => item.workKey)
    const oldKey = workKeyOf(database, 'run-old-low')
    const newKey = workKeyOf(database, 'run-new-skip')
    const defaultPage = reader.list({})
    expect(keysOf(defaultPage)).not.toContain(oldKey)
    expect(keysOf(defaultPage)).not.toContain(newKey)

    const fullPage = reader.list({ includeUnproductive: true })
    expect(fullPage.items.find(item => item.workKey === oldKey)).toMatchObject({ status: 'skipped' })
    expect(fullPage.items.find(item => item.workKey === newKey)).toMatchObject({ status: 'skipped' })
    expect(String(fullPage.items.find(item => item.workKey === oldKey)?.payload?.detail)).toContain('第一问权重评分有效但低于进列表门槛')
  })
})
