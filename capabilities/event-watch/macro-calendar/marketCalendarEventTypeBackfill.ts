import type { DatabaseSync } from 'node:sqlite'

import { calendarStandardTablePolicy } from '@capabilities/event-watch/browser'

/**
 * **回填「这一行是什么」与重要性**（迁移 16，Chief 2026-11-16 定：两列一起补）。
 *
 * 起因：标准表里没有任何一列能表达「经济数据 / 金融事件 / 央行活动」。0xrouter 采集时本来知道
 * （观测表的 `event_kind`），但落表时没保留，于是读侧只能靠 `metric_key` 前缀猜——**423 行上游
 * ID 数组身份（`["212058",70663]`）全被猜成经济指标**，英伟达全员会因此被标成经济指标、
 * 还进简报拿了「流动性」角色。`importance` 同源（#23）：写入时没存，读侧只能给默认值。
 *
 * 三条规矩：
 * 1. **只补空值**：已有 `event_type`/`importance` 的行不覆盖（写入侧从今天起会自己写）；
 * 2. **类型来源按可信度排序**：观测表 `event_kind`（源自己的事实）→ `evt.` 前缀规则 → 经济指标；
 * 3. **重要性只从 0xrouter 的观测复制**：narwhal 那列是占位值（172/223 全 `medium`，见 #23），
 *    复制它等于把我们自己编的数当成来源判断——**宁可留空，读侧显示「未分级」**。
 *
 * 幂等：判据是「表里已无 `event_type` 为空的行」；再跑必须 0 变更。行数不变（只更新列）。
 */
export const calendarEventTypeBackfillPolicy = Object.freeze({
  migrationVersion: 16,
  eventTypes: ['economic-indicator', 'financial-event', 'central-bank-activity'] as const,
  /** 只有这个来源的 `importance` 是事实；其余（含 narwhal 的占位 medium）不复制。 */
  importanceTrustedProvider: '0xrouter'
})

export type EventTypeBackfillReport = Readonly<{
  pending: number
  eventTypeFilled: number
  importanceFilled: number
}>

const emptyReport = (): EventTypeBackfillReport => ({ pending: 0, eventTypeFilled: 0, importanceFilled: 0 })

export function backfillCalendarEventTypes(database: DatabaseSync): EventTypeBackfillReport {
  const table = calendarStandardTablePolicy.eventsTable
  const version = calendarEventTypeBackfillPolicy.migrationVersion
  /**
   * **不再用「跑过一次」当「现在没有缺口」**（2026-11-17 根因）：这里原来有一道版本闸，
   * 第一次跑完写个标记就永远返回，于是之后每次采集新进来的行都留着空的 `event_type`——
   * 标记在、缺口也在，两边看起来都正常。判据改成**当前缺口**：下面按差集补，补完再算一次。
   * 标记行同时清掉，免得以后有人翻到它以为还在受它控制。
   */
  database.prepare('delete from mi_macro_calendar_migrations where version = ?').run(version)
  const pending = Number((database.prepare(`select count(*) as n from ${table} where event_type is null`).get() as { n: number }).n)
  const observations = database.prepare("select 1 from sqlite_master where type = 'table' and name = 'mi_macro_calendar_market_event_observations'").get()
  if (pending === 0 && observations === undefined) {
    return emptyReport()
  }
  /**
   * **没有缺口就别跑那两条相关子查询**（2026-12-18）：事件表与观测表都没有 (source_event_id) 索引，
   * 收敛后的库里 `event_type is null` 一行都没有，但 SQLite 仍要把两条 `exists(...)` 对 2.8 万行
   * 各扫一遍观测表——实测启动时这一步 722ms，是整条启动链里唯一剩下的主线程大块。
   * 先数缺口再决定跑不跑：规则与结果一字不变，只是「没活可干」时不再付这个代价。
   */
  const pendingImportance = Number((database.prepare(`select count(*) as n from ${table}
    where importance is null`).get() as { n: number }).n)
  const report = { pending, eventTypeFilled: 0, importanceFilled: 0 }
  database.exec('begin')
  try {
    if (observations !== undefined && (pending > 0 || pendingImportance > 0)) {
      /**
       * **一次读完观测表、写进临时表，再一条 JOIN 更新**（2026-12-18）：原来是两条相关子查询
       * （`where o.source_event_id = events.source_event_id` + `exists(...)`），而两张表都没有
       * `source_event_id` 索引 → 每条缺口行都把 8856 行观测扫一遍。真库副本实测：75 条缺口
       * 「补 0 行」的那一轮仍要 **854ms**，是启动链最后一段主线程大块。改成「扫一遍观测建临时表 +
       * 一条 UPDATE ... FROM」——「同一发布 id 取第一条」与原 `limit 1` 同义，规则一字未改。
       */
      const allowedKinds = new Set(['economic-indicator', 'financial-event', 'central-bank-activity'])
      const allowedImportance = new Set(['high', 'medium', 'low'])
      const kindOf = new Map<string, string>()
      const importanceOf = new Map<string, string>()
      for (const row of database.prepare(`select source_event_id, event_kind, importance, provider_id
        from mi_macro_calendar_market_event_observations`).all() as Array<{
        source_event_id: string | null; event_kind: string | null; importance: string | null; provider_id: string
      }>) {
        const id = row.source_event_id
        if (id === null) continue
        if (row.event_kind !== null && allowedKinds.has(row.event_kind) && !kindOf.has(id)) kindOf.set(id, row.event_kind)
        if (row.provider_id === calendarEventTypeBackfillPolicy.importanceTrustedProvider
          && row.importance !== null && allowedImportance.has(row.importance) && !importanceOf.has(id)) {
          importanceOf.set(id, row.importance)
        }
      }
      database.exec(`create temp table if not exists _calendar_event_fill (
        source_event_id text primary key, event_type text, importance text)`)
      database.exec('delete from temp._calendar_event_fill')
      const fillRow = database.prepare('insert or ignore into temp._calendar_event_fill values (?, ?, ?)')
      for (const id of new Set([...kindOf.keys(), ...importanceOf.keys()])) {
        fillRow.run(id, kindOf.get(id) ?? null, importanceOf.get(id) ?? null)
      }
      // ① 源自己的事实：观测表 `event_kind` 直接写回（同一发布 id）。
      if (pending > 0) {
        report.eventTypeFilled += Number(database.prepare(`update ${table} set event_type = f.event_type
          from temp._calendar_event_fill f
          where ${table}.source_event_id = f.source_event_id and f.event_type is not null
            and ${table}.event_type is null`).run().changes)
      }
      // ② 重要性只从可信来源复制（narwhal 的 medium 是占位值，不复制）。
      if (pendingImportance > 0) {
        report.importanceFilled += Number(database.prepare(`update ${table} set importance = f.importance
          from temp._calendar_event_fill f
          where ${table}.source_event_id = f.source_event_id and f.importance is not null
            and ${table}.importance is null`).run().changes)
      }
    }
    // ③ 剩下的按前缀规则（事件码能定，指标码就是经济数据）——**不是猜，是闭集规则**。
    report.eventTypeFilled += Number(database.prepare(`update ${table} set event_type = case
        when metric_key like 'evt.central-bank%' or metric_key like 'evt.monetary-policy%' then 'central-bank-activity'
        when metric_key like 'evt.%' then 'financial-event'
        else 'economic-indicator' end
      where event_type is null`).run().changes)
    // 补完不留标记：判据是「当前还有多少行为空」，不是「跑过没有」。
    database.prepare('delete from mi_macro_calendar_migrations where version = ?').run(version)
    database.exec('commit')
    return report
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}
