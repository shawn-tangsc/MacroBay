import { describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'

import { createMarketAnalysisRepository } from './marketAnalysisRepository'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { dragonWorkLogContentOf, dragonWorkLogContentOfRun } from '@capabilities/macro-research'

/**
 * 殿上辰龙那一行的**对象与摘要**（Chief 2026-12-11：`title_params_json` / `payload_json` 不能是 `{}`）。
 *
 * 守四件能反向变红的事：
 * 1. 曲线触发的运行，对象是「美债 10Y · 读数」，不是「对象未提供」；
 * 2. 摘要最多两行：一句读数 + 一句这行的结论；没有结论就只留读数那一行；
 * 3. 读数读不到 → 对象与摘要都不写，只写 `completeness = 'no-reading'`，**不许出现具名占位串**；
 * 4. 非辰龙的触发键不在这只手上编内容（返回 undefined，由写点按别的线走）。
 */
const RATES = [
  { metric: 'us-10y-yield', value: 4.32, unit: 'percent' },
  { metric: 'us-10y-yield-change-1d', value: -9, unit: 'bp' },
  { metric: 'us-2y-yield', value: 4.78, unit: 'percent' },
  { metric: 'us-2y-yield-change-1d', value: -5, unit: 'bp' },
  { metric: 'us-10y-real-yield', value: 2.81, unit: 'percent' },
  { metric: 'us-10y-2y-term-spread', value: 14, unit: 'bp' }
] as const

const VERDICT = '长端下行压住美元指数，风险资产的折现成本略降。'

describe('殿上辰龙那一行：对象 + 摘要', () => {
  it('曲线触发：对象是「美债 10Y · 4.32%」，摘要是读数一句 + 结论一句', () => {
    const content = dragonWorkLogContentOf({
      triggerKey: 'signal.ust-rates.curve-shift',
      facts: RATES,
      conclusion: { summary: VERDICT }
    })
    expect(content?.titleParams.object).toBe('美债 10Y · 4.32%')
    const lines = content!.payload.summary!.split('\n')
    expect(lines).toHaveLength(2)
    // 标题已经是「美债 10Y · 4.32%」，摘要第一行只给变动，不把对象重写一遍。
    expect(lines[0]).toBe('单日 −9bp')
    expect(content!.payload.summary).not.toContain('美债 10Y')
    expect(content!.payload.summary).not.toContain('4.32%')
    expect(lines[1]).toBe(VERDICT)
  })

  it('10 年期读数缺席时退到 2 年期，不拼一个假的 10 年读数', () => {
    const content = dragonWorkLogContentOf({
      triggerKey: 'signal.ust-rates.curve-shift',
      facts: RATES.filter((fact) => !fact.metric.startsWith('us-10y-yield')),
      conclusion: { summary: VERDICT }
    })
    expect(content?.titleParams.object).toBe('美债 2Y · 4.78%')
  })

  it('整组美债读数都缺席：对象与摘要都留空，只留 completeness，不写任何占位串', () => {
    const content = dragonWorkLogContentOf({
      triggerKey: 'signal.ust-rates.curve-shift',
      facts: [],
      conclusion: { summary: VERDICT }
    })
    expect(content?.titleParams.object).toBeUndefined()
    expect(content?.payload.summary).toBeUndefined()
    expect(content?.payload.completeness).toBe('no-reading')
    const stored = JSON.stringify(content)
    for (const placeholder of ['读数未取到', '对象未提供', '结论未提供']) {
      expect(stored).not.toContain(placeholder)
    }
  })

  it('利率路径触发：对象是会议概率，摘要仍是一句读数 + 一句结论', () => {
    const content = dragonWorkLogContentOf({
      triggerKey: 'signal.ust-rates.policy-path-repricing',
      facts: [{ metric: 'policy-implied-probability', value: 72, unit: 'percent' }],
      conclusion: { summary: VERDICT }
    })
    expect(content?.titleParams.object).toBe('利率路径 · 72%')
    expect(content?.payload.summary?.split('\n')).toHaveLength(2)
  })

  it('利率路径读数也缺席时，同样只留 completeness', () => {
    const content = dragonWorkLogContentOf({
      triggerKey: 'signal.ust-rates.policy-path-repricing',
      facts: [],
      conclusion: { summary: VERDICT }
    })
    expect(content?.titleParams.object).toBeUndefined()
    expect(content?.payload.summary).toBeUndefined()
    expect(content?.payload.completeness).toBe('no-reading')
  })

  it('没有结论时只留变动那一行，不写占位句', () => {
    const content = dragonWorkLogContentOf({
      triggerKey: 'signal.ust-rates.curve-shift',
      facts: RATES,
      conclusion: {}
    })
    const lines = content!.payload.summary!.split('\n')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toBe('单日 −9bp')
    expect(content!.payload.completeness).toBeUndefined()
    expect(JSON.stringify(content)).not.toContain('结论未提供')
  })

  it('摘要里不出现触发器的内部字段名（那是给模型判断用的账本，不是读者话）', () => {
    const content = dragonWorkLogContentOf({
      triggerKey: 'signal.ust-rates.curve-shift',
      facts: RATES,
      conclusion: { summary: VERDICT }
    })
    const text = `${content?.titleParams.object}\n${content?.payload.summary}`
    for (const internal of ['change10yBp', 'threshold10yBp', '规则未记录', 'signal.ust-rates']) {
      expect(text).not.toContain(internal)
    }
  })

  it('不是辰龙的触发键不接：市场状态的行不在这只手上编内容', () => {
    expect(dragonWorkLogContentOf({
      triggerKey: 'signal.market-state.range-break-btc',
      facts: RATES,
      conclusion: { summary: VERDICT }
    })).toBeUndefined()
  })
})

const T0 = '2026-12-10T21:46:00.000Z'

/** 真库那两行空 `{}` 的同一种运行：曲线触发、快照里有美债读数、摘要里有结论。 */
function seedRun(database: DatabaseSync, input: Readonly<{
  runId: string
  triggerKey: string
  moduleId: string | null
  facts: readonly Record<string, unknown>[]
  summary: Record<string, unknown> | null
}>): void {
  database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    's1', 1, 'g1', T0, T0, 'h1', 'p1', JSON.stringify(input.facts), '[]', '[]', '[]', '{}', T0, '1')
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,analysis_kind,module_id,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at,started_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    input.runId, 1, 'market', input.moduleId, 'g1', 's1', 'h1', 'initial', input.triggerKey,
    `idem:${input.runId}`, 'succeeded', 1, '1', '1', '1', 1, T0, T0)
  if (input.summary !== null) {
    database.prepare(`insert into mi_analysis_summaries
      (id,schema_version,analysis_kind,analysis_run_id,event_group_id,version,payload_json,evidence_refs_json,created_at)
      values (?,?,?,?,?,?,?,?,?)`).run(
      'sum-1', 3, 'market', input.runId, 'g1', 1, JSON.stringify(input.summary), '[]', T0)
  }
}

function freshDatabase(): DatabaseSync {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  // 仓库构造即建表（与写点用例同一做法），这里只要那三张读回用的表。
  createMarketAnalysisRepository({ storage: sqlite })
  sqlite.database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'market', 'm1', T0, T0, T0, '[]', 0, 0, 1, T0, T0)
  return sqlite.database
}

describe('写点调用口：从这条运行自己的库读回内容', () => {
  it('曲线运行：对象＝美债 10Y · 4.32%，摘要＝读数 + 这条运行的结论', () => {
    const database = freshDatabase()
    seedRun(database, {
      runId: 'run-curve', triggerKey: 'signal.ust-rates.curve-shift', moduleId: 'ust-rates',
      facts: [
        { metric: 'us-10y-yield', value: 4.32, unit: 'percent' },
        { metric: 'us-10y-yield-change-1d', value: -9, unit: 'bp' }
      ],
      summary: { conclusion: { summary: '长端下行压住美元指数，风险资产的折现成本略降。' } }
    })
    const content = dragonWorkLogContentOfRun(database, 'run-curve')
    expect(content?.titleParams.object).toBe('美债 10Y · 4.32%')
    expect(content?.payload.summary).toContain('长端下行压住美元指数')
    expect(content?.payload.summary?.split('\n')).toHaveLength(2)
    database.close()
  })

  it('摘要缺 `conclusion` 时用四段式的「接下来」兜底，不写空、不写内部串', () => {
    const database = freshDatabase()
    seedRun(database, {
      runId: 'run-narrative', triggerKey: 'signal.ust-rates.curve-shift', moduleId: 'ust-rates',
      facts: [{ metric: 'us-10y-yield', value: 4.92, unit: 'percent' }],
      summary: { sessionNarrative: { kind: 'ust-rates', expectation: '情景：若美元继续走强，风险资产承压。' } }
    })
    const content = dragonWorkLogContentOfRun(database, 'run-narrative')
    expect(content?.titleParams.object).toBe('美债 10Y · 4.92%')
    expect(content?.payload.summary).toContain('情景：若美元继续走强')
    expect(content?.payload.summary).not.toContain('change10yBp')
    database.close()
  })

  it('不属于辰龙的运行返回 undefined（别的线不在这一手上编内容）', () => {
    const database = freshDatabase()
    seedRun(database, {
      runId: 'run-rat', triggerKey: 'signal.market-state.range-break-btc', moduleId: 'market-state',
      facts: [{ metric: 'us-10y-yield', value: 4.32, unit: 'percent' }],
      summary: { conclusion: { summary: '子鼠的结论。' } }
    })
    expect(dragonWorkLogContentOfRun(database, 'run-rat')).toBeUndefined()
    database.close()
  })
})
