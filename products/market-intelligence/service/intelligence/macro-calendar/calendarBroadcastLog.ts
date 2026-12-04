import type { DatabaseSync } from 'node:sqlite'

/**
 * **播报记录行**（用户 2026-12-04）：每一批播报提交成功后写一行，供「十二生肖殿」时间轴读取。
 *
 * 为什么落在日历库：播报是日历这条线的产出（标题、批、时刻都由它算），分析库不该为它开表；
 * 分析线的时间轴读口来读这一栏（只读）。**读不到 ≠ 没有**：读失败是错误态，空数组才是「没有播报」。
 */
export const calendarBroadcastLogPolicy = Object.freeze({
  table: 'mi_calendar_broadcast_log',
  /** 时间轴一屏够用的条数上限：只按提交时刻倒序取最近这些。 */
  defaultLimit: 50
})

export type CalendarBroadcastLogRow = Readonly<{
  id: string
  /** `manual` = 读者点按钮；`auto` = 四档/日期类定时那一拍。 */
  trigger: 'manual' | 'auto'
  /** 档位：`24h` | `2h` | `1h` | `10min` | `manual` | `daytype`。 */
  slot: string
  /** 这一批发布的时刻（UTC ISO）。 */
  scheduledAt: string
  countryCode?: string
  /** 这一批列了几个对象。 */
  itemCount: number
  /** 正文首行（不含标题），供时间轴当摘要。 */
  summary: string
  submittedAt: string
}>

const createSql = `create table if not exists ${calendarBroadcastLogPolicy.table} (
  id text primary key,
  trigger text not null check(trigger in ('manual','auto')),
  slot text not null,
  scheduled_at text not null,
  country_code text,
  item_count integer not null,
  summary text not null,
  submitted_at text not null
)`

export function createCalendarBroadcastLog(database: DatabaseSync) {
  let prepared = false
  const ensure = (): void => {
    if (prepared) return
    database.exec(createSql)
    prepared = true
  }
  return {
    /** 写一行；`id` 由调用方给（同一批同一档只该有一行，重复写会被主键挡掉）。 */
    record(row: CalendarBroadcastLogRow): void {
      ensure()
      database.prepare(`insert or ignore into ${calendarBroadcastLogPolicy.table}
        (id, trigger, slot, scheduled_at, country_code, item_count, summary, submitted_at)
        values (?, ?, ?, ?, ?, ?, ?, ?)`).run(
        row.id, row.trigger, row.slot, row.scheduledAt, row.countryCode ?? null,
        row.itemCount, row.summary, row.submittedAt)
    },
    /** 时间轴读口：按提交时刻倒序。空数组＝确实没有播报；抛错＝读不到（调用方走错误态）。 */
    list(limit = calendarBroadcastLogPolicy.defaultLimit): readonly CalendarBroadcastLogRow[] {
      ensure()
      const rows = database.prepare(`select id, trigger, slot, scheduled_at, country_code, item_count, summary, submitted_at
        from ${calendarBroadcastLogPolicy.table} order by submitted_at desc limit ?`).all(limit) as unknown as
        ReadonlyArray<Record<string, unknown>>
      return rows.map((row) => ({
        id: String(row.id),
        trigger: String(row.trigger) === 'manual' ? 'manual' as const : 'auto' as const,
        slot: String(row.slot),
        scheduledAt: String(row.scheduled_at),
        ...(row.country_code === null || row.country_code === undefined ? {} : { countryCode: String(row.country_code) }),
        itemCount: Number(row.item_count),
        summary: String(row.summary),
        submittedAt: String(row.submitted_at)
      }))
    }
  }
}

export type CalendarBroadcastLog = ReturnType<typeof createCalendarBroadcastLog>
