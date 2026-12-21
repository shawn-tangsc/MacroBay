import type { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { marketStateWorkLogContentOfRun } from '@capabilities/market-watch'
import { migrateAnalysisSchema } from '@platform/ai/analysis-run/store/migration'
import { marketAnalysisStoragePolicy } from '@platform/ai/analysis-run/store/marketAnalysisRepository'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'

const T0 = '2026-12-11T05:00:00.000Z'
const T1 = '2026-12-11T05:01:00.000Z'

function seed(runInput: Readonly<{ id: string; moduleId: string | null; triggerKey: string }>): DatabaseSync {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  migrateAnalysisSchema(sqlite.database, marketAnalysisStoragePolicy.schemaVersion) // 跑迁移：表齐了才插得进夹具。
  const database = sqlite.database
  database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'market', 'm1', T0, T0, T1, '[]', 0, 0, 1, T0, T0)
  database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('s1', 1, 'g1', T0, T0, 'h1', 'market-state', '{}', '[]', '[]', '[]', '{}', T0, '1')
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,analysis_kind,module_id,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at,started_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    runInput.id, 1, 'market', runInput.moduleId, 'g1', 's1', 'h1', 'initial', runInput.triggerKey,
    `idem:${runInput.id}`, 'running', 1, '1', '1', '1', 1, T0, T0
  )
  return database
}

function insertSummary(database: DatabaseSync, runId: string, payload: Readonly<Record<string, unknown>>): void {
  database.prepare(`insert into mi_analysis_summaries
    (id,schema_version,analysis_kind,analysis_run_id,event_group_id,version,payload_json,evidence_refs_json,created_at,archive_ref,archive_hash,archive_bytes,archive_schema_version,archive_status)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    `sum:${runId}`, 1, 'market', runId, 'g1', 1, JSON.stringify({ analysisRunId: runId, eventGroupId: 'g1', ...payload }),
    '[]', T1, null, null, null, null, null
  )
}

function narrativePayload(previous: string, judgement: string): Readonly<Record<string, unknown>> {
  return { sessionNarrative: { kind: 'market-state', previous, judgement, expectation: '条件不变则延续', plan: '' } }
}

describe('子鼠那一行的运行级入口：三态显式，不让写点猜', () => {
  it('本跑落下的四段人话给出对象与两行摘要（读到什么、一句判断）', () => {
    const database = seed({ id: 'r1', moduleId: 'market-state', triggerKey: 'signal.market-state.range-break-btc' })
    // 真库形态：previous 是整段多段正文（含空行），不是一句话。
    insertSummary(database, 'r1', narrativePayload(
      '币的短端在回落，但两小时收益已经转为正，美元短端也转负，股指却继续破位。\n\nBTC 15 分钟 -0.213%、2 小时 +0.039%，ETH 15 分钟 -0.173%、2 小时 +0.554%。',
      '算不上共振：币在最近这一段同向回升，美元则与币反号，但币内两条腿差得远。\n\nBTC 8 小时仍是负收益。'
    ))
    const content = marketStateWorkLogContentOfRun(database, 'r1')
    expect(content.kind).toBe('content')
    if (content.kind !== 'content') throw new Error('expected content')
    expect(content.titleParams.object).toBe('BTC 突破近三日区间')
    const summary = String(content.payload.summary)
    expect(summary).not.toContain('\n')
    const lines = summary.split('；')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe('币的短端在回落，但两小时收益已经转为正，美元短端也转负，股指却继续破位')
    expect(lines[1]).toBe('算不上共振：币在最近这一段同向回升，美元则与币反号，但币内两条腿差得远')
  })

  it('还没落摘要（running）是 not-applicable：那一刻连读数都还没冻，不记假缺口', () => {
    const database = seed({ id: 'r2', moduleId: 'market-state', triggerKey: 'signal.market-state.sharp-move-eth' })
    expect(marketStateWorkLogContentOfRun(database, 'r2')).toEqual({ kind: 'not-applicable' })
  })

  it('别的模块的运行是 not-applicable：不在别人的记录上编内容', () => {
    const database = seed({ id: 'r3', moduleId: 'fear-greed', triggerKey: 'signal.fear-greed.fear-greed-index-move' })
    insertSummary(database, 'r3', narrativePayload('恐惧贪婪 62', '情绪在走高'))
    expect(marketStateWorkLogContentOfRun(database, 'r3')).toEqual({ kind: 'not-applicable' })
  })

  it('触发键不是本线规则（手动重跑）时不写 object 键，摘要照给：不编一个对象出来', () => {
    const database = seed({ id: 'r4', moduleId: 'market-state', triggerKey: 'manual.refresh' })
    insertSummary(database, 'r4', narrativePayload('五条腿里三条在动，美元 -0.4%', '弱同步，先看美元'))
    const content = marketStateWorkLogContentOfRun(database, 'r4')
    expect(content.kind).toBe('content')
    if (content.kind !== 'content') throw new Error('expected content')
    expect(content.titleParams).toEqual({})
    expect(content.payload.summary).toBe('五条腿里三条在动，美元 -0.4%；弱同步，先看美元')
  })

  it('首句过长时截断并留省略号：一行读得完，不把一段正文塞进一格', () => {
    const database = seed({ id: 'r9', moduleId: 'market-state', triggerKey: 'signal.market-state.range-break-btc' })
    const long = '美元重新上行、黄金继续下跌、币在短端一正一负，压制仍在，只是币还没跟着再跌一档，而且美元与股指的同向关系这一拍又换了一种组合'
    insertSummary(database, 'r9', narrativePayload(long, '先看美元'))
    const content = marketStateWorkLogContentOfRun(database, 'r9')
    if (content.kind !== 'content') throw new Error('expected content')
    const first = String(content.payload.summary).split('；')[0]!
    expect(first.endsWith('…')).toBe(true)
    expect(first.length).toBeLessThanOrEqual(61)
  })

  it('没有四段人话时退到结构化结论：变化一行、结论一行', () => {
    const database = seed({ id: 'r5', moduleId: 'market-state', triggerKey: 'signal.market-state.sharp-move-gold' })
    insertSummary(database, 'r5', { conclusion: { change: '黄金 24 小时跌 0.8%', summary: '避险需求回落' } })
    const content = marketStateWorkLogContentOfRun(database, 'r5')
    expect(content.kind).toBe('content')
    if (content.kind !== 'content') throw new Error('expected content')
    expect(content.titleParams.object).toBe('黄金急动')
    expect(content.payload.summary).toBe('变化：黄金 24 小时跌 0.8%；避险需求回落')
  })

  it('摘要行读不出内容（两段与结论都空）是 not-applicable：没有就是没有，不拼系统句', () => {
    const database = seed({ id: 'r6', moduleId: 'market-state', triggerKey: 'signal.market-state.sharp-move-btc' })
    insertSummary(database, 'r6', {})
    expect(marketStateWorkLogContentOfRun(database, 'r6')).toEqual({ kind: 'not-applicable' })
  })

  it('摘要 JSON 坏掉是 unreadable(summary-unparsable)：读不到，不是不适用', () => {
    const database = seed({ id: 'r7', moduleId: 'market-state', triggerKey: 'signal.market-state.sharp-move-btc' })
    database.prepare(`insert into mi_analysis_summaries
      (id,schema_version,analysis_kind,analysis_run_id,event_group_id,version,payload_json,evidence_refs_json,created_at,archive_ref,archive_hash,archive_bytes,archive_schema_version,archive_status)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      'sum:r7', 1, 'market', 'r7', 'g1', 1, '{not-json', '[]', T1, null, null, null, null, null
    )
    expect(marketStateWorkLogContentOfRun(database, 'r7')).toEqual({ kind: 'unreadable', reason: 'summary-unparsable' })
  })

  it('读库出错是 unreadable(read-failed)，不抛：写日志不是分析的前置', () => {
    const database = seed({ id: 'r8', moduleId: 'market-state', triggerKey: 'signal.market-state.sharp-move-btc' })
    database.exec('drop table mi_analysis_summaries')
    expect(marketStateWorkLogContentOfRun(database, 'r8')).toEqual({ kind: 'unreadable', reason: 'read-failed' })
  })
})
