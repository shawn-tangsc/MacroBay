import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'
import { PURGED_RECONCILED_WORK_LOG_TABLE, purgeMistakenReconciledWorkLogs } from '@platform/agent-hall/store/workLogReconciledPurge'
import { createWorkLogSchema } from '@platform/agent-hall/store/workLogSchema'

let idCounter = 0

function insertRow(
  database: DatabaseSync,
  input: Readonly<{
    workKey: string
    revision: number
    status: string
    payload?: Readonly<Record<string, unknown>>
    titleParams?: Readonly<Record<string, unknown>>
    detailRef?: Readonly<Record<string, unknown>>
  }>
): number {
  idCounter += 1
  const result = database
    .prepare(
      `insert into ${workLogPolicy.table}
        (id, work_key, revision, schema_version, payload_schema_version, occurred_at, recorded_at,
         event_kind, status, actor_key, module_id, trigger_rule_id, title_key,
         title_params_json, detail_ref_json, payload_json)
       values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      `purge-test:${idCounter}`,
      input.workKey,
      input.revision,
      1,
      1,
      '2026-12-18T00:55:11.000Z',
      '2026-12-18T00:55:11.000Z',
      'work',
      input.status,
      'zodiac-snake',
      null,
      null,
      'pages.intelligence.portal.dashboard.workLog.title.snake',
      JSON.stringify(input.titleParams ?? {}),
      JSON.stringify(input.detailRef ?? {}),
      JSON.stringify(input.payload ?? {})
    )
  return Number(result.lastInsertRowid)
}

function totalRows(database: DatabaseSync): number {
  return Number((database.prepare(`select count(*) as total from ${workLogPolicy.table}`).get() as { total: number }).total)
}

describe('purgeMistakenReconciledWorkLogs', () => {
  function seed() {
    const database = new DatabaseSync(':memory:')
    createWorkLogSchema(database)
    // A：已有真实 succeeded，后面又补了 reconcile 行 → 删 reconcile。
    insertRow(database, { workKey: 'postgen:done', revision: 1, status: 'running' })
    insertRow(database, { workKey: 'postgen:done', revision: 2, status: 'succeeded' })
    insertRow(database, {
      workKey: 'postgen:done', revision: 3, status: 'succeeded',
      payload: { reconciled: true, outcome: 'succeeded' }
    })
    // B：只有 running，无真实终态；两条 reconcile 行只留最新一条。
    insertRow(database, { workKey: 'postgen:only-running', revision: 1, status: 'running' })
    insertRow(database, {
      workKey: 'postgen:only-running', revision: 2, status: 'stopped',
      payload: { reason: 'startup-reconciled-unknown' }
    })
    insertRow(database, {
      workKey: 'postgen:only-running', revision: 3, status: 'stopped',
      payload: { reason: 'startup-reconciled-unknown' }
    })
    // C：只有 running，没有任何 reconcile → 一行不动。
    insertRow(database, { workKey: 'postgen:untouched', revision: 1, status: 'running' })
    // D：startup-reconciled-unknown 的合理补记（无更早终态）→ 保留。
    insertRow(database, { workKey: 'postgen:kept-unknown', revision: 1, status: 'running' })
    insertRow(database, {
      workKey: 'postgen:kept-unknown', revision: 2, status: 'stopped',
      payload: { reason: 'startup-reconciled-unknown' }
    })
    // E：已有真实 failed，reconcile 行带对象/详情（更早版本）→ 删 reconcile 保留真实行。
    insertRow(database, {
      workKey: 'postgen:failed', revision: 1, status: 'running',
      titleParams: { object: '帖子' }, detailRef: { roomId: 'room-1' }
    })
    insertRow(database, { workKey: 'postgen:failed', revision: 2, status: 'failed' })
    insertRow(database, {
      workKey: 'postgen:failed', revision: 3, status: 'failed',
      payload: { reconciled: true, outcome: 'failed' }
    })
    return database
  }

  it('dry-run 只报计划不改库；apply 先备份再删；只保留 running-only 链的一条 reconcile', () => {
    const database = seed()
    expect(totalRows(database)).toBe(12)

    const dryRun = purgeMistakenReconciledWorkLogs(database, { dryRun: true })
    expect(dryRun).toMatchObject({
      dryRun: true, totalRows: 12, reconcileRows: 5, deleteRows: 3, keepRows: 2,
      chainsWithReconcile: 4, chainsPurged: 3, removed: 0, backedUp: 0, afterRows: 12
    })
    expect(totalRows(database)).toBe(12)

    const applied = purgeMistakenReconciledWorkLogs(database)
    expect(applied).toMatchObject({ removed: 3, backedUp: 3, afterRows: 9 })
    expect(totalRows(database)).toBe(9)
    const backupRows = database
      .prepare(`select seq, work_key, payload_json from ${PURGED_RECONCILED_WORK_LOG_TABLE} order by seq asc`)
      .all() as Array<{ seq: number; work_key: string; payload_json: string }>
    expect(backupRows).toHaveLength(3)
    expect(backupRows.map((row) => row.work_key).sort()).toEqual([
      'postgen:done', 'postgen:failed', 'postgen:only-running'
    ])
    const remaining = database
      .prepare(`select work_key, revision, status from ${workLogPolicy.table} order by work_key, revision`)
      .all() as Array<{ work_key: string; revision: number; status: string }>
    expect(remaining.filter((row) => row.work_key === 'postgen:done').map((row) => row.revision)).toEqual([1, 2])
    expect(remaining.filter((row) => row.work_key === 'postgen:only-running').map((row) => row.revision)).toEqual([1, 3])
    expect(remaining.filter((row) => row.work_key === 'postgen:kept-unknown').map((row) => row.revision)).toEqual([1, 2])
    expect(remaining.filter((row) => row.work_key === 'postgen:failed').map((row) => row.revision)).toEqual([1, 2])
    expect(remaining.filter((row) => row.work_key === 'postgen:untouched').map((row) => row.revision)).toEqual([1])
  })

  it('重复跑幂等：第二次删 0、备份不加行', () => {
    const database = seed()
    purgeMistakenReconciledWorkLogs(database)
    const backupBefore = Number(
      (database.prepare(`select count(*) as total from ${PURGED_RECONCILED_WORK_LOG_TABLE}`).get() as { total: number }).total
    )
    const second = purgeMistakenReconciledWorkLogs(database)
    expect(second).toMatchObject({ deleteRows: 0, keepRows: 2, removed: 0, backedUp: 0, afterRows: 9 })
    const backupAfter = Number(
      (database.prepare(`select count(*) as total from ${PURGED_RECONCILED_WORK_LOG_TABLE}`).get() as { total: number }).total
    )
    expect(backupAfter).toBe(backupBefore)
  })
})
