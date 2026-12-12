import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { analysisBodyOf, analysisParagraphsOf, triggerReasonOf } from './analysisBodyReader'

/**
 * 殿详情「分析正文 + 触发原因」读口（用户 2026-12-12）。
 *
 * 守三件能反向变红的事：
 * 1. 段落顺序与空段跳过——真库那条稳定币运行的 `conclusion.change` 是空串，
 *    照直拼就会多一个空段（详情里是一块空白）；
 * 2. 没有摘要 → `undefined`（不造正文）；
 * 3. 触发原因只给键，推不出规则名时给中性档，**任何情况下都不回显触发键原文**。
 */

const T0 = '2026-12-12T11:05:00.000Z'

function seed(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec(`create table mi_analysis_runs (id text primary key, trigger_key text not null);
    create table mi_analysis_summaries (id text primary key, analysis_run_id text not null, version integer not null, payload_json text not null);`)
  return database
}

function insertRun(database: DatabaseSync, runId: string, triggerKey: string): void {
  database.prepare('insert into mi_analysis_runs (id, trigger_key) values (?,?)').run(runId, triggerKey)
}

function insertSummary(database: DatabaseSync, runId: string, payload: unknown, version = 1): void {
  database.prepare('insert into mi_analysis_summaries (id, analysis_run_id, version, payload_json) values (?,?,?,?)')
    .run(`sum-${runId}-${version}`, runId, version, JSON.stringify(payload))
}

/** 真库那条稳定币运行的结构（`change` 是空串、conditions 为空）。 */
const CAPITAL_CONCLUSION = {
  direction: 'bullish',
  change: '',
  causalChain: '稳定币 1 日减少 192,348,106.46 美元，7 日却是净流入 1,030,104,134.54 美元。',
  conditions: [],
  summary: '稳定币总量 280,538,322,451.54 USD，24 小时只减少 192,348,106.46 美元，规模基本没动。'
}

describe('analysisBodyOf：正文段落与触发原因', () => {
  it('段落按读者顺序、空段跳过（change 是空串就不出现）', () => {
    const database = seed()
    insertRun(database, 'run-1', 'signal.capital.stablecoin-daily-arrival')
    insertSummary(database, 'run-1', { conclusion: CAPITAL_CONCLUSION })

    const body = analysisBodyOf(database, 'run-1')
    expect(body?.paragraphs).toEqual([CAPITAL_CONCLUSION.causalChain, CAPITAL_CONCLUSION.summary])
    expect(body?.paragraphs.some(text => text.trim() === '')).toBe(false)
    expect(body?.triggerReason).toEqual({ kind: 'rule', ruleId: 'stablecoin-daily-arrival' })
    database.close()
  })

  it('条件逐条成段，排在结论句之前；同一句不重复出现', () => {
    expect(analysisParagraphsOf({
      change: '这一轮读数整体上行。',
      causalChain: '资金面 → 做市报价 → 永续定价。',
      conditions: ['稳定币 7 日重回净流出。', '  ', '稳定币 7 日重回净流出。'],
      summary: '这一轮读数整体上行。'
    })).toEqual(['这一轮读数整体上行。', '资金面 → 做市报价 → 永续定价。', '稳定币 7 日重回净流出。'])
  })

  it('修正版覆盖首版：取最新版本的摘要', () => {
    const database = seed()
    insertRun(database, 'run-2', 'manual.refresh')
    insertSummary(database, 'run-2', { conclusion: { summary: '首版。' } }, 1)
    insertSummary(database, 'run-2', { conclusion: { summary: '修正版。' } }, 2)

    expect(analysisBodyOf(database, 'run-2')?.paragraphs).toEqual(['修正版。'])
    database.close()
  })

  it('没有摘要 / 摘要坏了 / 没这条运行：都是 undefined，不造正文', () => {
    const database = seed()
    insertRun(database, 'run-3', 'signal.market-state.range-break-btc')
    expect(analysisBodyOf(database, 'run-3')).toBeUndefined()

    database.prepare('insert into mi_analysis_summaries (id, analysis_run_id, version, payload_json) values (?,?,?,?)')
      .run('sum-broken', 'run-3', 1, '{not json')
    expect(analysisBodyOf(database, 'run-3')).toBeUndefined()

    expect(analysisBodyOf(database, 'run-missing')).toBeUndefined()
    database.close()
  })

  it('正文一段都拼不出来时仍给触发原因（正文空数组，不编一句）', () => {
    const database = seed()
    insertRun(database, 'run-4', 'session-slot')
    insertSummary(database, 'run-4', { conclusion: { change: '  ', causalChain: '', conditions: [], summary: '' } })

    expect(analysisBodyOf(database, 'run-4')).toEqual({
      paragraphs: [],
      triggerReason: { kind: 'unnamed' }
    })
    database.close()
  })
})

describe('triggerReasonOf：键与参数，绝不回显 id', () => {
  it('四种形态各自成档', () => {
    expect(triggerReasonOf('signal.news-sentiment.strong-story')).toEqual({ kind: 'rule', ruleId: 'strong-story' })
    expect(triggerReasonOf('schedule.us.open')).toEqual({ kind: 'schedule' })
    expect(triggerReasonOf('manual.refresh')).toEqual({ kind: 'manual' })
    expect(triggerReasonOf('news.manual')).toEqual({ kind: 'manual' })
    expect(triggerReasonOf('macro.actual.first-confirm')).toEqual({ kind: 'unnamed' })
    expect(triggerReasonOf('market-reaction.15m')).toEqual({ kind: 'unnamed' })
  })

  it('任何形态都读不出内部触发键原文', () => {
    for (const key of ['signal.capital.stablecoin-daily-arrival', 'schedule.asia.open', 'manual.refresh', 'macro.actual.first-confirm', '']) {
      expect(JSON.stringify(triggerReasonOf(key))).not.toContain(key === '' ? 'manual' : key)
    }
  })
})
