import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'

import { ANALYSIS_WORK_LOG_OBJECT_UNAVAILABLE, analysisWorkLogContent } from './analysisWorkLogContent'
import { analysisWorkLogContentOfRun } from './analysisWorkLogContentOfRun'

/**
 * 殿上戌狗那两行（Chief 2026-12-11）：内容推导早就写好了，缺的是**接到写点**这一跳。
 *
 * 这一组钉四件：自己两条线的运行读得出真对象；别人的运行一律不认；读数读不到时**库里不出现
 * 具名占位**（对象留空 + `completeness`）；结论只用这次运行自己那句。
 */
function makeDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec(`
    create table mi_analysis_runs (id text primary key, module_id text, snapshot_id text, trigger_key text);
    create table mi_analysis_snapshots (id text primary key, facts_json text);
    create table mi_analysis_summaries (analysis_run_id text, payload_json text, created_at text);
  `)
  return database
}

function addRun(
  database: DatabaseSync,
  input: Readonly<{ runId: string; moduleId: string; triggerKey?: string; facts?: readonly unknown[]; conclusion?: string }>
): void {
  const snapshotId = `snap-${input.runId}`
  database.prepare('insert into mi_analysis_runs (id, module_id, snapshot_id, trigger_key) values (?, ?, ?, ?)').run(input.runId, input.moduleId, snapshotId, input.triggerKey ?? '')
  database.prepare('insert into mi_analysis_snapshots (id, facts_json) values (?, ?)').run(snapshotId, JSON.stringify(input.facts ?? []))
  if (input.conclusion !== undefined) {
    database.prepare('insert into mi_analysis_summaries (analysis_run_id, payload_json, created_at) values (?, ?, ?)')
      .run(input.runId, JSON.stringify({ conclusion: { summary: input.conclusion } }), '2026-12-11T00:00:00.000Z')
  }
}

describe('殿上戌狗那一行的内容：从这次运行自己的快照与结论取', () => {
  let database: DatabaseSync
  beforeEach(() => { database = makeDatabase() })

  it('费率反转：对象是币种 + 这次读数，摘要答谁付谁并带上一句结论', () => {
    addRun(database, {
      runId: 'run-funding',
      moduleId: 'funding-rate',
      triggerKey: 'signal.funding-rate.funding-sign-flip',
      facts: [{ metric: 'funding-rate-percent', value: -0.001243, subject: 'BTC' }],
      conclusion: '空头在付钱给多头。'
    })
    const content = analysisWorkLogContentOfRun(database, 'run-funding')
    // 对象读得出来：币种 + 这次读数（措辞由内容函数一处决定，这里钉读数与币种，不锁死句式）。
    expect(content?.titleParams.object).toContain('BTC')
    expect(content?.titleParams.object).toContain('-0.001243%')
    expect(content?.payload.summary).toContain('负费率：空头付给多头')
    // 摘要最多两行（「；」分段）；第二行由内容函数一处决定，这里只钉形状不锁句式。
    expect(String(content?.payload.summary).split('；').length).toBeLessThanOrEqual(2)
  })

  it('持仓：对象带名义额与 24 小时变化，摘要先答在加还是在减', () => {
    addRun(database, {
      runId: 'run-oi',
      moduleId: 'open-interest',
      facts: [
        { metric: 'open-interest-notional-usd', value: 5_254_000_000, subject: 'BTC' },
        { metric: 'open-interest-change-24h-pct', value: -5.96, subject: 'BTC' }
      ],
      conclusion: '价跌仓减，多头被清算。'
    })
    const content = analysisWorkLogContentOfRun(database, 'run-oi')
    expect(content?.titleParams.object).toContain('BTC')
    expect(content?.titleParams.object).toContain('52.5 亿美元')
    expect(content?.titleParams.object).toContain('-5.96%')
    expect(content?.payload.summary).toContain('24 小时持仓在减')
  })

  it('别人的运行一律不认：返回 undefined，写点照旧走通用推导', () => {
    addRun(database, { runId: 'run-capital', moduleId: 'capital', facts: [] })
    expect(analysisWorkLogContentOfRun(database, 'run-capital')).toBeUndefined()
    expect(analysisWorkLogContentOfRun(database, 'run-missing')).toBeUndefined()
  })

  it('读数读不到：库里不出现具名占位，只留空对象 + completeness', () => {
    addRun(database, { runId: 'run-empty', moduleId: 'open-interest', facts: [] })
    const content = analysisWorkLogContentOfRun(database, 'run-empty')
    expect(content?.titleParams).toEqual({})
    expect(content?.payload).toEqual({ completeness: 'no-reading' })
    // 占位常量本身仍是「没读到」在内容层的写法，但它一步都不许进库。
    expect(JSON.stringify(content)).not.toContain(ANALYSIS_WORK_LOG_OBJECT_UNAVAILABLE)
    // 红证用：内容函数确实会在这一支返回占位，转换发生在 OfRun 这一层。
    expect(analysisWorkLogContent({ moduleId: 'open-interest', readings: [] } as never).titleParams.object)
      .toBe(ANALYSIS_WORK_LOG_OBJECT_UNAVAILABLE)
  })

  it('快照坏掉（不是 JSON / 不是数组）：不造数，按「没读到」处理', () => {
    database.prepare('insert into mi_analysis_runs (id, module_id, snapshot_id) values (?, ?, ?)').run('run-bad', 'funding-rate', 'snap-bad')
    database.prepare('insert into mi_analysis_snapshots (id, facts_json) values (?, ?)').run('snap-bad', 'not-json')
    const content = analysisWorkLogContentOfRun(database, 'run-bad')
    expect(content?.titleParams).toEqual({})
    expect(content?.payload).toEqual({ completeness: 'no-reading' })
  })
})
