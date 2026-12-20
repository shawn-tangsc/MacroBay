import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import type { AnalysisWorkRecordContext } from '@platform/ai/analysis-run/contracts/hooks'

import { marketStateRuleWorkLogContentOf } from '../store/marketStateRuleWorkLogContent'
import { marketStateWorkLogRunContentProvider } from '../store/marketStateWorkLogContentOfRun'
import { marketWatchAnalysisHookContributions } from './hooks'
import { buildMarketStateWorkRecord } from './marketStateWorkRecord'

const goldenDir = new URL('./__fixtures__/golden/', import.meta.url)
const readGolden = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, goldenDir), 'utf8')) as T

type GoldenCase = Readonly<{
  id: string
  triggerKey: string
  run: Record<string, unknown>
  snapshot: Record<string, unknown>
}>
const input = readGolden<{
  cases: readonly GoldenCase[]
  rawOutputs: readonly Readonly<{ id: string; raw: string }>[]
}>('marketStateGolden.input.json')
const records = readGolden<Record<string, {
  committed: readonly { summary: Record<string, unknown> }[]
  workRecord: Record<string, unknown>
}>>('marketStateGolden.records.pre.json')
const validOutput = JSON.parse(input.rawOutputs.find(item => item.id === 'valid')!.raw) as Record<string, unknown>

function recordContext(c: GoldenCase, overrides: Readonly<Record<string, unknown>> = {}): AnalysisWorkRecordContext {
  return {
    run: { ...c.run, ...overrides } as never,
    now: String(c.run.queuedAt),
    timeZone: 'Asia/Shanghai',
    snapshot: c.snapshot as never,
    output: validOutput
  }
}

function databaseWithRun(c: GoldenCase, moduleId = 'market-state'): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec(`
    create table mi_analysis_runs (id text primary key, module_id text, trigger_key text);
    create table mi_analysis_summaries (analysis_run_id text, payload_json text, version integer, created_at text);
  `)
  database.prepare('insert into mi_analysis_runs (id, module_id, trigger_key) values (?, ?, ?)')
    .run(String(c.run.id), moduleId, c.triggerKey)
  const summary = records[c.id]!.committed[0]!.summary
  database.prepare('insert into mi_analysis_summaries (analysis_run_id, payload_json, version, created_at) values (?, ?, ?, ?)')
    .run(String(c.run.id), JSON.stringify(summary), 1, String(summary.createdAt))
  return database
}

describe('W2 market-watch buildWorkRecord / 运行内容 provider', () => {
  it.each(input.cases.map(c => [c.id, c] as const))('%s：buildWorkRecord 与切前工作记录基线同内容', (_id, c) => {
    const golden = records[c.id]!.workRecord
    const record = buildMarketStateWorkRecord(recordContext(c))
    expect(record).toBeDefined()
    expect(record).toMatchObject({
      actorKey: golden.actorKey,
      workKey: golden.workKey,
      titleKey: golden.titleKey,
      moduleId: golden.moduleId,
      detailRef: golden.detailRef
    })
    expect(record?.titleParams).toEqual(golden.titleParams)
    expect(record?.payload).toEqual(golden.payload)
  })

  it.each(input.cases.map(c => [c.id, c] as const))('%s：provider 走平台标准入参，内容与 buildWorkRecord 同源', (_id, c) => {
    const database = databaseWithRun(c)
    const content = marketStateWorkLogRunContentProvider({
      database,
      runId: String(c.run.id),
      status: 'succeeded',
      triggerKey: c.triggerKey,
      queuedAt: String(c.run.queuedAt)
    })
    const golden = records[c.id]!.workRecord
    expect(content).toEqual({
      ...(golden.titleParams === undefined ? {} : { titleParams: golden.titleParams }),
      payload: golden.payload
    })
    const record = buildMarketStateWorkRecord(recordContext(c))!
    expect(record.titleParams).toEqual(content?.titleParams)
    expect(record.payload).toEqual(content?.payload)
    database.close()
  })

  it('别人的模块返回 undefined：不替别人的记录编内容', () => {
    const c = input.cases[0]!
    expect(buildMarketStateWorkRecord(recordContext(c, { moduleId: 'ust-rates' }))).toBeUndefined()
    const database = databaseWithRun(c, 'ust-rates')
    expect(marketStateWorkLogRunContentProvider({
      database,
      runId: String(c.run.id),
      status: 'succeeded',
      triggerKey: c.triggerKey,
      queuedAt: String(c.run.queuedAt)
    })).toBeUndefined()
    database.close()
  })

  it('读不到摘要或解析失败：provider 返回 undefined，交给写点走通用推导', () => {
    const c = input.cases[0]!
    const database = databaseWithRun(c)
    database.prepare('update mi_analysis_summaries set payload_json = ? where analysis_run_id = ?').run('{bad-json', String(c.run.id))
    expect(marketStateWorkLogRunContentProvider({
      database,
      runId: String(c.run.id),
      status: 'succeeded',
      triggerKey: c.triggerKey,
      queuedAt: String(c.run.queuedAt)
    })).toBeUndefined()
    database.prepare('delete from mi_analysis_summaries where analysis_run_id = ?').run(String(c.run.id))
    expect(marketStateWorkLogRunContentProvider({
      database,
      runId: String(c.run.id),
      status: 'succeeded',
      triggerKey: c.triggerKey,
      queuedAt: String(c.run.queuedAt)
    })).toBeUndefined()
    database.close()
  })

  it('base 挂上 buildWorkRecord', () => {
    expect(marketWatchAnalysisHookContributions[0]?.base?.buildWorkRecord).toBe(buildMarketStateWorkRecord)
  })
})

describe('W1 market-watch 规则触发行纯内容函数', () => {
  const evidence = {
    window: { unit: 'buckets', amount: 1, bucketMs: 900_000 },
    values: { close: 46_921.7, rangeHigh: 48_750, rangeLow: 47_812.2, thresholdPercent: 0.8, observedPercent: -1.8522, excessPercent: 1.0522 }
  }

  it('规范入参（规则键 + 已解析证据）与账本读口同一份对象与摘要', () => {
    const content = marketStateRuleWorkLogContentOf({
      triggerRuleId: 'signal.market-state.range-break-btc',
      evidence
    })
    expect(content?.object).toBe('BTC · 跌破近三日下沿 1.1%')
    expect(content?.summary).toContain('46,921.7')
  })

  it('证据或规则键不对返回 undefined，不编内容', () => {
    expect(marketStateRuleWorkLogContentOf({ triggerRuleId: 'signal.market-state.range-break-btc', evidence: undefined })).toBeUndefined()
    expect(marketStateRuleWorkLogContentOf({ triggerRuleId: 'signal.capital.stablecoin-outflow', evidence })).toBeUndefined()
    expect(marketStateRuleWorkLogContentOf({
      triggerRuleId: 'signal.market-state.sharp-move-eth',
      evidence: { values: {} }
    })).toBeUndefined()
  })
})
