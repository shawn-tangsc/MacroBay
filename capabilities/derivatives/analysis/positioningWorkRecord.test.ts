import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import type { AnalysisWorkRecordContext } from '@platform/ai/analysis-run/contracts/hooks'
import { seedConclusionWorkLogRow } from '@platform/agent-hall/store/workLogTestSeed'

import { derivativesWorkLogRunContentProvider } from '../store/analysisWorkLogContentOfRun'
import { derivativesAnalysisHookContributions } from './hooks'
import { buildPositioningWorkRecord } from './positioningWorkRecord'

const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T
const run = read<Readonly<Record<string, unknown>>>('run.json').run as Readonly<Record<string, unknown>>
const snapshot = read<Readonly<{ id: string; facts: readonly unknown[] }>>('snapshot.json')
const validateFixture = read<{
  cases: readonly Readonly<{ name: string; raw: string; verdict: Readonly<{ ok: boolean; output?: Record<string, unknown> }> }>[]
}>('validateOutput.json')
const accepted = validateFixture.cases.find(item => item.name === 'accepted-open-interest')!
const output = accepted.verdict.output as {
  conclusion: { summary: string }
}

function context(overrides: Readonly<Record<string, unknown>> = {}): AnalysisWorkRecordContext {
  return {
    run: { ...run, ...overrides } as never,
    now: String(run.queuedAt),
    timeZone: 'Asia/Shanghai',
    snapshot: snapshot as never,
    output
  }
}

function databaseWithRun(moduleId: string): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec(`
    create table mi_analysis_runs (id text primary key, module_id text, snapshot_id text, trigger_key text);
    create table mi_analysis_snapshots (id text primary key, facts_json text);
  `)
  database.prepare('insert into mi_analysis_runs (id, module_id, snapshot_id, trigger_key) values (?, ?, ?, ?)')
    .run(String(run.id), moduleId, snapshot.id, String(run.triggerKey))
  database.prepare('insert into mi_analysis_snapshots (id, facts_json) values (?, ?)')
    .run(snapshot.id, JSON.stringify(snapshot.facts))
  seedConclusionWorkLogRow(database, {
    runId: String(run.id),
    summary: { conclusion: { summary: output.conclusion.summary } },
    occurredAt: String(run.queuedAt)
  })
  return database
}

describe('W2 derivatives buildWorkRecord / 内容 provider', () => {
  it('能力入口导出的 provider 走平台标准入参，内容与 OfRun 一致', () => {
    const database = databaseWithRun('open-interest')
    const content = derivativesWorkLogRunContentProvider({
      database,
      runId: String(run.id),
      status: 'succeeded',
      triggerKey: String(run.triggerKey),
      queuedAt: String(run.queuedAt)
    })
    expect(content?.titleParams?.object).toContain('BTC 永续')
    expect(String(content?.payload?.summary)).toContain('24 小时持仓在减')
    database.close()
  })

  it('buildWorkRecord 与 provider 同一份对象/摘要，且只产内容、不带写库副作用', () => {
    const database = databaseWithRun('open-interest')
    const record = buildPositioningWorkRecord(context())!
    const content = derivativesWorkLogRunContentProvider({
      database,
      runId: String(run.id),
      status: 'succeeded',
      triggerKey: String(run.triggerKey),
      queuedAt: String(run.queuedAt)
    })!
    expect(record.actorKey).toBe('zodiac-dog')
    expect(record.workKey).toBe(`run:${String(run.id)}`)
    expect(record.titleKey).toBe('pages.intelligence.portal.dashboard.workLog.title.dog.aiAction')
    expect(record.titleParams).toEqual(content?.titleParams)
    expect(record.payload).toEqual(content?.payload)
    expect(record.moduleId).toBe('open-interest')
    expect(record.detailRef).toEqual({ runId: run.id })
    database.close()
  })

  it('别人的模块返回 undefined，不替别人的记录编内容', () => {
    expect(buildPositioningWorkRecord(context({ moduleId: 'capital' }))).toBeUndefined()
    const database = databaseWithRun('capital')
    expect(derivativesWorkLogRunContentProvider({
      database,
      runId: String(run.id),
      status: 'succeeded',
      triggerKey: String(run.triggerKey),
      queuedAt: String(run.queuedAt)
    })).toBeUndefined()
    database.close()
  })

  it('读数读不到时两条路径同写空对象 + completeness，不写具名占位', () => {
    const database = databaseWithRun('open-interest')
    database.prepare('update mi_analysis_snapshots set facts_json = ? where id = ?').run('[]', snapshot.id)
    const content = derivativesWorkLogRunContentProvider({
      database,
      runId: String(run.id),
      status: 'succeeded',
      triggerKey: String(run.triggerKey),
      queuedAt: String(run.queuedAt)
    })!
    const record = buildPositioningWorkRecord({
      ...context(),
      snapshot: { ...snapshot, facts: [] } as never
    })!
    expect(content).toEqual({ titleParams: {}, payload: { completeness: 'no-reading' } })
    expect(record.titleParams).toEqual(content?.titleParams)
    expect(record.payload).toEqual(content?.payload)
    database.close()
  })

  it('writes the rule-generated judgement (X7) into payload, never from the model', () => {
    const record = buildPositioningWorkRecord(context())!
    const judgement = record.payload?.judgement as Record<string, unknown>
    expect(judgement.schemaVersion).toBe(1)
    expect(judgement.triggerType).toBe('oi-flush')
    expect(judgement.triggerStrength).toBeNull()
    expect(judgement.positionState).toMatchObject({
      BTC: { state: 'short-covering', missing: [] },
      ETH: { state: 'new-long', missing: [] }
    })
    expect(judgement.watch).toHaveLength(3)
    expect((judgement.watch as readonly Record<string, unknown>[])[0]).toMatchObject({
      readingKey: 'funding-estimated-rate-percent'
    })
    expect((judgement.watch as readonly Record<string, unknown>[])[2]).toMatchObject({
      readingKey: 'liquidation-band-below-distance-pct'
    })
    expect(judgement.scope).toEqual({ venue: 'binance-usdm-futures', assets: ['BTC', 'ETH'], window: '24h' })
    expect(judgement.asOf).toBe(snapshot.facts[0] ? (snapshot.facts[0] as { asOf?: string }).asOf : undefined)
  })

  it('keeps the no-reading row clean: no judgement key when there are no facts', () => {
    const record = buildPositioningWorkRecord({
      ...context(),
      snapshot: { ...snapshot, facts: [] } as never
    })!
    expect(record.payload).toEqual({ completeness: 'no-reading' })
  })

  it('两条分析身份 base 都挂上 buildWorkRecord', () => {
    for (const contribution of derivativesAnalysisHookContributions) {
      expect(contribution.base?.buildWorkRecord).toBe(buildPositioningWorkRecord)
    }
  })
})
