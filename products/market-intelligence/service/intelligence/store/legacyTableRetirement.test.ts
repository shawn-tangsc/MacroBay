import { mkdtempSync, rmSync, statSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { RETIRED_ANALYSIS_TABLES, retireLegacyAnalysisTables } from './legacyTableRetirement'

/**
 * 退役脚本的四条守卫（设计 §9.3）：备份与大小、五表行数、其余表行数不变、幂等。
 * 全部用临时库断言——真实库在 S5 正段之前一行不动。
 */
let directory: string | undefined

afterEach(() => {
  if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  directory = undefined
})

function seeded(): string {
  directory = mkdtempSync(join(tmpdir(), 'mi-retire-'))
  const path = join(directory, 'market-analysis.sqlite')
  const db = new DatabaseSync(path)
  try {
    db.exec(`create table ${RETIRED_ANALYSIS_TABLES[0]} (id text primary key)`)
    db.exec(`create table ${RETIRED_ANALYSIS_TABLES[1]} (id text primary key)`)
    db.exec(`create table ${RETIRED_ANALYSIS_TABLES[2]} (id text primary key)`)
    db.exec(`create table ${RETIRED_ANALYSIS_TABLES[3]} (id text primary key)`)
    db.exec(`create table ${RETIRED_ANALYSIS_TABLES[4]} (id text primary key)`)
    db.exec('create table mi_analysis_runs (id text primary key)')
    db.exec('create table mi_analysis_trigger_ledger (id text primary key)')
    for (const table of RETIRED_ANALYSIS_TABLES) {
      const rows = table === RETIRED_ANALYSIS_TABLES[0] ? 3 : table === RETIRED_ANALYSIS_TABLES[3] ? 2 : 1
      for (let index = 0; index < rows; index += 1) db.prepare(`insert into ${table} (id) values (?)`).run(`${table}:${index}`)
    }
    for (let index = 0; index < 4; index += 1) db.prepare('insert into mi_analysis_runs (id) values (?)').run(`run:${index}`)
    db.prepare('insert into mi_analysis_trigger_ledger (id) values (?)').run('ledger:0')
  } finally {
    db.close()
  }
  return path
}

describe('退役旧分析表：四条守卫', () => {
  it('备份落盘：路径带 UTC 时刻、大小与跑前整库一致', () => {
    const path = seeded()
    const sizeBefore = statSync(path).size
    const report = retireLegacyAnalysisTables({ databasePath: path, now: () => '2026-12-09T06:00:00.000Z' })

    expect(report.backup.path.endsWith('market-analysis-2026-12-09T06-00-00-000Z.sqlite')).toBe(true)
    expect(existsSync(report.backup.path)).toBe(true)
    expect(report.backup.bytes).toBe(sizeBefore)
  })

  it('五张表逐张报数，按依赖顺序删干净', () => {
    const path = seeded()
    const report = retireLegacyAnalysisTables({ databasePath: path, now: () => '2026-12-09T06:00:00.000Z' })

    expect(report.rows).toEqual({
      [RETIRED_ANALYSIS_TABLES[0]]: 3,
      [RETIRED_ANALYSIS_TABLES[1]]: 1,
      [RETIRED_ANALYSIS_TABLES[2]]: 1,
      [RETIRED_ANALYSIS_TABLES[3]]: 2,
      [RETIRED_ANALYSIS_TABLES[4]]: 1
    })
    expect(report.dropped).toEqual([...RETIRED_ANALYSIS_TABLES])
    expect(report.skipped).toEqual([])
    expect(report.verification).toEqual({ remaining: [], changedTables: [], ok: true })
  })

  it('其余表行数前后一致（账本与运行行一行不丢）', () => {
    const path = seeded()
    retireLegacyAnalysisTables({ databasePath: path, now: () => '2026-12-09T06:00:00.000Z' })

    const db = new DatabaseSync(path)
    try {
      const runs = db.prepare('select count(*) as count from mi_analysis_runs').get() as Record<string, unknown>
      const ledger = db.prepare('select count(*) as count from mi_analysis_trigger_ledger').get() as Record<string, unknown>
      expect(Number(runs.count)).toBe(4)
      expect(Number(ledger.count)).toBe(1)
    } finally {
      db.close()
    }
  })

  it('幂等：连跑两次，第二次五表全 0、不删任何东西、仍判通过', () => {
    const path = seeded()
    retireLegacyAnalysisTables({ databasePath: path, now: () => '2026-12-09T06:00:00.000Z' })
    const second = retireLegacyAnalysisTables({ databasePath: path, now: () => '2026-12-09T06:05:00.000Z' })

    expect(Object.values(second.rows)).toEqual([0, 0, 0, 0, 0])
    expect(second.dropped).toEqual([])
    expect(second.skipped).toEqual([...RETIRED_ANALYSIS_TABLES])
    expect(second.verification.ok).toBe(true)
  })
})
