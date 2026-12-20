import type { DatabaseSync } from 'node:sqlite'

/**
 * 一次成功运行**推送到手机的结果**，按 runId 一行（2026-12-09）。
 *
 * 为什么要落库而不是只写日志：读者第二天问「昨晚那条为什么没响」时，日志可能已经轮转掉了；
 * 「推了 / 没推（为什么）/ 失败（为什么）」是同一件事的三种结局，必须能从库里答。
 *
 * 三态与「缺少 vs 读不到」口径一致：
 * - 表里**没有这一行** = 这次运行没有记录（旧版本、或还没走到推送）；**不解释成「没推」**；
 * - 读失败（表不存在/库坏了）由调用方**留错**，不当成「没有」。
 *
 * 只写一次：同一 runId 的第二次写入被忽略（`insert or ignore`）——一次运行只有一个推送结局，
 * 后写覆盖会让「当时的结局」消失，跟摘要覆盖是同一个错误。
 */
export type AnalysisPushOutcomeState = 'pushed' | 'skipped' | 'failed'

export type AnalysisPushOutcomeRow = Readonly<{
  runId: string
  state: AnalysisPushOutcomeState
  /** 跳过或失败的原因码；`pushed` 不需要。 */
  reason?: string
  recordedAt: string
}>

export function recordAnalysisPushOutcome(database: DatabaseSync, value: AnalysisPushOutcomeRow): void {
  database.exec('create table if not exists mi_analysis_push_outcome (run_id text primary key, state text not null, reason text, recorded_at text not null)')
  database.prepare('insert or ignore into mi_analysis_push_outcome(run_id,state,reason,recorded_at) values (?,?,?,?)')
    .run(value.runId, value.state, value.reason ?? null, value.recordedAt)
}

export function readAnalysisPushOutcome(database: DatabaseSync, runId: string): AnalysisPushOutcomeRow | undefined {
  // 表不存在 = 这个库从来没有推送记录（旧版本）：「没有记录」是正常答案，不是读失败。
  // 与 `readNote` 同一个做法；真正的库错误（损坏、权限）会照常抛出，由调用方留错。
  database.exec('create table if not exists mi_analysis_push_outcome (run_id text primary key, state text not null, reason text, recorded_at text not null)')
  const row = database.prepare('select run_id,state,reason,recorded_at from mi_analysis_push_outcome where run_id=?').get(runId) as
    | { run_id: string; state: string; reason: string | null; recorded_at: string }
    | undefined
  if (row === undefined) return undefined
  return {
    runId: String(row.run_id),
    state: row.state as AnalysisPushOutcomeState,
    ...(row.reason === null ? {} : { reason: String(row.reason) }),
    recordedAt: String(row.recorded_at)
  }
}
