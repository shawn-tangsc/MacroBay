import type { DatabaseSync } from 'node:sqlite'

import { withWorkRecordTransaction as withWorkLogTransaction } from '@platform/agent-hall/store/workLogHelpers'

/**
 * 请求被拒的留痕（用户 2026-12-07）：**独立一张表**，不是运行行。
 *
 * 被拒的那一次在创建运行之前就结束了，`mi_analysis_runs` 里本来就没有它；把它塞成假运行会污染
 * 额度、时间轴与失败语义。所以它只记「哪一次请求、哪一档、什么原因码、取哪句人话」。
 *
 * 两条纪律：
 * 1. **写失败不阻断请求**：调用方捕获后只记诊断（`MI_ANALYSIS_REFUSAL_NOT_RECORDED`）；
 * 2. 读不到就是空数组：失败明细那一栏是增强，不是主链路。
 */
export type RequestRefusalRow = Readonly<{
  id: string
  occurredAt: string
  triggerKey: string
  moduleId: string | null
  reason: string
  errorCode: string
  sentenceKey: string
}>

export type RequestRefusalInput = Readonly<{
  id: string
  occurredAt: string
  triggerKey: string
  moduleId?: string | null
  reason: string
  errorCode: string
  sentenceKey: string
}>

export function createRequestRefusalStore(
  database: DatabaseSync,
  schemaVersion: number,
  /** W3：被拒也是一次动作的终态（`refused`），与留痕同一笔事务。 */
  onRecorded?: (value: RequestRefusalInput) => void
): Readonly<{
    appendRequestRefusal: (value: RequestRefusalInput) => void
    listRequestRefusals: (limit?: number) => readonly RequestRefusalRow[]
  }> {
  return {
    appendRequestRefusal(value) {
      withWorkLogTransaction(database, () => {
        database.prepare('insert into mi_analysis_request_refusals (id,schema_version,occurred_at,trigger_key,module_id,reason,error_code,sentence_key,created_at) values (?,?,?,?,?,?,?,?,?)')
          .run(value.id, schemaVersion, value.occurredAt, value.triggerKey, value.moduleId ?? null, value.reason, value.errorCode, value.sentenceKey, value.occurredAt)
        onRecorded?.(value)
      })
    },
    listRequestRefusals(limit = 50) {
      const rows = database.prepare('select id,occurred_at,trigger_key,module_id,reason,error_code,sentence_key from mi_analysis_request_refusals order by occurred_at desc, id desc limit ?').all(limit) as Record<string, unknown>[]
      return rows.map(row => ({
        id: String(row.id), occurredAt: String(row.occurred_at), triggerKey: String(row.trigger_key),
        moduleId: row.module_id === null ? null : String(row.module_id),
        reason: String(row.reason), errorCode: String(row.error_code), sentenceKey: String(row.sentence_key)
      }))
    }
  }
}
