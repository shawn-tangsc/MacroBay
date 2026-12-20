import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import {
  capitalWorkLogContentOfRun,
  capitalWorkLogRunContentProvider,
  parseFacts
} from './capitalWorkLogContentOfRun'

/**
 * 殿上「未羊 · 资金账房」运行行的内容（Chief 2026-12-11）。
 *
 * 守四件事：资金面的运行拿得到对象与摘要；别的模块拿不到（`undefined`，不替别人编内容）；
 * 快照读不到不造数；一条记录一个指标。
 */
function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec('create table mi_analysis_runs (id text primary key, trigger_key text, module_id text, snapshot_id text)')
  db.exec('create table mi_analysis_snapshots (id text primary key, facts_json text)')
  return db
}

function seed(db: DatabaseSync, run: Readonly<{ id: string; triggerKey: string; moduleId: string; facts?: unknown }>): void {
  db.prepare('insert into mi_analysis_snapshots (id, facts_json) values (?, ?)').run(`s-${run.id}`, JSON.stringify(run.facts ?? []))
  db.prepare('insert into mi_analysis_runs (id, trigger_key, module_id, snapshot_id) values (?, ?, ?, ?)')
    .run(run.id, run.triggerKey, run.moduleId, `s-${run.id}`)
}

describe('资金面运行行的对象与摘要', () => {
  it('净流那一行：对象是「指标 · 数值」，摘要是两行（读数 + 松紧）', () => {
    const db = database()
    seed(db, {
      id: 'run-1', triggerKey: 'signal.capital.stablecoin-daily-arrival', moduleId: 'capital',
      facts: [
        { metric: 'current-usd', value: 282_000_000_000 },
        { metric: 'change-7d-usd', value: -1_200_000_000 }
      ]
    })
    const content = capitalWorkLogContentOfRun(db, 'run-1')!
    expect(content.titleParams.object).toContain('·')
    expect(content.titleParams.object).toContain('亿')
    expect(String(content.payload.summary).split('\n')).toHaveLength(2)
    expect(Object.keys(content.titleParams)).toEqual(['object'])
  })

  it('别的模块的运行拿不到内容：返回 undefined，不替别人记', () => {
    const db = database()
    seed(db, { id: 'run-other', triggerKey: 'signal.fear-greed.x', moduleId: 'fear-greed', facts: [] })
    expect(capitalWorkLogContentOfRun(db, 'run-other')).toBeUndefined()
  })

  it('快照读不到 / 事实解不开：不造数（内容函数写「这次没读到」或直接不给）', () => {
    const db = database()
    db.prepare('insert into mi_analysis_runs (id, trigger_key, module_id, snapshot_id) values (?, ?, ?, ?)')
      .run('run-2', 'signal.capital.x', 'capital', null)
    expect(capitalWorkLogContentOfRun(db, 'run-2')).toBeUndefined()
    expect(parseFacts('not-json')).toBeUndefined()
    expect(parseFacts('[{"metric":"current-usd","value":"282B"}]')).toEqual([{ metric: 'current-usd', value: null }])
  })

  it('一条记录一个指标：主指标只出现一次，不把几档拼成一串', () => {
    const db = database()
    seed(db, {
      id: 'run-3', triggerKey: 'signal.etf-flows.etf-flow-anomaly', moduleId: 'etf-flows',
      facts: [{ metric: 'etf-net-flow-3d-usd', value: -480_000_000 }]
    })
    const object = capitalWorkLogContentOfRun(db, 'run-3')!.titleParams.object
    expect(object.split('·')).toHaveLength(2)
  })

  it('平台 WorkLogRunContentProvider 规范入参：直接复用 OfRun，不感知产品', () => {
    const db = database()
    seed(db, {
      id: 'run-4', triggerKey: 'signal.capital.stablecoin-flow-7d', moduleId: 'capital',
      facts: [{ metric: 'current-usd', value: 282_000_000_000 }, { metric: 'change-7d-usd', value: -1_200_000_000 }]
    })
    expect(capitalWorkLogRunContentProvider({
      database: db,
      runId: 'run-4',
      status: 'succeeded',
      triggerKey: 'signal.capital.stablecoin-flow-7d',
      queuedAt: '2026-12-20T00:00:00.000Z'
    })).toEqual(capitalWorkLogContentOfRun(db, 'run-4'))
  })
})
