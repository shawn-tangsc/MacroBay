import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'

import { marketStateRuleWorkLogContent } from './marketStateRuleWorkLogContent'

/**
 * 殿上「子鼠 · 行情观察台」规则触发行（Chief 2026-12-11）：对象要有币种 + 这一次的读数，
 * 摘要要有真实数字、且不许出现机器状态码。
 *
 * 夹具的 `evidence_json` 抄的是真账本行的形状（`values.close/rangeHigh/rangeLow/excessPercent`、
 * `window.amount × bucketMs`），不是手编的扁平样例。
 */
function makeDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec('create table mi_analysis_trigger_ledger (id text primary key, evidence_json text);')
  return database
}

function addLedger(database: DatabaseSync, id: string, evidence: unknown): void {
  database.prepare('insert into mi_analysis_trigger_ledger (id, evidence_json) values (?, ?)').run(id, JSON.stringify(evidence))
}

describe('子鼠规则触发行：对象与摘要取自这一行的触发证据', () => {
  let database: DatabaseSync
  beforeEach(() => { database = makeDatabase() })

  it('区间突破：对象写哪一侧与越界幅度，摘要带现价与区间两端', () => {
    addLedger(database, 'ledger-btc', {
      severity: 'medium',
      observedAt: '2026-12-11T11:45:00.000Z',
      window: { unit: 'buckets', amount: 1, bucketMs: 900000, upperBoundMs: 900000 },
      values: { close: 46921.7, rangeHigh: 48750, rangeLow: 47812.2, thresholdPercent: 0.8, observedPercent: -1.8522, excessPercent: 1.0522 }
    })
    const content = marketStateRuleWorkLogContent(database, 'ledger-btc', 'signal.market-state.range-break-btc')
    expect(content?.object).toBe('BTC · 跌破近三日下沿 1.1%')
    expect(content?.summary).toContain('46,921.7')
    expect(content?.summary).toContain('47,812.2–48,750')
    expect(content?.summary).toContain('比下沿低 1.1%')
  })

  it('急动：对象写窗口与幅度，摘要说快慢、不给阈值', () => {
    addLedger(database, 'ledger-eth', {
      observedAt: '2026-12-11T11:45:00.000Z',
      window: { unit: 'buckets', amount: 1, bucketMs: 900000 },
      values: { returnPercent: -0.92, thresholdPercent: 1.5 }
    })
    const content = marketStateRuleWorkLogContent(database, 'ledger-eth', 'signal.market-state.sharp-move-eth')
    expect(content?.object).toBe('ETH · 15 分钟 -0.9%')
    expect(content?.summary).toContain('0.9%')
  })

  it('摘要里不出现机器状态码与阈值（读者不该读到内部尺子）', () => {
    addLedger(database, 'ledger-btc', {
      window: { unit: 'buckets', amount: 2, bucketMs: 900000 },
      values: { close: 46921.7, rangeHigh: 48750, rangeLow: 47812.2, thresholdPercent: 0.8, observedPercent: -1.8522, excessPercent: 1.0522 }
    })
    const content = marketStateRuleWorkLogContent(database, 'ledger-btc', 'signal.market-state.range-break-btc')
    const text = JSON.stringify(content)
    for (const internal of ['queued', 'skipped', 'succeeded', 'thresholdPercent', '0.8']) expect(text).not.toContain(internal)
  })

  it('读数缺席：不编点位与百分比，返回 undefined 让写点走通用推导', () => {
    addLedger(database, 'ledger-flip', { observedAt: '2026-12-11T11:45:00.000Z', values: {} })
    expect(marketStateRuleWorkLogContent(database, 'ledger-flip', 'signal.market-state.reading-flip')).toBeUndefined()
    expect(marketStateRuleWorkLogContent(database, 'ledger-none', 'signal.market-state.range-break-btc')).toBeUndefined()
  })

  it('别人的规则键与表外的腿：一律不认', () => {
    addLedger(database, 'ledger-cap', { values: { close: 1, rangeHigh: 2, rangeLow: 0, excessPercent: 1 } })
    expect(marketStateRuleWorkLogContent(database, 'ledger-cap', 'signal.capital.stablecoin-outflow')).toBeUndefined()
    expect(marketStateRuleWorkLogContent(database, 'ledger-cap', 'signal.market-state.range-break-unlisted')).toBeUndefined()
  })
})
