import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterAll, describe, expect, it } from 'vitest'

import { createCapitalWorkWriter } from './capitalWorkRecordWriter'
import { createCapitalWorkRecordStore } from '../store/capitalWorkRecordStore'

/**
 * 「把记录接进真实运行」这一刀的落点自测：**真实 SQLite 文件**（不是 `:memory:`），
 * 用编排器接线时同形的入参走一遍写入路径，再读出来。
 */
const dir = mkdtempSync(join(tmpdir(), 'capital-work-'))
afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

function writer(logs: string[]) {
  const database = new DatabaseSync(join(dir, 'market-analysis.sqlite'))
  const store = createCapitalWorkRecordStore(database)
  const write = createCapitalWorkWriter({
    append: (record) => store.append(record),
    log: (line) => logs.push(JSON.stringify(line)),
    previousRunOf: (day) => day === null ? null : (store.listByStablecoinDay(day).at(-1)?.runId ?? null)
  })
  return { store, write }
}

describe('工作记录接进真实运行', () => {
  it('一次 capital 运行：写进真库、两档数据日各归各位、日志带 marker', () => {
    const logs: string[] = []
    const { store, write } = writer(logs)
    write({
      runId: 'mi-ar-e2e-capital',
      profileId: 'capital',
      triggerKey: 'signal.capital.stablecoin-daily-arrival',
      asOf: '2026-12-09T00:20:00.000Z',
      modelCalls: 2,
      facts: [
        { metric: 'current-usd', value: 279_000_000_000, observedAt: '2026-12-08T00:00:00.000Z' },
        { metric: 'etf-net-flow-3d-usd', value: -900_000_000, observedAt: '2026-12-05T00:00:00.000Z' }
      ],
      narrative: { direction: '中性偏空', confidence: '中' }
    })
    const saved = store.read('mi-ar-e2e-capital')!
    expect(saved.stablecoinDataDay).toBe('2026-12-08')
    expect(saved.etfTradingDay).toBe('2026-12-05')
    expect(saved.etfWindow3dUsd).toBe(-900_000_000)
    expect(logs.join('\n')).toContain('mi-capital-work-record')
  })

  it('非资金面档不写；写失败只留日志、不抛', () => {
    const { store, write } = writer([])
    write({ runId: 'run-other', profileId: 'fear-greed', triggerKey: 'k', asOf: '2026-12-09T00:20:00.000Z', modelCalls: 1, facts: [] })
    expect(store.read('run-other')).toBeUndefined()

    const logs: string[] = []
    const failing = createCapitalWorkWriter({ append: () => { throw new Error('disk full') }, log: (line) => logs.push(JSON.stringify(line)) })
    expect(() => failing({ runId: 'r', profileId: 'capital', triggerKey: 'k', asOf: '2026-12-09T00:20:00.000Z', modelCalls: 1, facts: [] })).not.toThrow()
    expect(logs.join('\n')).toContain('mi-capital-work-record-failed')
  })
})
