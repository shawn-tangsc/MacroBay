import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import { analysisIoRetentionPolicy } from '../retention/analysisIoRetention'
import { decodeAnalysisIoValue, encodeAnalysisIoValue, type AnalysisIoStoredValue } from '@platform/storage/analysisIoCodec'

export type { AnalysisIoStoredValue } from '@platform/storage/analysisIoCodec'

/**
 * One row per model call — not per analysis run.
 *
 * **成功调用不再存原文**（用户 2026-12-13 拍板）：判读那六/七问的答复要上屏，照旧存；其余调用成功时
 * 一返回就把两段正文抹掉、只留状态与耗时——行还在（调用次数与耗时是读者看得见的数），原文没了
 * （它已经结构化进素材表与结论记录，再留一份没人读）。失败、被回问、重跑一律完整留，那才是要查的。
 *
 *
 * A run may call the model twice (the one in-place repair) and a retried transport adds a third
 * call. Keeping only the last answer would delete exactly the material a post-mortem needs: why the
 * first call was thrown away. The row is written *before* the call, so a process killed inside the
 * 240 s timeout still leaves the rendered prompt behind; the answer column is filled afterwards.
 *
 * The prompt and the answer are gzipped so the "30 days / 100 MB" promise is measured against the
 * bytes actually on disk. Storing them uncompressed would shorten the real window while the copy
 * still said thirty days.
 */

export const analysisIoCallKinds = ['initial', 'repair', 'transport-retry', 'session-plan', 'dialogue'] as const
export type AnalysisIoCallKind = (typeof analysisIoCallKinds)[number]

export const analysisIoOutputStatuses = ['inflight', 'answered', 'invalid-json', 'transport-error', 'cancelled'] as const

/**
 * `withheld_reason` 的第二个值：调用成功、按口径不留正文（用户 2026-12-13）。
 *
 * 与 `credential-shape`（题面里出现疑似密钥）分开记：一个是我们选择不留，一个是安全上不能留，
 * 排障时两者要能一眼分开。
 */
export const answeredBodyDroppedReason = 'answered-body-dropped'
export type AnalysisIoOutputStatus = (typeof analysisIoOutputStatuses)[number]

export type AnalysisIoRow = Readonly<{
  id: string
  schemaVersion: number
  analysisRunId: string
  callIndex: number
  callKind: AnalysisIoCallKind
  modelProviderId: string | null
  modelId: string | null
  /** 换段后实际发往的新 part sessionId；旧记录/未换段为 null。 */
  sessionId: string | null
  promptVersion: string | null
  timeoutMs: number | null
  prompt: AnalysisIoStoredValue
  promptBytes: number | null
  promptSha256: string | null
  output: AnalysisIoStoredValue
  outputBytes: number | null
  outputSha256: string | null
  outputStatus: AnalysisIoOutputStatus
  failureDetailCode: string | null
  withheldReason: string | null
  createdAt: string
  updatedAt: string
}>

export type AnalysisIoBeginInput = Readonly<{
  analysisRunId: string
  /** 1 for the first call of the run, 2 for the repair, 3 for a transport retry. */
  callIndex: number
  callKind: AnalysisIoCallKind
  /** The rendered prompt as a JSON value (the message array). Serialized here, then gzipped. */
  prompt: unknown
  modelProviderId?: string | null
  modelId?: string | null
  promptVersion?: string | null
  timeoutMs?: number | null
  /**
   * `credential-shape` when the prompt carried something shaped like a key: the call is recorded but
   * the body column stays empty. The hash and byte count are still written, so the row proves a
   * prompt existed without storing it.
   */
  withheldReason?: string | null
  atMs?: number
}>

export type AnalysisIoCompletionInput = Readonly<{
  id: string
  outputStatus: AnalysisIoOutputStatus
  /** The model's answer. Absent when the call never returned (timeout, transport error, cancel). */
  output?: unknown
  failureDetailCode?: string | null
  /** 换段后实际发往的新 part sessionId（调用完成后由 trace 回填）。 */
  sessionId?: string | null
  /**
   * 成功时是否保留题面与答复的正文（默认保留）。
   *
   * 传 `false` 表示「这次调用成功了、它的正文不值得留」：两段 gzip 抹成空、字节数记 0，
   * **行本身留着**——一张只记成功调用的空壳仍是「这次调用发生过」的证据，删行会让调用次数少算。
   * 失败/被回问/重跑的调用不要传它（或传 true）：那些正文正是事后要查的东西。
   */
  retainBodies?: boolean
  atMs?: number
}>

export type AnalysisIoUsage = Readonly<{ rows: number; bytes: number }>

export type AnalysisIoRetentionResult = Readonly<{
  deleted: number
  /** 判读问答（新闻线）删掉的行数：30 天窗口。 */
  deletedInterpretation: number
  /** 其余调用删掉的行数：7 天窗口。 */
  deletedOther: number
  bytesBefore: number
  bytesAfter: number
  oldestKeptAtMs: number | null
}>

export type AnalysisIoStore = Readonly<{
  begin: (input: AnalysisIoBeginInput) => Readonly<{ id: string; createdAt: string }>
  complete: (input: AnalysisIoCompletionInput) => boolean
  readByRunId: (analysisRunId: string) => readonly AnalysisIoRow[]
  /**
   * 这一天**实际发生了多少次模型调用**（一行 = 一次调用，含失败的调用）。
   * 配额按运行记账，这个数回答的是「今天实际花了几次」——两个数不是一个数，不许互相代替。
   */
  countCreatedSince: (isoInclusive: string) => number
  usage: () => AnalysisIoUsage
  /**
   * 两条窗口各删各的：判读问答按 `interpretationCutoffIso`（30 天），其余按 `otherCutoffIso`（7 天），
   * 之后再看字节天花板。判读行是谁：**它所属的运行 `analysis_kind='news'`**——唯一判据，不猜。
   */
  retention: (input: Readonly<{
    interpretationCutoffIso: string
    otherCutoffIso: string
    byteBudgetBytes?: number
  }>) => AnalysisIoRetentionResult
}>

/** Additive: a new install gets the table from here, an existing database gets it if it is missing. */
export function migrateAnalysisIo(database: DatabaseSync): void {
  database.exec(`
    create table if not exists mi_analysis_io (
      id text primary key,
      schema_version integer not null,
      analysis_run_id text not null,
      call_index integer not null,
      call_kind text not null,
      model_provider_id text,
      model_id text,
      session_id text,
      prompt_version text,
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
      updated_at text not null,
      unique(analysis_run_id, call_index)
    );
    create index if not exists idx_mi_analysis_io_created on mi_analysis_io(created_at)
  `)
  const columns = (database.prepare('pragma table_info(mi_analysis_io)').all() as Array<{ name: unknown }>).map(row => String(row.name))
  if (!columns.includes('session_id')) database.exec('alter table mi_analysis_io add column session_id text')
}

export function createAnalysisIoStore(database: DatabaseSync): AnalysisIoStore {
  return Object.freeze({
    begin(input) {
      assertRunId(input.analysisRunId)
      if (!Number.isSafeInteger(input.callIndex) || input.callIndex < 1) throw new Error('analysis-io-call-index-invalid')
      assertCallKind(input.callKind)
      if (input.prompt === undefined) throw new Error('analysis-io-prompt-incomplete')
      const atMs = input.atMs ?? Date.now()
      const createdAt = new Date(atMs).toISOString()
      const withheldReason = input.withheldReason ?? null
      const encoded = encodeAnalysisIoValue(input.prompt)
      const id = `mi-io-${randomUUID()}`
      // A withheld prompt keeps its size and digest but not its body: the row still says a call was
      // made, and the reader's run is unaffected.
      const gzip = withheldReason ? null : encoded.gzip
      const sha256 = encoded.sha256
      database.prepare(`insert into mi_analysis_io
        (id,schema_version,analysis_run_id,call_index,call_kind,model_provider_id,model_id,session_id,prompt_version,timeout_ms,prompt_gzip,prompt_bytes,prompt_sha256,output_gzip,output_bytes,output_sha256,output_status,failure_detail_code,withheld_reason,created_at,updated_at)
        values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        id, 1, input.analysisRunId, input.callIndex, input.callKind,
        input.modelProviderId ?? null, input.modelId ?? null, null, input.promptVersion ?? null, input.timeoutMs ?? null,
        gzip, encoded.bytes, sha256,
        null, null, null, 'inflight', null, withheldReason, createdAt, createdAt)
      return Object.freeze({ id, createdAt })
    },
    complete(input) {
      if (typeof input.id !== 'string' || input.id.length === 0) throw new Error('analysis-io-id-invalid')
      assertOutputStatus(input.outputStatus)
      if (input.outputStatus === 'inflight') throw new Error('analysis-io-output-status-invalid')
      const current = database.prepare('select 1 as present from mi_analysis_io where id=?').get(input.id)
      if (!current) return false
      const atMs = input.atMs ?? Date.now()
      const updatedAt = new Date(atMs).toISOString()
      if (input.output === undefined) {
        database.prepare('update mi_analysis_io set output_status=?, failure_detail_code=?, session_id=coalesce(session_id,?), updated_at=? where id=?')
          .run(input.outputStatus, input.failureDetailCode ?? null, input.sessionId ?? null, updatedAt, input.id)
        return true
      }
      // 成功且调用方明说「这次正文不值得留」（用户 2026-12-13）：两段正文一起抹掉，行留着。
      // 题面与答复都抹——只抹一半的行，事后看是个「留了题面却没有答复」的谜。
      // 摘要哈希留着：它证明这一行曾经有过一段题面，而正文本身按口径不进库。
      if (input.outputStatus === 'answered' && input.retainBodies === false) {
        database.prepare('update mi_analysis_io set prompt_gzip=null, prompt_bytes=0, output_gzip=null, output_bytes=0, output_status=?, failure_detail_code=?, withheld_reason=?, session_id=coalesce(session_id,?), updated_at=? where id=?')
          .run(input.outputStatus, input.failureDetailCode ?? null, answeredBodyDroppedReason, input.sessionId ?? null, updatedAt, input.id)
        return true
      }
      const encoded = encodeAnalysisIoValue(input.output)
      // The answer is never withheld by the prompt's marker: the marker describes the prompt, and the
      // model answered regardless. The answer has its own storage path in the output column.
      database.prepare('update mi_analysis_io set output_gzip=?, output_bytes=?, output_sha256=?, output_status=?, failure_detail_code=?, session_id=coalesce(session_id,?), updated_at=? where id=?')
        .run(encoded.gzip, encoded.bytes, encoded.sha256, input.outputStatus, input.failureDetailCode ?? null, input.sessionId ?? null, updatedAt, input.id)
      return true
    },
    readByRunId(analysisRunId) {
      const rows = database.prepare('select * from mi_analysis_io where analysis_run_id=? order by call_index asc, id asc').all(analysisRunId) as StoredIoRow[]
      return Object.freeze(rows.map(fromStoredRow))
    },
    countCreatedSince(isoInclusive) {
      if (typeof isoInclusive !== 'string' || isoInclusive.length === 0) throw new Error('analysis-io-cutoff-invalid')
      const row = database.prepare('select count(*) as count from mi_analysis_io where created_at >= ?').get(isoInclusive) as { count: number } | undefined
      return Number(row?.count ?? 0)
    },
    usage() {
      return Object.freeze({ rows: countRows(database), bytes: totalBytes(database) })
    },
    retention(input) {
      for (const value of [input.interpretationCutoffIso, input.otherCutoffIso]) {
        if (typeof value !== 'string' || value.length === 0) throw new Error('analysis-io-cutoff-invalid')
      }
      const budget = input.byteBudgetBytes ?? analysisIoRetentionPolicy.byteBudget
      if (!Number.isSafeInteger(budget) || budget < 0) throw new Error('analysis-io-budget-invalid')
      const batchSize = analysisIoRetentionPolicy.batchSize
      const bytesBefore = totalBytes(database)
      let deleted = 0
      let deletedInterpretation = 0
      let deletedOther = 0
      // 判读行是谁：它所属的运行 `analysis_kind='news'`。**认不出来的一律按长窗口**（30 天）：
      // 运行行可能早被别的保留期删掉、运行表也可能不在——那时宁可按三十天留着，也不按七天误删
      // 详情页「原始问答」要读的那几问。多留几天只占几行空壳，删早了是内容没了。
      const classified = hasRunAnalysisKind(database)
      const otherWhere = classified
        ? `exists (select 1 from mi_analysis_runs r where r.id = mi_analysis_io.analysis_run_id and coalesce(r.analysis_kind, '') <> 'news')`
        : '0 = 1'
      const interpretationWhere = `not (${otherWhere})`
      database.exec('begin immediate')
      try {
        // 两条窗口各删各的，先按年龄：窗口过了就该走，哪怕文件还小。
        for (;;) {
          const ids = (database.prepare(`select id from mi_analysis_io where created_at < ? and ${otherWhere} order by created_at asc, id asc limit ${batchSize}`)
            .all(input.otherCutoffIso) as Array<{ id: string }>).map(row => String(row.id))
          if (ids.length === 0) break
          deleteRows(database, ids)
          deleted += ids.length
          deletedOther += ids.length
          if (ids.length < batchSize) break
        }
        for (;;) {
          const ids = (database.prepare(`select id from mi_analysis_io where created_at < ? and ${interpretationWhere} order by created_at asc, id asc limit ${batchSize}`)
            .all(input.interpretationCutoffIso) as Array<{ id: string }>).map(row => String(row.id))
          if (ids.length === 0) break
          deleteRows(database, ids)
          deleted += ids.length
          deletedInterpretation += ids.length
          if (ids.length < batchSize) break
        }
        // Then the ceiling, oldest first, until the actual bytes are back under it. Running the sum
        // over the rows themselves is what keeps "100 MB" true when prompts change size.
        let bytes = totalBytes(database)
        while (bytes > budget) {
          const oldest = database.prepare(`select id, coalesce(length(prompt_gzip),0)+coalesce(length(output_gzip),0) as bytes from mi_analysis_io order by created_at asc, id asc limit ${batchSize}`).all() as Array<{ id: string; bytes: number }>
          if (oldest.length === 0) break
          // Delete only as much of the batch as the excess needs: dropping the whole batch would
          // overshoot the ceiling by up to a batch and shorten the real window for no reason.
          const excess = bytes - budget
          const ids: string[] = []
          let released = 0
          for (const row of oldest) {
            ids.push(String(row.id))
            released += Number(row.bytes)
            if (released >= excess) break
          }
          deleteRows(database, ids)
          deleted += ids.length
          bytes -= released
        }
        database.exec('commit')
      } catch (error) {
        try { database.exec('rollback') } catch { /* preserve the original failure */ }
        throw error
      }
      const oldest = database.prepare('select min(created_at) as created_at from mi_analysis_io').get() as { created_at: string | null } | undefined
      return Object.freeze({
        deleted,
        deletedInterpretation,
        deletedOther,
        bytesBefore,
        bytesAfter: totalBytes(database),
        oldestKeptAtMs: oldest?.created_at == null ? null : Date.parse(String(oldest.created_at))
      })
    }
  })
}

type StoredIoRow = Readonly<{
  id: string
  schema_version: number
  analysis_run_id: string
  call_index: number
  call_kind: string
  model_provider_id: string | null
  model_id: string | null
  session_id?: string | null
  prompt_version: string | null
  timeout_ms: number | null
  prompt_gzip: Uint8Array | null
  prompt_bytes: number | null
  prompt_sha256: string | null
  output_gzip: Uint8Array | null
  output_bytes: number | null
  output_sha256: string | null
  output_status: string
  failure_detail_code: string | null
  withheld_reason: string | null
  created_at: string
  updated_at: string
}>

function fromStoredRow(row: StoredIoRow): AnalysisIoRow {
  const withheldReason = row.withheld_reason ?? null
  return Object.freeze({
    id: String(row.id),
    schemaVersion: Number(row.schema_version),
    analysisRunId: String(row.analysis_run_id),
    callIndex: Number(row.call_index),
    callKind: String(row.call_kind) as AnalysisIoCallKind,
    modelProviderId: row.model_provider_id ?? null,
    modelId: row.model_id ?? null,
    sessionId: row.session_id ?? null,
    promptVersion: row.prompt_version ?? null,
    timeoutMs: row.timeout_ms == null ? null : Number(row.timeout_ms),
    prompt: decodeAnalysisIoValue(row.prompt_gzip, withheldReason ? 'withheld' : 'absent'),
    promptBytes: row.prompt_bytes == null ? null : Number(row.prompt_bytes),
    promptSha256: row.prompt_sha256 ?? null,
    output: decodeAnalysisIoValue(row.output_gzip, 'absent'),
    outputBytes: row.output_bytes == null ? null : Number(row.output_bytes),
    outputSha256: row.output_sha256 ?? null,
    outputStatus: String(row.output_status) as AnalysisIoOutputStatus,
    failureDetailCode: row.failure_detail_code ?? null,
    withheldReason,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  })
}

/** 运行表在、且带 `analysis_kind` 列，才谈得上「这条 io 行属于判读」。 */
function hasRunAnalysisKind(database: DatabaseSync): boolean {
  try {
    const table = database.prepare("select name from sqlite_master where type='table' and name='mi_analysis_runs'").get()
    if (table === undefined) return false
    return (database.prepare('pragma table_info(mi_analysis_runs)').all() as Array<{ name: unknown }>).some(column => String(column.name) === 'analysis_kind')
  } catch {
    return false
  }
}

function deleteRows(database: DatabaseSync, ids: readonly string[]): void {
  const placeholders = ids.map(() => '?').join(',')
  database.prepare(`delete from mi_analysis_io where id in (${placeholders})`).run(...ids)
}

function totalBytes(database: DatabaseSync): number {
  const row = database.prepare(`select coalesce(sum(coalesce(length(prompt_gzip),0)+coalesce(length(output_gzip),0)),0) as bytes from mi_analysis_io`).get() as { bytes: number } | undefined
  return Number(row?.bytes ?? 0)
}

function countRows(database: DatabaseSync): number {
  const row = database.prepare('select count(*) as count from mi_analysis_io').get() as { count: number } | undefined
  return Number(row?.count ?? 0)
}

function assertRunId(value: string): void {
  if (typeof value !== 'string' || value.length === 0) throw new Error('analysis-io-run-id-invalid')
}

function assertCallKind(value: string): void {
  if (!(analysisIoCallKinds as readonly string[]).includes(value)) throw new Error('analysis-io-call-kind-invalid')
}

function assertOutputStatus(value: string): void {
  if (!(analysisIoOutputStatuses as readonly string[]).includes(value)) throw new Error('analysis-io-output-status-invalid')
}
