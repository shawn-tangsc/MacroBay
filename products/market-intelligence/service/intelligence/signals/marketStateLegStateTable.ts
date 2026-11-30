import type { DatabaseSync } from 'node:sqlite'

import type { MarketStateLegAvailability, MarketStateLegRead } from './marketStateLegRecovery'
import { sharpMoveLegs, type SharpMoveLeg } from './marketStateSharpMove'

/**
 * 腿状态的**最小状态表**（Chief 2026-11-30 定）：腿 + 当前状态 + 起拍桶 + 更新时间。
 *
 * 为什么必须在库里、不放内存、也不借通知记录反查：
 *
 * - **内存**：重启就把「一直读不到」读成「刚缺」，于是恢复那条通知永远发不出去（或者反过来发一条假的）；
 * - **通知记录**：记录只回答「说过什么」，不回答「现在是什么状态」——拿它反推状态，删一条记录就等于改了状态。
 *
 * 一行一条腿（`leg` 主键），不存历史：这是「现在是什么」，历史在通知与账本里。
 * 建表用 `CREATE TABLE IF NOT EXISTS`，幂等；**不删表、不 drop**。
 *
 * `since_bucket` 是这一状态开始的那一拍：同一状态持续时不变，状态一变才换——通知去重键里那个
 * `{sinceBucket}` 就是它，键因此不会每拍往前走（同一状态只推一次）。
 */

export const marketStateLegStateTableName = 'mi_market_state_leg_state'

export type MarketStateLegStateRow = Readonly<{
  leg: SharpMoveLeg
  state: MarketStateLegAvailability
  /** 只在 `missing` 时有意义：那一刻没交易 / 这次读取失败。 */
  reason?: 'gap' | 'failed'
  /** 这一状态开始的那一拍（规范 UTC）。 */
  sinceBucket: string
  updatedAt: string
}>

export type MarketStateLegStateInput = Readonly<{
  /** 这一拍每条腿读到没有；缺的腿不出现＝这一拍根本没读到它。 */
  legStates: Readonly<Partial<Record<SharpMoveLeg, MarketStateLegRead>>>
  /** 这一拍的拍桶起点：状态变了就以它为新的 `since_bucket`。 */
  tickBucketStart: string
  /** 写入时刻（规范 UTC）。 */
  updatedAt: string
}>

export type MarketStateLegStateTable = Readonly<{
  /** 建表（幂等）。 */
  ensure: () => void
  read: () => readonly MarketStateLegStateRow[]
  /** 写入这一拍的状态，返回写后的全表。同一状态持续时 `since_bucket` 不动。 */
  record: (input: MarketStateLegStateInput) => readonly MarketStateLegStateRow[]
  /** 给缺腿恢复判据用的上一拍已落地状态；从未写过是 `null`。 */
  previousLanded: () => Readonly<Partial<Record<SharpMoveLeg, MarketStateLegAvailability>>> | null
}>

export function createMarketStateLegStateTable(database: DatabaseSync): MarketStateLegStateTable {
  const ensure = (): void => {
    database.exec(`CREATE TABLE IF NOT EXISTS ${marketStateLegStateTableName} (
      leg TEXT PRIMARY KEY,
      state TEXT NOT NULL,
      reason TEXT,
      since_bucket TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
  }
  ensure()

  const read = (): readonly MarketStateLegStateRow[] => {
    const rows = database.prepare(
      `SELECT leg, state, reason, since_bucket, updated_at FROM ${marketStateLegStateTableName} ORDER BY leg`
    ).all() as readonly Record<string, unknown>[]
    return Object.freeze(rows.map(row => Object.freeze({
      leg: row.leg as SharpMoveLeg,
      state: row.state as MarketStateLegAvailability,
      ...(row.reason === null || row.reason === undefined ? {} : { reason: row.reason as 'gap' | 'failed' }),
      sinceBucket: row.since_bucket as string,
      updatedAt: row.updated_at as string
    })))
  }

  const record = (input: MarketStateLegStateInput): readonly MarketStateLegStateRow[] => {
    ensure()
    const existing = new Map(read().map(row => [row.leg, row]))
    const upsert = database.prepare(
      `INSERT INTO ${marketStateLegStateTableName} (leg, state, reason, since_bucket, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(leg) DO UPDATE SET state = excluded.state, reason = excluded.reason,
         since_bucket = excluded.since_bucket, updated_at = excluded.updated_at`
    )
    for (const leg of sharpMoveLegs) {
      const reading = input.legStates[leg]
      const state: MarketStateLegAvailability = reading?.state === 'read' ? 'available' : 'missing'
      const reason = reading?.state === 'missing' ? reading.reason : null
      const previous = existing.get(leg)
      // 状态（含原因）没变就沿用原来那一拍的起点：这就是「同一状态只推一次」的根。
      const unchanged = previous !== undefined && previous.state === state &&
        (previous.reason ?? null) === reason
      upsert.run(leg, state, reason, unchanged ? previous.sinceBucket : input.tickBucketStart, input.updatedAt)
    }
    return read()
  }

  const previousLanded = (): Readonly<Partial<Record<SharpMoveLeg, MarketStateLegAvailability>>> | null => {
    const rows = read()
    if (rows.length === 0) return null
    return Object.freeze(Object.fromEntries(rows.map(row => [row.leg, row.state]))) as
      Readonly<Partial<Record<SharpMoveLeg, MarketStateLegAvailability>>>
  }

  return Object.freeze({ ensure, read, record, previousLanded })
}
