import type { DatabaseSync } from 'node:sqlite'

import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'

/**
 * 一次性清理「重启后误补」的 reconcile 行（2026-12-18 缺陷）。
 *
 * 旧版 `openRunningBefore` 没有按 `work_key` 折叠，导致历史上有过 running 行的老链每次重启都被
 * 重新补一条终态行（这些行缺 `titleParams` / `detailRef`，且顶掉了链上真实的已完成行）。
 *
 * 清理规则（严格只认事实，不改写真实行）：
 * - 一条 reconcile 行 = `payload.reconciled === true` 或 `payload.reason === 'startup-reconciled-unknown'`；
 * - 某链在它之前已有**非 reconcile 的真实终态行**（`succeeded/failed/stopped/skipped/refused`）→ 删；
 * - 只有 running、前面没有真实终态的链 → 保留一条 reconcile 行（取最新）；
 * - 删前把整行备份进 `agent_hall_work_log_reconciled_purged`；单事务；写后对账；重复跑为 0。
 */
export const PURGED_RECONCILED_WORK_LOG_TABLE = 'agent_hall_work_log_reconciled_purged'

const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'stopped', 'skipped', 'refused'])

export type ReconciledPurgeSample = Readonly<{
  seq: number
  workKey: string
  revision: number
  status: string
  titleParamsJson: string
  detailRefJson: string
  payloadJson: string
}>

export type ReconciledPurgeReport = Readonly<{
  dryRun: boolean
  table: string
  backupTable: string
  totalRows: number
  reconcileRows: number
  deleteRows: number
  keepRows: number
  chainsWithReconcile: number
  chainsPurged: number
  removed: number
  backedUp: number
  afterRows: number
  samples: Readonly<{ deleted: readonly ReconciledPurgeSample[]; kept: readonly ReconciledPurgeSample[] }>
}>

type Row = {
  seq: number
  work_key: string
  revision: number
  status: string
  title_key: string
  title_params_json: string
  detail_ref_json: string
  payload_json: string
}

function isReconcilePayload(payloadJson: string): boolean {
  try {
    const payload = JSON.parse(payloadJson) as Record<string, unknown> | null
    if (payload === null || typeof payload !== 'object') return false
    return payload.reconciled === true || payload.reason === 'startup-reconciled-unknown'
  } catch {
    return false
  }
}

function sampleOf(row: Row): ReconciledPurgeSample {
  return Object.freeze({
    seq: row.seq,
    workKey: row.work_key,
    revision: row.revision,
    status: row.status,
    titleParamsJson: row.title_params_json,
    detailRefJson: row.detail_ref_json,
    payloadJson: row.payload_json
  })
}

function pickSamples(rows: readonly Row[]): readonly ReconciledPurgeSample[] {
  if (rows.length === 0) return Object.freeze([])
  const indexes = [...new Set([0, Math.floor((rows.length - 1) / 2), rows.length - 1])]
  return Object.freeze(indexes.map((index) => sampleOf(rows[index]!)))
}

function countRows(database: DatabaseSync, table: string): number {
  const row = database.prepare(`select count(*) as total from ${table}`).get() as Record<string, unknown> | undefined
  return Number(row?.total ?? 0)
}

function plan(database: DatabaseSync): Readonly<{
  rows: readonly Row[]
  deleteRows: readonly Row[]
  keptRows: readonly Row[]
  reconcileRows: number
  chainsWithReconcile: number
  chainsPurged: number
}> {
  const rows = database
    .prepare(
      `select seq, work_key, revision, status, title_key, title_params_json, detail_ref_json, payload_json
         from ${workLogPolicy.table}
        order by work_key asc, seq asc`
    )
    .all() as unknown as readonly Row[]
  const byWorkKey = new Map<string, Row[]>()
  for (const row of rows) {
    const chain = byWorkKey.get(row.work_key)
    if (chain === undefined) byWorkKey.set(row.work_key, [row])
    else chain.push(row)
  }
  const deleteSeqs = new Set<number>()
  const keptSeqs = new Set<number>()
  let reconcileRows = 0
  let chainsWithReconcile = 0
  let chainsPurged = 0
  for (const chain of byWorkKey.values()) {
    const reconcile = chain.filter((row) => isReconcilePayload(row.payload_json))
    if (reconcile.length === 0) continue
    reconcileRows += reconcile.length
    chainsWithReconcile += 1
    const terminalSeqs = chain
      .filter((row) => !isReconcilePayload(row.payload_json) && TERMINAL_STATUSES.has(row.status))
      .map((row) => row.seq)
    const remaining: Row[] = []
    for (const row of reconcile) {
      if (terminalSeqs.some((seq) => seq < row.seq)) deleteSeqs.add(row.seq)
      else remaining.push(row)
    }
    // 只有 running、前面没有真实终态的链：只留最新一条 reconcile 行。
    const keep = remaining.length === 0 ? undefined : remaining[remaining.length - 1]
    for (const row of remaining) {
      if (row === keep) keptSeqs.add(row.seq)
      else deleteSeqs.add(row.seq)
    }
    if (deleteSeqs.size > 0 && chain.some((row) => deleteSeqs.has(row.seq))) chainsPurged += 1
  }
  const deleteRows = rows.filter((row) => deleteSeqs.has(row.seq))
  const keptRows = rows.filter((row) => keptSeqs.has(row.seq))
  return { rows, deleteRows, keptRows, reconcileRows, chainsWithReconcile, chainsPurged }
}

/** 只读计划（报告用）：不写库。 */
export function reportReconciledWorkLogPurge(database: DatabaseSync): ReconciledPurgeReport {
  return purgeMistakenReconciledWorkLogs(database, { dryRun: true })
}

export function purgeMistakenReconciledWorkLogs(
  database: DatabaseSync,
  options: Readonly<{ dryRun?: boolean }> = {}
): ReconciledPurgeReport {
  const dryRun = options.dryRun === true
  const planned = plan(database)
  const base = {
    dryRun,
    table: workLogPolicy.table,
    backupTable: PURGED_RECONCILED_WORK_LOG_TABLE,
    totalRows: planned.rows.length,
    reconcileRows: planned.reconcileRows,
    deleteRows: planned.deleteRows.length,
    keepRows: planned.keptRows.length,
    chainsWithReconcile: planned.chainsWithReconcile,
    chainsPurged: planned.chainsPurged,
    samples: Object.freeze({
      deleted: pickSamples(planned.deleteRows),
      kept: pickSamples(planned.keptRows)
    })
  }
  if (dryRun || planned.deleteRows.length === 0) {
    return Object.freeze({ ...base, removed: 0, backedUp: 0, afterRows: planned.rows.length })
  }
  const targetCount = planned.deleteRows.length
  const before = countRows(database, workLogPolicy.table)
  database.exec('BEGIN IMMEDIATE')
  try {
    database.exec(
      `CREATE TABLE IF NOT EXISTS ${PURGED_RECONCILED_WORK_LOG_TABLE} AS `
        + `SELECT *, '' AS purged_at FROM ${workLogPolicy.table} WHERE 0`
    )
    database.exec('DROP TABLE IF EXISTS temp.purged_reconciled_seqs')
    database.exec('CREATE TEMP TABLE purged_reconciled_seqs (seq INTEGER PRIMARY KEY, expected_json TEXT NOT NULL)')
    const insertTemp = database.prepare('insert into temp.purged_reconciled_seqs (seq, expected_json) values (?, ?)')
    for (const row of planned.deleteRows) {
      insertTemp.run(row.seq, JSON.stringify([row.title_params_json, row.detail_ref_json, row.payload_json]))
    }
    const purgedAt = new Date().toISOString()
    const backedUp = database
      .prepare(
        `insert into ${PURGED_RECONCILED_WORK_LOG_TABLE}
         select t.*, ? from ${workLogPolicy.table} t
           join temp.purged_reconciled_seqs p on p.seq = t.seq`
      )
      .run(purgedAt)
    const sampleMismatch = database
      .prepare(
        `select count(*) as total from temp.purged_reconciled_seqs p
           join ${PURGED_RECONCILED_WORK_LOG_TABLE} b on b.seq = p.seq
          where b.title_params_json <> json_extract(p.expected_json, '$[0]')
             or b.detail_ref_json <> json_extract(p.expected_json, '$[1]')
             or b.payload_json <> json_extract(p.expected_json, '$[2]')`
      )
      .get() as Record<string, unknown> | undefined
    if (Number(sampleMismatch?.total ?? 0) > 0) {
      throw new Error(`reconciled-purge-sample-mismatch: ${String(sampleMismatch?.total)}`)
    }
    const removed = database
      .prepare(`delete from ${workLogPolicy.table} where seq in (select seq from temp.purged_reconciled_seqs)`)
      .run()
    const after = countRows(database, workLogPolicy.table)
    if (
      Number(backedUp.changes) !== targetCount
      || Number(removed.changes) !== targetCount
      || after !== before - targetCount
    ) {
      throw new Error(
        `reconciled-purge-reconcile-failed: before=${before} removed=${Number(removed.changes)} backedUp=${Number(backedUp.changes)} after=${after}`
      )
    }
    database.exec('DROP TABLE temp.purged_reconciled_seqs')
    database.exec('COMMIT')
    return Object.freeze({
      ...base,
      removed: Number(removed.changes),
      backedUp: Number(backedUp.changes),
      afterRows: after
    })
  } catch (error) {
    try {
      database.exec('DROP TABLE IF EXISTS temp.purged_reconciled_seqs')
    } catch {
      /* 保留原始失败 */
    }
    try {
      database.exec('ROLLBACK')
    } catch {
      /* 回滚失败保留原错误 */
    }
    throw error
  }
}
