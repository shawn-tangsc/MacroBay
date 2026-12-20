import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import type { AnalysisWorkRecordContext } from '@platform/ai/analysis-run/contracts/hooks'

import { dragonWorkLogRunContentProvider } from '../store/dragonWorkLogContent'
import { buildDragonWorkRecord } from './dragonWorkRecord'
import { macroResearchAnalysisHookContributions } from './hooks'

const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T
const run = read<Readonly<Record<string, unknown>>>('run.json').run as Readonly<Record<string, unknown>>
const snapshot = read<Readonly<{ id: string; facts: readonly unknown[] }>>('snapshot.json')
const validateFixture = read<Readonly<{ accepted: Readonly<{ value: Record<string, unknown> }> }>>('validateOutput.json')
const accepted = validateFixture.accepted.value
const recordsFixture = read<Readonly<{ workRecord: Readonly<{ workLogContent: unknown }> }>>('records.json')
const summary = (accepted.conclusion as Readonly<{ summary: string }>).summary

function context(overrides: Readonly<Record<string, unknown>> = {}): AnalysisWorkRecordContext {
  return {
    run: { ...run, ...overrides } as never,
    now: String(run.queuedAt),
    timeZone: 'Asia/Shanghai',
    snapshot: snapshot as never,
    output: accepted
  }
}

function databaseWithRun(moduleId: string, triggerKey = String(run.triggerKey)): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec(`
    create table mi_analysis_runs (id text primary key, module_id text, snapshot_id text, trigger_key text);
    create table mi_analysis_snapshots (id text primary key, facts_json text);
    create table mi_analysis_summaries (analysis_run_id text, payload_json text, created_at text, version integer);
  `)
  database.prepare('insert into mi_analysis_runs (id, module_id, snapshot_id, trigger_key) values (?, ?, ?, ?)')
    .run(String(run.id), moduleId, snapshot.id, triggerKey)
  database.prepare('insert into mi_analysis_snapshots (id, facts_json) values (?, ?)')
    .run(snapshot.id, JSON.stringify(snapshot.facts))
  database.prepare('insert into mi_analysis_summaries (analysis_run_id, payload_json, created_at, version) values (?, ?, ?, ?)')
    .run(String(run.id), JSON.stringify({ conclusion: { summary } }), String(run.queuedAt), 1)
  return database
}

describe('W2 macro-research buildWorkRecord / 内容 provider', () => {
  it('能力入口导出的 provider 走平台标准入参，内容与切前 workRecord 基线一致', () => {
    const database = databaseWithRun('ust-rates')
    const content = dragonWorkLogRunContentProvider({
      database,
      runId: String(run.id),
      status: 'succeeded',
      triggerKey: String(run.triggerKey),
      queuedAt: String(run.queuedAt)
    })
    expect(content).toEqual(recordsFixture.workRecord.workLogContent)
    expect(content?.titleParams?.object).toBe('美债 10Y · 4.15%')
    database.close()
  })

  it('buildWorkRecord 与 provider 同一份对象/摘要，含 actor，且只产内容、不带写库副作用', () => {
    const database = databaseWithRun('ust-rates')
    const record = buildDragonWorkRecord(context())!
    const content = dragonWorkLogRunContentProvider({
      database,
      runId: String(run.id),
      status: 'succeeded',
      triggerKey: String(run.triggerKey),
      queuedAt: String(run.queuedAt)
    })!
    expect(record.actorKey).toBe('zodiac-dragon')
    expect(record.workKey).toBe(`run:${String(run.id)}`)
    expect(record.titleKey).toBe('pages.intelligence.portal.dashboard.workLog.title.dragon.aiAction')
    expect(record.titleParams).toEqual(content.titleParams)
    expect(record.payload).toEqual(content.payload)
    expect(record.moduleId).toBe('ust-rates')
    expect(record.detailRef).toEqual({ runId: run.id })
    database.close()
  })

  it('别人的模块或触发返回 undefined，不替别人的记录编内容', () => {
    expect(buildDragonWorkRecord(context({ triggerKey: 'signal.market-state.range-break-btc', moduleId: 'market-state' }))).toBeUndefined()
    const database = databaseWithRun('market-state', 'signal.market-state.range-break-btc')
    expect(dragonWorkLogRunContentProvider({
      database,
      runId: String(run.id),
      status: 'succeeded',
      triggerKey: 'signal.market-state.range-break-btc',
      queuedAt: String(run.queuedAt)
    })).toBeUndefined()
    database.close()
  })

  it('读数读不到时两条路径同写空对象 + completeness，不写具名占位', () => {
    const database = databaseWithRun('ust-rates')
    database.prepare('update mi_analysis_snapshots set facts_json = ? where id = ?').run('[]', snapshot.id)
    const content = dragonWorkLogRunContentProvider({
      database,
      runId: String(run.id),
      status: 'succeeded',
      triggerKey: String(run.triggerKey),
      queuedAt: String(run.queuedAt)
    })!
    const record = buildDragonWorkRecord({ ...context(), snapshot: { ...snapshot, facts: [] } as never })!
    expect(content).toEqual({ titleParams: {}, payload: { completeness: 'no-reading' } })
    expect(record.titleParams).toEqual(content.titleParams)
    expect(record.payload).toEqual(content.payload)
    database.close()
  })

  it('base 挂上 buildWorkRecord', () => {
    expect(macroResearchAnalysisHookContributions[0]?.base?.buildWorkRecord).toBe(buildDragonWorkRecord)
  })
})
