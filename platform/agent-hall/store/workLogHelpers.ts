/**
 * 留痕的两个纯机制助手（设计 §9.6.1）：事务包装与「这条链有没有行」。
 *
 * 它们原来在产品写点/事后补模块里，各自手写 `begin immediate` 与 `select 1 … where work_key`。
 * 现在只有这一份实现：调用方给库，机制归通用层。
 */
import type { DatabaseSync } from 'node:sqlite'

import { workLogPolicy } from '../contracts/workLog'

/**
 * 业务行与记录行同生共死。**已在事务里就直接跑**（不嵌套 begin）；
 * 跨库那几种本来就不可能同事务，走 `recordLateWork`，不许混。
 */
export function withWorkRecordTransaction<T>(database: DatabaseSync, run: () => T): T {
  if (database.isTransaction) return run()
  database.exec('begin immediate')
  try {
    const result = run()
    database.exec('commit')
    return result
  } catch (error) {
    try {
      database.exec('rollback')
    } catch {
      /* 保留原始失败 */
    }
    throw error
  }
}

/** 这条工作链是否已经有任何一行（事后补记的「写过就跳过」判据之一）。 */
export function hasWorkRecordRow(database: DatabaseSync, workKey: string): boolean {
  return (
    database.prepare(`select 1 as present from ${workLogPolicy.table} where work_key = ? limit 1`).get(workKey) !==
    undefined
  )
}

/** 这条链是否已经有终态行（finish / fail / stop）：有就不该再补一条终态。 */
export function hasTerminalWorkRecordRow(database: DatabaseSync, workKey: string): boolean {
  return (
    database
      .prepare(`select 1 as present from ${workLogPolicy.table} where work_key = ? and status in ('succeeded','failed','stopped','refused','skipped') limit 1`)
      .get(workKey) !== undefined
  )
}
