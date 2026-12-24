import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { seedConclusionWorkLogRow } from '@platform/agent-hall/store/workLogTestSeed'
import type { AnalysisWorkRecordContext } from '@platform/ai/analysis-run/contracts/hooks'

import { fearGreedWorkLogRunContentProvider } from './fearGreedWorkLogContentOfRun'
import { buildFearGreedWorkRecord } from './fearGreedWorkRecord'
import { sentimentAnalysisHookContributions } from './hooks'

/**
 * W2（§4.1.15）sentiment `buildWorkRecord` / 运行内容 provider 规范入参。
 *
 * 期望值取自切前实跑 golden：provider 与钩子同走 `fearGreedWorkLogContentOfReadings` 一份投影，
 * 都只产内容、不写库，也不替别的模块编内容。
 */
const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T

const input = read<{ run: Readonly<Record<string, unknown>> }>('run.json')
const snapshot = read<AnalysisWorkRecordContext['snapshot']>('snapshot.json')
const records = read<{
  committed: { summary: Readonly<Record<string, unknown>> }
  workRecord: {
    workLogContent: Readonly<{ titleParams: Readonly<Record<string, string>>; payload: Readonly<Record<string, unknown>> }>
  }
}>('records.json')

const EXPECTED_CONTENT = records.workRecord.workLogContent

function contextOf(overrides: Readonly<Record<string, unknown>> = {}, output: unknown = records.committed.summary): AnalysisWorkRecordContext {
  return {
    run: { ...input.run, ...overrides } as never,
    now: String(input.run.queuedAt),
    timeZone: 'Asia/Shanghai',
    snapshot,
    output
  }
}

function databaseOf(moduleId: string | null, summary: Readonly<Record<string, unknown>> | undefined): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec('create table mi_analysis_runs (id text, module_id text, snapshot_id text)')
  database.exec('create table mi_analysis_snapshots (id text, facts_json text)')
  database.prepare('insert into mi_analysis_runs (id, module_id, snapshot_id) values (?, ?, ?)').run(
    String(input.run.id), moduleId, String(input.run.snapshotId)
  )
  // 读数只在本次运行快照里（真库形状）；摘要里没有 facts。
  database.prepare('insert into mi_analysis_snapshots (id, facts_json) values (?, ?)').run(
    String(input.run.snapshotId), JSON.stringify(snapshot.facts)
  )
  if (summary !== undefined) seedConclusionWorkLogRow(database, { runId: String(input.run.id), summary })
  return database
}

describe('W2 sentiment buildWorkRecord / 内容 provider', () => {
  it('provider 走平台标准入参，内容与切前 workRecord 基线一致', () => {
    const database = databaseOf('fear-greed', records.committed.summary)
    const content = fearGreedWorkLogRunContentProvider({
      database,
      runId: String(input.run.id),
      status: 'succeeded',
      triggerKey: String(input.run.triggerKey),
      queuedAt: String(input.run.queuedAt)
    })
    expect(content).toEqual(EXPECTED_CONTENT)
    expect(content?.titleParams).toEqual({ object: '恐惧贪婪 29 · 恐惧档' })
    expect(String(content?.payload?.summary)).toContain('较上次发布 +1 点')
    database.close()
  })

  it('buildWorkRecord 与 provider 同一份 payload，含 actor，只产内容、不带写库副作用', () => {
    const record = buildFearGreedWorkRecord(contextOf())!
    expect(record.actorKey).toBe('zodiac-tiger')
    expect(record.workKey).toBe(`run:${String(input.run.id)}`)
    expect(record.titleKey).toBe('pages.intelligence.portal.dashboard.workLog.title.tiger.aiAction')
    expect(record.titleParams).toEqual(EXPECTED_CONTENT.titleParams)
    expect(record.payload).toEqual(EXPECTED_CONTENT.payload)
    expect(record.moduleId).toBe('fear-greed')
    expect(record.detailRef).toEqual({ runId: String(input.run.id) })
  })

  it('一句判断只取本次输出 sessionNarrative.expectation 的首句', () => {
    const record = buildFearGreedWorkRecord(contextOf({}, {
      ...records.committed.summary,
      sessionNarrative: { expectation: '情绪已转到贪婪，但资金面没有跟上。若费率转正，这条判断作废。' }
    }))!
    expect(String(record.payload?.summary)).toContain('判断：情绪已转到贪婪，但资金面没有跟上。')
    expect(String(record.payload?.summary)).not.toContain('若费率转正')
  })

  it('没有读数时两侧都写 completeness 且不造对象', () => {
    const emptySnapshot = { ...snapshot, facts: [] }
    const record = buildFearGreedWorkRecord({ ...contextOf(), snapshot: emptySnapshot })!
    expect(record.titleParams).toEqual({})
    expect(record.payload).toEqual({ completeness: 'no-reading' })
  })

  it('别人的模块/运行返回 undefined：不替别的记录编内容', () => {
    expect(buildFearGreedWorkRecord(contextOf({ moduleId: 'market-state' }))).toBeUndefined()
    expect(buildFearGreedWorkRecord(contextOf({ moduleId: null }))).toBeUndefined()
    const otherDatabase = databaseOf('market-state', records.committed.summary)
    expect(fearGreedWorkLogRunContentProvider({
      database: otherDatabase,
      runId: String(input.run.id),
      status: 'succeeded',
      triggerKey: 'signal.market-state.range-break-btc',
      queuedAt: String(input.run.queuedAt)
    })).toBeUndefined()
    otherDatabase.close()
  })

  it('base 挂上 buildWorkRecord', () => {
    expect(sentimentAnalysisHookContributions[0]?.base?.buildWorkRecord).toBe(buildFearGreedWorkRecord)
  })
})
