import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { decideRegimeConfirmation } from './marketStateRegimeConfirmation'
import { createMarketStateRegimeEventStore, marketStateRegimeEventPolicy } from '../store/marketStateRegimeEventStore'

/**
 * 盘中环境通知的确认拍（Chief 2026-12-12 / 方案 184）。
 *
 * 四条要守的：变化拍不发、下一拍仍是新档才发、回原档不发、超 4 拍丢弃；
 * 外加两件结构性的：确认态**落库**（不是内存）、`notified` 与 `analyzed` **分列互不遮挡**。
 */
const GAP = 15 * 60_000
const t = (n: number): string => new Date(Date.parse('2026-12-12T06:00:00.000Z') + n * GAP).toISOString()
const base = { tickGapMs: GAP, maxPendingTicks: marketStateRegimeEventPolicy.maxPendingTicks }

describe('确认拍：两拍确认才发', () => {
  it('变化拍 hold，下一拍仍是新档 → emit', () => {
    const first = decideRegimeConfirmation({ ...base, bucket: t(0), currentScenario: 'risk-off' })
    expect(first).toEqual({ action: 'hold', reason: 'first-seen' })
    const second = decideRegimeConfirmation({ ...base, bucket: t(1), previousBucket: t(0), currentScenario: 'risk-off', pending: { scenario: 'risk-off', bucket: t(0) } })
    expect(second).toEqual({ action: 'emit', reason: 'confirmed' })
  })

  it('同一拍重复看到同一个变化：不重复发', () => {
    expect(decideRegimeConfirmation({ ...base, bucket: t(0), previousBucket: t(-1), currentScenario: 'risk-off', pending: { scenario: 'risk-off', bucket: t(0) } }))
      .toEqual({ action: 'hold', reason: 'same-tick' })
  })

  it('回到原档：清掉、不发', () => {
    expect(decideRegimeConfirmation({ ...base, bucket: t(1), previousBucket: t(0), currentScenario: 'risk-on', pending: { scenario: 'risk-off', bucket: t(0) } }))
      .toEqual({ action: 'clear', reason: 'back-to-original' })
  })

  it('漏了一拍：丢弃，下一拍当新的看（宁可多等一拍也不拿旧状态冒充上一拍）', () => {
    expect(decideRegimeConfirmation({ ...base, bucket: t(2), previousBucket: t(1), currentScenario: 'risk-off', pending: { scenario: 'risk-off', bucket: t(0) } }))
      .toEqual({ action: 'drop', reason: 'missed-tick' })
  })

  it('超过 4 拍仍没确认：丢弃并留一行（不许几小时后突然发出去）', () => {
    expect(decideRegimeConfirmation({ ...base, bucket: t(9), previousBucket: t(8), currentScenario: 'risk-off', pending: { scenario: 'risk-off', bucket: t(0) } }))
      .toEqual({ action: 'drop', reason: 'expired' })
  })

  it('这一拍判不出：保持不动，不发也不清', () => {
    expect(decideRegimeConfirmation({ ...base, bucket: t(1), previousBucket: t(0), pending: { scenario: 'risk-off', bucket: t(0) } }))
      .toEqual({ action: 'hold', reason: 'waiting' })
  })
})

describe('确认态落库：两个标记分列，互不遮挡', () => {
  it('落库的 pending 能被下一次读出来（不是内存）', () => {
    const database = new DatabaseSync(':memory:')
    const store = createMarketStateRegimeEventStore(database)
    store.hold({ eventKey: 'signal.market-state.reading-flip:risk-off', scenario: 'risk-off', bucket: t(0), updatedAt: t(0) })
    // 换一个 store 实例读：证明状态在库里，不在对象里。
    const reopened = createMarketStateRegimeEventStore(database)
    const row = reopened.listPending().get('signal.market-state.reading-flip:risk-off')
    expect(row).toMatchObject({ scenario: 'risk-off', bucket: t(0), notified: false, analyzed: false })
  })

  it('notified 与 analyzed 各写各的：发过通知不挡重分析', () => {
    const database = new DatabaseSync(':memory:')
    const store = createMarketStateRegimeEventStore(database)
    const key = 'signal.market-state.reading-flip:risk-off'
    store.hold({ eventKey: key, scenario: 'risk-off', bucket: t(0), updatedAt: t(0) })
    store.confirm({ eventKey: key, bucket: t(1), updatedAt: t(1) })
    store.mark(key, 'notified', t(1))
    expect(store.listPending().get(key)).toMatchObject({ notified: true, analyzed: false })
    store.mark(key, 'analyzed', t(1))
    expect(store.listPending().get(key)).toMatchObject({ notified: true, analyzed: true })
  })
})
