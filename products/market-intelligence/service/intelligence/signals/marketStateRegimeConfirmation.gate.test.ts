import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { createReadingChangeSignalsQuery, type ReadingChangeTick } from './marketStateReadingChange'
import { createMarketStateRegimeEventStore } from '../store/marketStateRegimeEventStore'
import { marketStateRegimeEventPolicy } from '../store/marketStateRegimeEventStore'

/**
 * 确认拍接进扫描（Chief 2026-12-12 / 方案 184 §2.2）。
 *
 * 这一组盯四件：变化拍只落 pending 不发；下一拍仍是新档 → 把**重建**的信号交出去（observedAt 落在确认拍）；
 * 回原档 → 清掉不发；超 4 拍 → 丢弃并留一行。重建而不是搬旧对象，是因为信号的去重键里含拍桶。
 */
const GAP = 15 * 60_000
const at = (n: number): string => new Date(Date.parse('2026-12-12T06:00:00.000Z') + n * GAP).toISOString()
const bucket = (n: number): string => at(n)

function harness(input: Readonly<{ previous: 'risk-off' | null }>) {
  const database = new DatabaseSync(':memory:')
  const store = createMarketStateRegimeEventStore(database)
  const logs: string[] = []
  let previous: ReadingChangeTick['previous'] = input.previous === null ? null : { scenario: input.previous as never }
  const query = createReadingChangeSignalsQuery({
    readTick: async ({ asOf }) => ({
      tickBucketStart: asOf,
      current: { state: 'judged', scenario: 'risk-off' as never },
      previous
    }),
    confirmation: {
      store,
      tickGapMs: GAP,
      maxPendingTicks: marketStateRegimeEventPolicy.maxPendingTicks,
      log: line => logs.push(JSON.stringify(line.metadata ?? {}))
    }
  })
  return { query, store, logs, land: () => { previous = { scenario: 'risk-off' as never } } }
}

describe('确认拍接进扫描', () => {
  it('变化拍：只落 pending，不交信号', async () => {
    const { query, store } = harness({ previous: 'bullish' as never })
    const emitted = await query.query({ asOf: bucket(0) } as never) as readonly unknown[]
    expect(emitted).toHaveLength(0)
    expect(store.listPending().get('reading-change:risk-off')).toMatchObject({ scenario: 'risk-off', bucket: bucket(0), confirmedBucket: '' })
  })

  it('下一拍仍是新档：交出重建的信号，observedAt 落在确认拍', async () => {
    const { query, store, land } = harness({ previous: 'bullish' as never })
    await query.query({ asOf: bucket(0) } as never)
    // 变化已经落地：下一拍账本里的「上一个已落地判读」就是新档了（真实链路里由账本写回）。
    land()
    const next = await query.query({ asOf: bucket(1) } as never) as readonly { signal: { observedAt: string; dedupeKey: string } }[]
    expect(next).toHaveLength(1)
    expect(next[0]!.signal.observedAt).toBe(bucket(1))
    expect(next[0]!.signal.dedupeKey).toContain(bucket(1))
    expect(store.listPending().get('reading-change:risk-off')?.confirmedBucket).toBe(bucket(1))
  })

  it('回原档：清掉、不发', async () => {
    const database = new DatabaseSync(':memory:')
    const store = createMarketStateRegimeEventStore(database)
    store.hold({ eventKey: 'reading-change:risk-off', scenario: 'risk-off', previousScenario: 'bullish', bucket: bucket(0), updatedAt: bucket(0) })
    const query = createReadingChangeSignalsQuery({
      readTick: async ({ asOf }) => ({ tickBucketStart: asOf, current: { state: 'judged', scenario: 'risk-on' as never }, previous: { scenario: 'risk-on' as never } }),
      confirmation: { store, tickGapMs: GAP, maxPendingTicks: marketStateRegimeEventPolicy.maxPendingTicks }
    })
    expect(await query.query({ asOf: bucket(1) } as never)).toHaveLength(0)
    expect(store.listPending().get('reading-change:risk-off')).toBeUndefined()
  })

  it('超 4 拍没确认：丢弃并留一行（不许几小时后突然发出去）', async () => {
    const database = new DatabaseSync(':memory:')
    const store = createMarketStateRegimeEventStore(database)
    store.hold({ eventKey: 'reading-change:risk-off', scenario: 'risk-off', previousScenario: 'bullish', bucket: bucket(0), updatedAt: bucket(0) })
    const logs: string[] = []
    const query = createReadingChangeSignalsQuery({
      readTick: async ({ asOf }) => ({ tickBucketStart: asOf, current: { state: 'judged', scenario: 'risk-off' as never }, previous: { scenario: 'risk-off' as never } }),
      confirmation: { store, tickGapMs: GAP, maxPendingTicks: marketStateRegimeEventPolicy.maxPendingTicks, log: line => logs.push(JSON.stringify(line.metadata ?? {})) }
    })
    await query.query({ asOf: bucket(9) } as never)
    expect(store.listPending().get('reading-change:risk-off')).toBeUndefined()
    expect(logs.some(line => line.includes('expired'))).toBe(true)
  })

  it('确认拍发轻通知一次：去重键参数与信号同形，两个标记分列', async () => {
    const database = new DatabaseSync(':memory:')
    const store = createMarketStateRegimeEventStore(database)
    const sent: Array<Record<string, unknown>> = []
    let previous: ReadingChangeTick['previous'] = { scenario: 'bullish' as never }
    const query = createReadingChangeSignalsQuery({
      readTick: async ({ asOf }) => ({ tickBucketStart: asOf, current: { state: 'judged', scenario: 'risk-off' as never }, previous }),
      confirmation: {
        store, tickGapMs: GAP, maxPendingTicks: marketStateRegimeEventPolicy.maxPendingTicks,
        notify: input => { sent.push(input as unknown as Record<string, unknown>) }
      }
    })
    await query.query({ asOf: bucket(0) } as never)
    expect(sent).toHaveLength(0)   // 变化拍不发
    previous = { scenario: 'risk-off' as never }
    await query.query({ asOf: bucket(1) } as never)
    expect(sent).toEqual([{ ruleId: 'reading-flip', reading: 'risk-off', bucket: bucket(1) }])
    expect(store.listPending().get('reading-change:risk-off')).toMatchObject({ notified: true, analyzed: true })
  })

  it('通知发失败不吞这一拍：信号照交、notified 不记、日志留一行', async () => {
    const database = new DatabaseSync(':memory:')
    const store = createMarketStateRegimeEventStore(database)
    store.hold({ eventKey: 'reading-change:risk-off', scenario: 'risk-off', previousScenario: 'bullish', bucket: bucket(0), updatedAt: bucket(0) })
    const logs: string[] = []
    const query = createReadingChangeSignalsQuery({
      readTick: async ({ asOf }) => ({ tickBucketStart: asOf, current: { state: 'judged', scenario: 'risk-off' as never }, previous: { scenario: 'risk-off' as never } }),
      confirmation: {
        store, tickGapMs: GAP, maxPendingTicks: marketStateRegimeEventPolicy.maxPendingTicks,
        notify: () => { throw new Error('notifier-down') },
        log: line => logs.push(JSON.stringify(line.metadata ?? {}))
      }
    })
    const page = await query.query({ asOf: bucket(1) } as never) as readonly unknown[]
    expect(page).toHaveLength(1)
    expect(store.listPending().get('reading-change:risk-off')).toMatchObject({ notified: false, analyzed: true })
    expect(logs.some(line => line.includes('notice-failed'))).toBe(true)
  })
})
