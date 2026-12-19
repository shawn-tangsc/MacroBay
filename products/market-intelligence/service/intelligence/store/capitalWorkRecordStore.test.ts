import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { capitalWorkGaps } from '@capabilities/funds-ledger'
import {
  capitalWorkGapReasons,
  capitalWorkRecordPolicy,
  createCapitalWorkRecordStore,
  type CapitalWorkRecord
} from '@capabilities/funds-ledger'

/**
 * 未羊的工作记录：一行一次工作、append-only、`previous_run_id` 串起来。
 *
 * 这些用例守的是设计里那几条**能反向变红**的差别：
 * 同一天跑两次必须是两行（覆盖就丢一次工作的证据）；周末没有交易日与读不到必须是两个 reason
 * （混成一个，「确实没有」就被画成「拿不到」）；版本区间外的行必须读不动（不许画成「没有」）。
 */
function database(): DatabaseSync {
  return new DatabaseSync(':memory:')
}

function record(overrides: Partial<CapitalWorkRecord> = {}): CapitalWorkRecord {
  return {
    runId: 'run-1',
    profile: 'capital',
    stablecoinDataDay: '2026-12-07',
    stablecoinTotalUsd: 278_599_000_000,
    stablecoinChange1dUsd: 462_000_000,
    stablecoinChange7dUsd: -1_200_000_000,
    stablecoinChange30dUsd: -8_000_000_000,
    stablecoinChange1dPercent: 0.166,
    stablecoinChange7dPercent: -0.43,
    stablecoinChange30dPercent: -2.79,
    stablecoinTodayTotalUsd: 279_100_000_000,
    stablecoinCoveredDays: 31,
    etfTradingDay: '2026-12-04',
    etfBtcNetFlowUsd: -480_000_000,
    etfEthNetFlowUsd: -60_000_000,
    etfWindow3dUsd: -900_000_000,
    etfWindow5dUsd: null,
    etfWindow20dUsd: null,
    etfCoveredSessions: 2,
    etfRequiredSessions: 5,
    etfSourceId: 'cryptoetf-etf-flows',
    asOf: '2026-12-07T00:20:00.000Z',
    gaps: [],
    trigger: { ruleId: 'stablecoin-daily-arrival', dataDay: '2026-12-07' },
    sections: { flow: '钱在进。', persistence: '一天，谈不上持续。', divergence: '', judgement: '中性偏多。', action: '先不动。' },
    previousRunId: null,
    createdAt: '2026-12-07T00:20:05.000Z',
    ...overrides
  }
}

describe('工作记录：一行一次，不覆盖', () => {
  it('同一天两次（补跑）：两行都在，previous_run_id 串起来，顺链能读出跑过几次', () => {
    const store = createCapitalWorkRecordStore(database())
    store.append(record({ runId: 'run-1' }))
    store.append(record({
      runId: 'run-2',
      previousRunId: 'run-1',
      trigger: { ruleId: 'stablecoin-daily-arrival', dataDay: '2026-12-07', retry: true },
      createdAt: '2026-12-07T02:20:05.000Z'
    }))

    expect(store.read('run-1')?.runId).toBe('run-1')
    expect(store.read('run-2')?.previousRunId).toBe('run-1')
    const chain = store.chain('run-2', 10)
    expect(chain.map((entry) => entry.runId)).toEqual(['run-2', 'run-1'])
    expect(store.listByStablecoinDay('2026-12-07')).toHaveLength(2)
  })

  it('同一个 run 重复写是装配错误：抛出来，不悄悄覆盖前一行', () => {
    const store = createCapitalWorkRecordStore(database())
    store.append(record({ runId: 'run-1' }))
    expect(() => store.append(record({ runId: 'run-1', asOf: '2026-12-07T03:00:00.000Z' }))).toThrow()
    expect(store.read('run-1')?.asOf).toBe('2026-12-07T00:20:00.000Z')
  })

  it('修订那一行带着 revision，第三次到达记 skipped 的原因', () => {
    const store = createCapitalWorkRecordStore(database())
    store.append(record({
      runId: 'run-rev',
      trigger: { ruleId: 'stablecoin-daily-arrival', dataDay: '2026-12-07', revision: { key: 'netFlowUsd', previous: -1_200_000_000, current: -600_000_000 } },
      gaps: [{ leg: 'etf-btc', reason: 'revision-cap-reached' }]
    }))
    const saved = store.read('run-rev')!
    expect(saved.trigger.revision).toEqual({ key: 'netFlowUsd', previous: -1_200_000_000, current: -600_000_000 })
    expect(saved.gaps).toEqual([{ leg: 'etf-btc', reason: 'revision-cap-reached' }])
  })

  it('两个数据日分开存：稳定币 UTC 日与 ETF 交易日各一格', () => {
    const store = createCapitalWorkRecordStore(database())
    store.append(record())
    const saved = store.read('run-1')!
    expect(saved.stablecoinDataDay).toBe('2026-12-07')
    expect(saved.etfTradingDay).toBe('2026-12-04')
  })

  it('版本区间外的行读不动：未来版本与过老版本都返回 undefined，不画成「没有这次工作」', () => {
    const db = database()
    const store = createCapitalWorkRecordStore(db)
    store.append(record({ runId: 'run-current' }))
    store.append(record({ runId: 'run-future' }))
    store.append(record({ runId: 'run-old' }))
    db.prepare(`UPDATE ${capitalWorkRecordPolicy.table} SET schema_version = ? WHERE run_id = ?`).run(capitalWorkRecordPolicy.schemaVersion + 1, 'run-future')
    db.prepare(`UPDATE ${capitalWorkRecordPolicy.table} SET schema_version = ? WHERE run_id = ?`).run(capitalWorkRecordPolicy.minimumSupportedVersion - 1, 'run-old')
    expect(store.read('run-future')).toBeUndefined()
    expect(store.read('run-old')).toBeUndefined()
    expect(store.read('run-current')).toBeDefined()
  })
})

describe('缺口：周末没有数 ≠ 读不到', () => {
  const okEtf = { state: 'available' as const, coveredSessions: 5, requiredSessions: 5 }
  const okStablecoin = { state: 'available' as const, coveredDays: 31, requiredDays: 31 }

  it('周末区间：no-sessions，不是 source-unreadable', () => {
    // 12-05 周六、12-06 周日：区间里一个交易日都没有。
    const gaps = capitalWorkGaps({
      stablecoin: okStablecoin,
      etf: { ...okEtf, coveredSessions: 0, requiredSessions: 1, window: { from: '2026-12-05', to: '2026-12-06' } }
    })
    expect(gaps.map((entry) => entry.reason)).toEqual(['no-sessions', 'no-sessions'])
    expect(gaps.every((entry) => entry.reason !== 'source-unreadable')).toBe(true)
  })

  it('读失败：两个 reason 必须不同（source-unreadable 不能跟 no-sessions 混）', () => {
    const failed = capitalWorkGaps({ stablecoin: okStablecoin, etf: { ...okEtf, state: 'unavailable' } })
    expect(failed.map((entry) => entry.reason)).toEqual(['source-unreadable', 'source-unreadable'])
    const weekend = capitalWorkGaps({
      stablecoin: okStablecoin,
      etf: { ...okEtf, coveredSessions: 0, requiredSessions: 1, window: { from: '2026-12-05', to: '2026-12-06' } }
    })
    expect(new Set([...failed, ...weekend].map((entry) => entry.reason)).size).toBe(2)
    // 同一条腿**只报最先成立的那一条**：读不到时不再同时报「窗口不够」。
    expect(failed).toHaveLength(2)
  })

  it('窗口没凑齐：not-yet 带覆盖数，不写成「没有数据」', () => {
    const gaps = capitalWorkGaps({
      stablecoin: { ...okStablecoin, coveredDays: 4, requiredDays: 8 },
      etf: { ...okEtf, coveredSessions: 2 }
    })
    expect(gaps).toEqual([
      { leg: 'stablecoin', reason: 'not-yet', detail: '4/8' },
      { leg: 'etf-btc', reason: 'not-yet', detail: '2/5' },
      { leg: 'etf-eth', reason: 'not-yet', detail: '2/5' }
    ])
  })

  it('没有窗口就不敢判 no-sessions：退回 not-yet（判据不许靠猜）', () => {
    const gaps = capitalWorkGaps({ stablecoin: okStablecoin, etf: { ...okEtf, coveredSessions: 0, requiredSessions: 1 } })
    expect(gaps.map((entry) => entry.reason)).toEqual(['not-yet', 'not-yet'])
  })

  it('源头关掉是「没有」不是「读不到」：source-disabled 与 source-unreadable 两个值', () => {
    const disabled = capitalWorkGaps({ stablecoin: { ...okStablecoin, state: 'source-disabled' }, etf: { ...okEtf, state: 'source-disabled' } })
    expect(disabled.map((entry) => entry.reason)).toEqual(['source-disabled', 'source-disabled', 'source-disabled'])
    expect(capitalWorkGapReasons).toContain('source-disabled')
  })
})
