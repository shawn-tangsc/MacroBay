import type { DatabaseSync } from 'node:sqlite'

import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'
import { analysisConclusionRetentionPolicy } from '../retention/analysisConclusionRetention'
import { analysisTriggerLedgerRetentionPolicy } from '../retention/analysisTriggerLedgerRetention'

/**
 * The analysis database's daily pass, in one place.
 *
 * S5 之后（旧摘要/时间轴/预测三表退役）本库只剩三个窗口：
 *
 * - **结论正文**：工作记录行的 `payload_json` 留十四天（与结论同数），到期清成 `{}` 由读口说
 *   `expired`；行仍留九十天（设计 §8 方案 a）。
 * - **信号账本**：十五天，独立事务（它必须在一个没有结论过期的夜里也能老去）。
 * - **运行/快照/组**：结论正文清掉之后不再需要正文图，按十四天时钟收；组只在没有任何引用且
 *   老于同一门槛时才删（2026-12-14 真机事故：新建空组当场被清扫，所以有年龄门槛）。
 *
 * 模型调用记录仍由 `marketAnalysisIoStore` 按自己的钟管，不在这里。
 */

export type MarketAnalysisRetentionInput = Readonly<{
  conclusionCutoffIso: string
  triggerLedgerCutoffIso: string
}>

export type MarketAnalysisRetentionResult = Readonly<{
  /** 本次清掉正文（payload_json 置 `{}`）的工作记录行数。 */
  thinned: number
  /** 本次删掉的工作记录行数（满 90 天）。 */
  deleted: number
  triggerLedgerDeleted?: number
  oldestKeptAtMs: number | null
}>

const TRIGGER_LEDGER_FAILURE_KEY = 'analysis.retention.triggerLedgerFailureCode'
/** 工作记录行保留 90 天，正文 14 天：行截止时刻由正文截止时刻再往前推 76 天得到。 */
const WORK_LOG_ROW_RETENTION_DAYS = 90
const WORK_LOG_BODY_RETENTION_DAYS = analysisConclusionRetentionPolicy.keepMs / 86_400_000
const DAY_MS = 86_400_000

/** 行截止时刻：`conclusionCutoffIso` 对应「现在 − 14 天」，再减 76 天即「现在 − 90 天」。 */
export function workLogRowCutoffIso(conclusionCutoffIso: string): string {
  const bodyMs = Date.parse(conclusionCutoffIso)
  if (!Number.isFinite(bodyMs)) throw new Error('analysis-retention-cutoff-invalid')
  return new Date(bodyMs - (WORK_LOG_ROW_RETENTION_DAYS - WORK_LOG_BODY_RETENTION_DAYS) * DAY_MS).toISOString()
}

export function retainMarketAnalysis(database: DatabaseSync, input: MarketAnalysisRetentionInput): MarketAnalysisRetentionResult {
  const { conclusionCutoffIso: cutoffIso, triggerLedgerCutoffIso } = input
  const triggerLedgerDeleted = deleteTriggerLedgerByAge(database, triggerLedgerCutoffIso)
  if (triggerLedgerDeleted === undefined) writeAnalysisMetaNote(database, TRIGGER_LEDGER_FAILURE_KEY, 'retention-failed')
  else clearAnalysisMetaNote(database, TRIGGER_LEDGER_FAILURE_KEY)

  const rowCutoffIso = workLogRowCutoffIso(cutoffIso)
  let thinned = 0
  let deleted = 0
  let deletedGroups = 0
  database.exec('begin')
  try {
    // 第一段：正文满 14 天清空（行还在，读口说 expired）。
    for (;;) {
      const seqs = (database.prepare(`select seq from ${workLogPolicy.table}
        where recorded_at < ? and payload_json != '{}'
        order by seq asc limit ${analysisConclusionRetentionPolicy.batchSize}`).all(cutoffIso) as Array<{ seq: number }>).map(row => Number(row.seq))
      if (seqs.length === 0) break
      database.prepare(`update ${workLogPolicy.table} set payload_json = '{}' where seq in (${placeholders(seqs.length)})`).run(...seqs)
      thinned += seqs.length
      if (seqs.length < analysisConclusionRetentionPolicy.batchSize) break
    }
    // 第二段：整行满 90 天删（AUTOINCREMENT 保证游标不复用）。
    for (;;) {
      const seqs = (database.prepare(`select seq from ${workLogPolicy.table}
        where recorded_at < ? order by seq asc limit ${analysisConclusionRetentionPolicy.batchSize}`).all(rowCutoffIso) as Array<{ seq: number }>).map(row => Number(row.seq))
      if (seqs.length === 0) break
      database.prepare(`delete from ${workLogPolicy.table} where seq in (${placeholders(seqs.length)})`).run(...seqs)
      deleted += seqs.length
      if (seqs.length < analysisConclusionRetentionPolicy.batchSize) break
    }
    // 第三段：运行/快照随结论正文一起老去；信号账本还引用的运行留到它自己的窗口。
    for (;;) {
      const runIds = (database.prepare(`select id from mi_analysis_runs
        where queued_at < ?
          and not exists (select 1 from mi_analysis_trigger_ledger l where l.analysis_run_id = mi_analysis_runs.id)
        order by queued_at asc limit ${analysisConclusionRetentionPolicy.batchSize}`).all(cutoffIso) as Array<{ id: string }>).map(row => String(row.id))
      if (runIds.length === 0) break
      database.prepare(`delete from mi_analysis_runs where id in (${placeholders(runIds.length)})`).run(...runIds)
      if (runIds.length < analysisConclusionRetentionPolicy.batchSize) break
    }
    database.prepare('delete from mi_analysis_snapshots where id not in (select snapshot_id from mi_analysis_runs)').run()
    // 第四段：组只在没有任何引用、且老于同一门槛时才删。
    for (;;) {
      const ids = (database.prepare(`select id from mi_analysis_event_groups
        where created_at < ?
          and not exists (select 1 from mi_analysis_snapshots n where n.event_group_id = mi_analysis_event_groups.id)
          and not exists (select 1 from mi_analysis_trigger_ledger l where l.event_group_id = mi_analysis_event_groups.id)
          and not exists (select 1 from mi_analysis_runs r where r.event_group_id = mi_analysis_event_groups.id)
          and not exists (select 1 from mi_analysis_event_groups o where o.superseded_by_group_id = mi_analysis_event_groups.id)
        limit ${analysisConclusionRetentionPolicy.batchSize}`).all(cutoffIso) as Array<{ id: string }>).map(row => String(row.id))
      if (ids.length === 0) break
      deletedGroups += ids.length
      database.prepare(`delete from mi_analysis_event_groups where id in (${placeholders(ids.length)})`).run(...ids)
      if (ids.length < analysisConclusionRetentionPolicy.batchSize) break
    }
    database.exec('commit')
  } catch (error) {
    database.exec('rollback')
    throw error
  }
  if (deletedGroups > 0) console.log(JSON.stringify({ marker: 'MI_ANALYSIS_EMPTY_GROUPS_PRUNED', deleted: deletedGroups, cutoffIso }))
  const oldest = database.prepare(`select min(recorded_at) as recorded_at from ${workLogPolicy.table}`).get() as { recorded_at: string | null } | undefined
  return Object.freeze({
    thinned,
    deleted,
    ...(triggerLedgerDeleted === undefined ? {} : { triggerLedgerDeleted }),
    oldestKeptAtMs: oldest?.recorded_at == null ? null : Date.parse(String(oldest.recorded_at))
  })
}

/**
 * Delete ledger rows older than their own window, in batches, in a transaction of their own.
 *
 * Returns `undefined` when the sweep could not run. The caller records that under its own key and
 * lets the conclusion pass continue: the two windows are independent facts, and a ledger sweep
 * failing must not be reported as a failed conclusion store.
 */
function deleteTriggerLedgerByAge(database: DatabaseSync, cutoffIso: string): number | undefined {
  const batchSize = analysisTriggerLedgerRetentionPolicy.batchSize
  let deleted = 0
  try {
    database.exec('begin immediate')
    for (;;) {
      const ids = (database.prepare(`select id from mi_analysis_trigger_ledger where created_at < ? order by created_at asc, id asc limit ${batchSize}`)
        .all(cutoffIso) as Array<{ id: string }>).map(row => String(row.id))
      if (ids.length === 0) break
      database.prepare(`delete from mi_analysis_trigger_ledger where id in (${placeholders(ids.length)})`).run(...ids)
      deleted += ids.length
      if (ids.length < batchSize) break
    }
    database.exec('commit')
    return deleted
  } catch {
    try { database.exec('rollback') } catch { /* preserve the original failure */ }
    return undefined
  }
}

/** The retention pass's ledger, in the analysis database's own meta table. */
export function writeAnalysisMetaNote(database: DatabaseSync, key: string, value: string): void {
  database.exec('create table if not exists mi_analysis_meta(key text primary key, value text not null)')
  database.prepare('insert into mi_analysis_meta(key,value) values(?,?) on conflict(key) do update set value=excluded.value').run(key, value)
}

function clearAnalysisMetaNote(database: DatabaseSync, key: string): void {
  database.exec('create table if not exists mi_analysis_meta(key text primary key, value text not null)')
  database.prepare('delete from mi_analysis_meta where key=?').run(key)
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(',')
}
