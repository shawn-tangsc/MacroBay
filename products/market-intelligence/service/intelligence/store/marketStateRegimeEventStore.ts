import type { DatabaseSync } from 'node:sqlite'

/**
 * 盘中环境通知的**确认态**（Chief 2026-12-12 / 技术方案 184 §2.2）。
 *
 * 为什么必须落库：判据是「下一拍仍是新档才发」。把 pending 放内存，进程重启后会把旧状态当新变化
 * 再推一遍——2026-11-30 在腿状态表上已经踩过同一个坑（那张表的注释里写着）。这里同样**不借通知记录
 * 反查**：投递结果不是判据的来源。
 *
 * 键空间与 `mi_market_state_leg_status`（主键 `leg`）不同：那张表记「每条腿这一拍读到什么」，
 * 这张表记「某一个待确认的档位变化事件」。**不合并**（方案 184 明写）。
 *
 * `notified` 与 `analyzed` 必须**分列**：轻通知发过不等于重分析跑过。混成一列，第二次判断就会把
 * 重分析挡掉，而需求稿 R3 明令「轻通知与重分析共用事件 id、但两个标记不许互相挡」。
 */
export const marketStateRegimeEventPolicy = Object.freeze({
  table: 'mi_market_state_regime_event',
  /** 待确认事件最多等几拍；超了丢弃并记一行（否则一条陈旧事件可能几小时后突然发出去）。 */
  maxPendingTicks: 4
})

export type MarketStateRegimeEventRow = Readonly<{
  /** 事件 id：`<ruleId>:<目标档>`。与信号自己的 dedupeKey 同源，只是去掉拍桶部分。 */
  eventKey: string
  /** 目标档（`no-match` 也是合法值：判不出本身就是一个要被通知的档）。 */
  scenario: string
  /** 变化前的档（空串 = 之前从未落地过）。确认拍重建信号时要用它。 */
  previousScenario: string
  /** 事件**第一次被看到**的那一拍。 */
  bucket: string
  /** 两拍确认后被发出去的那一拍；还没确认为空串。 */
  confirmedBucket: string
  /** 轻通知发过没有（`1`/`0`）。 */
  notified: boolean
  /** 重分析跑过没有（`1`/`0`）。与 `notified` 互不影响。 */
  analyzed: boolean
  updatedAt: string
}>

export function createMarketStateRegimeEventStore(database: DatabaseSync) {
  let ensured = false
  const ensure = (): void => {
    if (ensured) return
    database.exec(`CREATE TABLE IF NOT EXISTS ${marketStateRegimeEventPolicy.table} (
      event_key TEXT PRIMARY KEY,
      scenario TEXT NOT NULL,
      previous_scenario TEXT NOT NULL DEFAULT '',
      bucket TEXT NOT NULL,
      confirmed_bucket TEXT NOT NULL DEFAULT '',
      notified INTEGER NOT NULL DEFAULT 0,
      analyzed INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )`)
    ensured = true
  }

  return {
    /** 当前所有待确认事件（按 eventKey 索引）。已确认的行也留着，供「两个标记」各写各的。 */
    listPending(): ReadonlyMap<string, MarketStateRegimeEventRow> {
      ensure()
      const rows = database.prepare(
        `SELECT event_key, scenario, previous_scenario, bucket, confirmed_bucket, notified, analyzed, updated_at FROM ${marketStateRegimeEventPolicy.table}`
      ).all() as unknown as Array<Record<string, unknown>>
      return new Map(rows.map((row) => [String(row.event_key), toRow(row)]))
    },

    /** 记下「这一拍看到一个待确认的变化」。同键重写只更新时刻与拍桶，不重置两个标记。 */
    hold(input: Readonly<{ eventKey: string; scenario: string; previousScenario?: string | null; bucket: string; updatedAt: string }>): void {
      ensure()
      database.prepare(`INSERT INTO ${marketStateRegimeEventPolicy.table} (event_key, scenario, previous_scenario, bucket, confirmed_bucket, notified, analyzed, updated_at)
        VALUES (?, ?, ?, ?, '', 0, 0, ?)
        ON CONFLICT(event_key) DO UPDATE SET bucket = excluded.bucket, scenario = excluded.scenario, previous_scenario = excluded.previous_scenario, updated_at = excluded.updated_at`)
        .run(input.eventKey, input.scenario, input.previousScenario ?? '', input.bucket, input.updatedAt)
    },

    /** 漏拍/回原档时读一行，用于日志说明原因（读不到就是没有）。 */
    get(eventKey: string): MarketStateRegimeEventRow | undefined {
      return this.listPending().get(eventKey)
    },

    /** 确认：写确认拍。**重置两个标记** —— 新事件重新开始记账。 */
    confirm(input: Readonly<{ eventKey: string; bucket: string; updatedAt: string }>): void {
      ensure()
      database.prepare(`UPDATE ${marketStateRegimeEventPolicy.table}
        SET confirmed_bucket = ?, notified = 0, analyzed = 0, updated_at = ? WHERE event_key = ?`)
        .run(input.bucket, input.updatedAt, input.eventKey)
    },

    /** 回原档 / 超时丢弃：整行删掉，下一次变化重新走确认。 */
    clear(eventKey: string): void {
      ensure()
      database.prepare(`DELETE FROM ${marketStateRegimeEventPolicy.table} WHERE event_key = ?`).run(eventKey)
    },

    /** 两个标记各写各的（`notified` / `analyzed`），互不覆盖、互不遮挡。 */
    mark(eventKey: string, flag: 'notified' | 'analyzed', updatedAt: string): void {
      ensure()
      const column = flag === 'notified' ? 'notified' : 'analyzed'
      database.prepare(`UPDATE ${marketStateRegimeEventPolicy.table} SET ${column} = 1, updated_at = ? WHERE event_key = ?`)
        .run(updatedAt, eventKey)
    }
  }
}

export type MarketStateRegimeEventStore = ReturnType<typeof createMarketStateRegimeEventStore>

function toRow(row: Record<string, unknown>): MarketStateRegimeEventRow {
  return {
    eventKey: String(row.event_key),
    scenario: String(row.scenario),
    previousScenario: String(row.previous_scenario ?? ''),
    bucket: String(row.bucket),
    confirmedBucket: String(row.confirmed_bucket ?? ''),
    notified: Number(row.notified) === 1,
    analyzed: Number(row.analyzed) === 1,
    updatedAt: String(row.updated_at)
  }
}
