import type { DatabaseSync } from 'node:sqlite'

/**
 * 「每条腿上一拍落在什么状态」的持久化（Chief 2026-11-30 定）。
 *
 * 为什么必须落库而不是放内存：判据靠「跟上一拍比」判「变了没有」，而进程会重启、会崩溃；
 * 放内存的话重启后第一次扫描会把当前状态当成「刚变的」再推一次——读者收到一条其实几天前就
 * 发生过的通知。也不许借通知记录反查：那等于用投递结果当判据的来源，投不出去就永远不知道上一拍是什么。
 *
 * 一张最小状态表（五列，主键 `leg`）：`leg` / `state` / `reason` / `since_bucket` / `updated_at`。
 * `since_bucket` 是「同一状态只推一次」的根——**状态或原因没变它就不许前进**，变了才整体换新。
 *
 * 为什么 `reason` 单独一列而不是塞进 `state`：`gap`（那一刻没交易）与 `failed`（这次读取失败）
 * 是两种「读不到」，读者要做的事不同（一个等，一个去查源）。合并成一个值，恢复时也说不清是从哪种
 * 恢复的；但抖动的判定要看**状态 + 原因**这一对，所以桶跟着这一对走。
 *
 * 这张表只有一处实现（2026-11-30 裁定）：市场状态线曾另落一份同样形状的表，已撤，统一到这里。
 */
export const marketStateLegStatusPolicy = Object.freeze({
  /** 闭集：三种读取状态。`gap` 与 `failed` 不许合并——一个是那一刻没交易，一个是这次没读到。 */
  states: Object.freeze(['readable', 'gap', 'failed'] as const),
  table: 'mi_market_state_leg_status'
})

export type MarketStateLegState = (typeof marketStateLegStatusPolicy.states)[number]

export type MarketStateLegStatusRow = Readonly<{
  leg: string
  state: MarketStateLegState
  /** 为什么是「读不到」：`gap` 那一刻没交易 / `failed` 这次读取失败。可读时为空串。 */
  reason: string
  /** 这一状态**开始**的那一拍桶（不是当前拍）：同一段中断只推一次，靠的就是它。 */
  sinceBucket: string
  updatedAt: string
}>

export function createMarketStateLegStatusStore(database: DatabaseSync) {
  let ensured = false
  const ensure = (): void => {
    if (ensured) return
    // 幂等迁移：只建表，不改既有表、不删表。一次建不了就抛（表是判据的前提）。
    database.exec(`CREATE TABLE IF NOT EXISTS ${marketStateLegStatusPolicy.table} (
      leg TEXT PRIMARY KEY,
      state TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      since_bucket TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
    ensured = true
  }

  return {
    /** 上一拍已落地的状态，按腿索引。首次运行时是空表——全按新状态处理。 */
    listLanded(): ReadonlyMap<string, MarketStateLegStatusRow> {
      ensure()
      const rows = database.prepare(
        `SELECT leg, state, reason, since_bucket, updated_at FROM ${marketStateLegStatusPolicy.table}`
      ).all() as unknown as Array<Record<string, unknown>>
      return new Map(rows.map((row) => [String(row.leg), toRow(row)]))
    },

    /**
     * 落一拍：**只有状态真的变了才换 `since_bucket`**。
     *
     * 同一状态再写一次只更新 `updated_at`——`since_bucket` 前进就意味着「又推了一条」，
     * 那正是重复通知的来源。返回值说明这次算不算一次新变化。
     */
    land(input: Readonly<{ leg: string; state: MarketStateLegState; reason?: string; bucket: string; updatedAt: string }>): Readonly<{ changed: boolean; sinceBucket: string }> {
      ensure()
      const previous = this.listLanded().get(input.leg)
      const reason = input.reason ?? ''
      // 状态**或原因**没变就不算新的一段：`gap → failed` 是两种读不到，但也是这一次变化。
      if (previous !== undefined && previous.state === input.state && previous.reason === reason) {
        database.prepare(`UPDATE ${marketStateLegStatusPolicy.table} SET updated_at = ? WHERE leg = ?`)
          .run(input.updatedAt, input.leg)
        return { changed: false, sinceBucket: previous.sinceBucket }
      }
      database.prepare(`INSERT INTO ${marketStateLegStatusPolicy.table} (leg, state, reason, since_bucket, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(leg) DO UPDATE SET state = excluded.state, reason = excluded.reason, since_bucket = excluded.since_bucket, updated_at = excluded.updated_at`)
        .run(input.leg, input.state, reason, input.bucket, input.updatedAt)
      return { changed: true, sinceBucket: input.bucket }
    }
  }
}

export type MarketStateLegStatusStore = ReturnType<typeof createMarketStateLegStatusStore>

function toRow(row: Record<string, unknown>): MarketStateLegStatusRow {
  return {
    leg: String(row.leg),
    state: String(row.state) as MarketStateLegState,
    reason: String(row.reason ?? ''),
    sinceBucket: String(row.since_bucket),
    updatedAt: String(row.updated_at)
  }
}