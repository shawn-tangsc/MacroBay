/**
 * 事件交易 · 预案 store 方法（从 `eventTradeStore.ts` 抽出，保持单文件聚焦）。
 *
 * 同一 eventKey 每次新结果覆盖为最新版、version 递增；形状不合不入库。
 */
import type { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type { EventTradePlanRecord } from '../contracts/eventTradePlan'
import { eventTradePlanRecordProblem } from '../contracts/eventTradePlan'

type Database = ReturnType<typeof openSqliteDatabase>

export function createEventTradePlanStore(database: Database) {
  return {
    /**
     * 保存一份最新预案：同一 eventKey 每次新结果覆盖旧版，`version` 递增；形状不合不入库。
     * 返回实际落库的那一份（或 undefined 表示写失败/形状不合）。
     */
    saveEventTradePlan(input: Omit<EventTradePlanRecord, 'version'>): EventTradePlanRecord | undefined {
      const probe = { ...input, version: 1 }
      if (eventTradePlanRecordProblem(probe) !== undefined) return undefined
      database.exec('begin immediate')
      try {
        const row = database.prepare('select version from event_trade_plans where event_key = ?').get(input.eventKey) as { version?: number } | undefined
        const version = (typeof row?.version === 'number' ? row.version : 0) + 1
        const record: EventTradePlanRecord = Object.freeze({ ...input, version })
        database.prepare(
          `insert into event_trade_plans (event_key, version, generated_at, payload_json)
           values (?, ?, ?, ?)
           on conflict(event_key) do update set
             version = excluded.version,
             generated_at = excluded.generated_at,
             payload_json = excluded.payload_json`
        ).run(record.eventKey, record.version, record.generatedAt, JSON.stringify(record))
        database.exec('commit')
        return record
      } catch {
        try { database.exec('rollback') } catch { /* keep first failure */ }
        return undefined
      }
    },
    getEventTradePlan(eventKey: string): EventTradePlanRecord | undefined {
      try {
        const row = database.prepare('select payload_json from event_trade_plans where event_key = ?').get(eventKey) as { payload_json?: string } | undefined
        if (row?.payload_json === undefined) return undefined
        const parsed: unknown = JSON.parse(row.payload_json)
        return eventTradePlanRecordProblem(parsed) === undefined ? parsed as EventTradePlanRecord : undefined
      } catch {
        return undefined
      }
    },
    readEventTradePlans(): readonly EventTradePlanRecord[] | undefined {
      try {
        const rows = database.prepare('select payload_json from event_trade_plans order by event_key asc').all() as Array<{ payload_json: string }>
        const plans: EventTradePlanRecord[] = []
        for (const row of rows) {
          const parsed: unknown = JSON.parse(row.payload_json)
          if (eventTradePlanRecordProblem(parsed) !== undefined) return undefined
          plans.push(parsed as EventTradePlanRecord)
        }
        return plans
      } catch {
        return undefined
      }
    }
  }
}
