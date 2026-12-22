import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import { decodeAnalysisIoValue, encodeAnalysisIoValue, type AnalysisIoStoredValue }
  from '@platform/storage/analysisIoCodec'

/**
 * 解读调用的**回执行**（用户 2026-12-15：解读改走 DSH 丑牛，按子鼠/申猴的方式留痕）。
 *
 * 为什么另开一张最小表、而不是塞进 `mi_analysis_io`：那张表的每行属于一次分析运行
 * （`analysis_run_id` 是必填、读口按 run id、保留期按 `analysis_kind`）。解读没有分析运行行，
 * 硬造一条只为了让外键成立，会让「分析运行列表」里冒出一些根本不是分析的运行。
 * 所以**同形不同表**：同样的 gzip + 字节数 + sha256、同样的「先落题面、回来补结果」两步，
 * 但归属是解读自己的（事件键 + 数据指纹 + 语言 + 版本）。
 *
 * 三条口径（与 `mi_analysis_io` 一致，不另立一套）：
 * 1. **先落题面再调用**：`begin` 写 `inflight`，模型回来 `complete` 回填结果/失败码；
 * 2. **成功不留原文**：`answered` 行抹掉题面与答复正文，只留字节数与摘要——正文在解读表里，
 *    这里只回答「谁在哪一刻花了多少次调用」；
 * 3. **失败必留原文**：`failed` 行的题面保留，`failure_detail_code` 写具名码（`dsh-runtime-unavailable`
 *    / `dsh-invoke-failed` / DSH 自己的码），事后能照原题重放一次。
 *
 * 保留期：**30 天**（`calendarInterpretationIoRetentionDays`），`begin` 时顺手清过期行——
 * 不另开一个定时作业，也不给这张诊断表无限增长。
 *
 * 读口：`readByEventKey`（按事件键、最新在前）。今天只有诊断与用例读它，不进界面。
 */
export const calendarInterpretationIoRetentionDays = 30

const table = 'mi_calendar_interpretation_io'
const answeredBodyDroppedReason = 'bodies-dropped-on-success'

export type CalendarInterpretationIoStatus = 'inflight' | 'answered' | 'failed'

export type CalendarInterpretationIoRow = Readonly<{
  id: string
  eventKey: string
  dataKey: string
  locale: string
  generation: number
  botId?: string
  providerId?: string
  promptBytes: number
  outputStatus: CalendarInterpretationIoStatus
  /** 具名失败明细（闭集外也照原样存：DSH 的码是事实，不许糊成 provider-error）。 */
  failureDetailCode?: string
  withheldReason?: string
  createdAt: string
  updatedAt: string
  /** 题面的读口：成功行已按口径抹掉 → `state: 'absent'`。 */
  prompt: AnalysisIoStoredValue
  /** 答复的读口：没有答复时没有这个键（不拿空串冒充「答复是空的」）。 */
  output?: AnalysisIoStoredValue
}>

type StoredRow = Readonly<{
  id: string; event_key: string; data_key: string; locale: string; generation: number
  bot_id: string | null; provider_id: string | null; prompt_bytes: number | null
  output_gzip: Uint8Array | null; output_status: string; failure_detail_code: string | null
  withheld_reason: string | null; created_at: string; updated_at: string
  prompt_gzip: Uint8Array | null
}>

/** 增量建表（可重入）：新装与老库都走这里，不动 `mi_macro_calendar_migrations` 的版本序列。 */
export function migrateCalendarInterpretationIo(database: DatabaseSync): void {
  database.exec(`
    create table if not exists ${table} (
      id text primary key,
      schema_version integer not null,
      event_key text not null,
      data_key text not null,
      locale text not null,
      generation integer not null,
      bot_id text,
      provider_id text,
      timeout_ms integer,
      prompt_gzip blob,
      prompt_bytes integer,
      prompt_sha256 text,
      output_gzip blob,
      output_bytes integer,
      output_sha256 text,
      output_status text not null,
      failure_detail_code text,
      withheld_reason text,
      created_at text not null,
      updated_at text not null
    );
    create index if not exists idx_mi_calendar_interpretation_io_event on ${table}(event_key, created_at desc);
    create index if not exists idx_mi_calendar_interpretation_io_created on ${table}(created_at)
  `)
}

export type CalendarInterpretationIoStore = Readonly<{
  begin: (input: Readonly<{
    eventKey: string; dataKey: string; locale: string; generation: number
    botId?: string; providerId?: string; timeoutMs?: number; prompt: unknown; atMs?: number
  }>) => Readonly<{ id: string; createdAt: string }>
  complete: (input: Readonly<{
    id: string
    status: Exclude<CalendarInterpretationIoStatus, 'inflight'>
    failureDetailCode?: string
    output?: unknown
    /** 成功行不留正文（题面与答复一起抹，只留字节数与摘要）。 */
    retainBodies?: boolean
    atMs?: number
  }>) => boolean
  readByEventKey: (input: Readonly<{ eventKey: string }>) => readonly CalendarInterpretationIoRow[]
  /** 删掉早于这个时刻的行；回删除条数。 */
  purgeOlderThan: (cutoffIso: string) => number
}>

export function createCalendarInterpretationIoStore(database: DatabaseSync): CalendarInterpretationIoStore {
  migrateCalendarInterpretationIo(database)
  const purgeBefore = (atMs: number): void => {
    const cutoff = new Date(atMs - calendarInterpretationIoRetentionDays * 24 * 60 * 60 * 1000).toISOString()
    database.prepare(`delete from ${table} where created_at < ?`).run(cutoff)
  }
  return Object.freeze({
    begin(input) {
      for (const value of [input.eventKey, input.dataKey, input.locale]) {
        if (typeof value !== 'string' || value.length === 0) throw new Error('calendar-interpretation-io-identity-invalid')
      }
      if (!Number.isSafeInteger(input.generation) || input.generation < 1) {
        throw new Error('calendar-interpretation-io-generation-invalid')
      }
      const atMs = input.atMs ?? Date.now()
      // 顺带清过期行：这张表没有别的生命周期，别为它再挂一个作业。
      purgeBefore(atMs)
      const createdAt = new Date(atMs).toISOString()
      const encoded = encodeAnalysisIoValue(input.prompt)
      const id = `mi-ci-io-${randomUUID()}`
      database.prepare(`insert into ${table}
        (id,schema_version,event_key,data_key,locale,generation,bot_id,provider_id,timeout_ms,prompt_gzip,prompt_bytes,prompt_sha256,output_gzip,output_bytes,output_sha256,output_status,failure_detail_code,withheld_reason,created_at,updated_at)
        values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        id, 1, input.eventKey, input.dataKey, input.locale, input.generation,
        input.botId ?? null, input.providerId ?? null, input.timeoutMs ?? null,
        encoded.gzip, encoded.bytes, encoded.sha256,
        null, null, null, 'inflight', null, null, createdAt, createdAt)
      return Object.freeze({ id, createdAt })
    },
    complete(input) {
      const current = database.prepare(`select 1 as present from ${table} where id=?`).get(input.id)
      if (current === undefined) return false
      const updatedAt = new Date(input.atMs ?? Date.now()).toISOString()
      if (input.output === undefined) {
        database.prepare(`update ${table} set output_status=?, failure_detail_code=?, updated_at=? where id=?`)
          .run(input.status, input.failureDetailCode ?? null, updatedAt, input.id)
        return true
      }
      if (input.status === 'answered' && input.retainBodies === false) {
        // 成功不留原文：题面与答复一起抹，摘要留着证明这一行曾经有过内容。
        database.prepare(`update ${table} set prompt_gzip=null, prompt_bytes=0, output_gzip=null, output_bytes=0,
          output_status=?, failure_detail_code=?, withheld_reason=?, updated_at=? where id=?`)
          .run(input.status, input.failureDetailCode ?? null, answeredBodyDroppedReason, updatedAt, input.id)
        return true
      }
      const encoded = encodeAnalysisIoValue(input.output)
      database.prepare(`update ${table} set output_gzip=?, output_bytes=?, output_sha256=?, output_status=?,
        failure_detail_code=?, updated_at=? where id=?`)
        .run(encoded.gzip, encoded.bytes, encoded.sha256, input.status, input.failureDetailCode ?? null, updatedAt, input.id)
      return true
    },
    readByEventKey(input) {
      const rows = database.prepare(`select * from ${table} where event_key=? order by created_at desc, id desc`)
        .all(input.eventKey) as StoredRow[]
      return Object.freeze(rows.map((row): CalendarInterpretationIoRow => ({
        id: row.id, eventKey: row.event_key, dataKey: row.data_key, locale: row.locale,
        generation: Number(row.generation),
        ...(row.bot_id === null ? {} : { botId: row.bot_id }),
        ...(row.provider_id === null ? {} : { providerId: row.provider_id }),
        promptBytes: Number(row.prompt_bytes ?? 0),
        outputStatus: (row.output_status === 'answered' || row.output_status === 'failed'
          ? row.output_status : 'inflight') as CalendarInterpretationIoStatus,
        ...(row.failure_detail_code === null ? {} : { failureDetailCode: row.failure_detail_code }),
        ...(row.withheld_reason === null ? {} : { withheldReason: row.withheld_reason }),
        createdAt: row.created_at, updatedAt: row.updated_at,
        prompt: decodeAnalysisIoValue(row.prompt_gzip, row.withheld_reason === null ? 'absent' : 'withheld'),
        ...(row.output_gzip === null && row.output_status !== 'answered'
          ? {} : { output: decodeAnalysisIoValue(row.output_gzip, 'absent') })
      })))
    },
    purgeOlderThan(cutoffIso) {
      if (typeof cutoffIso !== 'string' || cutoffIso.length === 0) throw new Error('calendar-interpretation-io-cutoff-invalid')
      const result = database.prepare(`delete from ${table} where created_at < ?`).run(cutoffIso)
      return Number(result.changes ?? 0)
    }
  })
}
