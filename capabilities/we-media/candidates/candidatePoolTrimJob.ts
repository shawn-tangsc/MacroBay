import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { JobContext } from '@platform/jobs'

import type { PostCandidateSourceHotTopicBoard } from '../contracts/candidateSourcePort'
import { readHotBoardForCandidates } from './candidateHotBoard'
import {
  currentCandidateJobPort,
  syncCandidatePoolTrimSchedule,
  type CandidateJobPort
} from './candidateJobPorts'

type JobLog = Pick<JobContext, 'log'>

export function poolTrimBackupFileNameOf(nowMs: number): string {
  return `candidate-pool-trim-backup-${new Date(nowMs).toISOString().replace(/[:.]/gu, '-')}.json`
}

export type CandidatePoolTrimJobDeps = Readonly<{
  port?: CandidateJobPort
  now?: () => number
  readHotBoard?: () => Promise<PostCandidateSourceHotTopicBoard>
  writeBackup?: (path: string, content: string) => void
}>

/**
 * `we-media.candidate-pool-trim`（§9.20 一次性整理，临时自收口）：
 * - 任一池可见 ≤30 → removeSchedule；
 * - 仍有待重评/待补评的 pooled 候选 → 本轮 no-op、保留调度（等补评分完成再按当前分裁）；
 * - 先写 pre-image 备份文件，写失败本轮不裁；随后按当前分每池保留前 30（picked 必留），
 *   其余 pooled → discarded + decision(pool-cap-trim)；收口后移除调度。
 */
export async function runCandidatePoolTrimJob(context: JobLog, deps: CandidatePoolTrimJobDeps = {}): Promise<void> {
  const port = deps.port ?? currentCandidateJobPort()
  if (port === undefined) {
    await context.log({ level: 'warn', message: 'candidate pool trim: port not wired' })
    return
  }
  if (
    port.hasPoolOverCap === undefined || port.poolTrimPlan === undefined
    || port.applyPoolTrim === undefined || port.poolTrimBackupDir === undefined
  ) {
    await context.log({ level: 'warn', message: 'candidate pool trim: port not wired' })
    return
  }
  if (!port.hasPoolOverCap()) {
    syncCandidatePoolTrimSchedule(false)
    await context.log({ level: 'info', message: 'candidate pool trim: nothing over cap' })
    return
  }
  if (port.hasUnscoredCandidates()) {
    syncCandidatePoolTrimSchedule(true)
    await context.log({ level: 'info', message: 'candidate pool trim: waiting for pending scores' })
    return
  }
  const readHotBoard = deps.readHotBoard ?? readHotBoardForCandidates
  let hotBoard: PostCandidateSourceHotTopicBoard
  try {
    hotBoard = await readHotBoard()
  } catch {
    hotBoard = Object.freeze({ state: 'unavailable' as const, reason: 'hot-topic-read-failed' })
  }
  const plan = port.poolTrimPlan({ hotBoard })
  const discardCount = plan.material.discard.length + plan.view.discard.length
  if (discardCount === 0) {
    syncCandidatePoolTrimSchedule(true)
    await context.log({ level: 'warn', message: 'candidate pool trim: over cap but nothing discardable' })
    return
  }
  const nowMs = (deps.now ?? Date.now)()
  const backupPath = join(port.poolTrimBackupDir(), poolTrimBackupFileNameOf(nowMs))
  const backupContent = JSON.stringify({
    at: new Date(nowMs).toISOString(),
    hotBoardState: hotBoard.state,
    plan
  }, null, 2)
  try {
    if (deps.writeBackup !== undefined) {
      deps.writeBackup(backupPath, backupContent)
    } else {
      mkdirSync(port.poolTrimBackupDir(), { recursive: true })
      writeFileSync(backupPath, backupContent, 'utf8')
    }
  } catch (error) {
    syncCandidatePoolTrimSchedule(true)
    await context.log({
      level: 'warn',
      message: 'candidate pool trim: backup failed, no trim this round',
      metadata: { backupPath, message: error instanceof Error ? error.message : String(error) }
    })
    return
  }
  const discarded = port.applyPoolTrim(plan)
  const stillOver = port.hasPoolOverCap()
  syncCandidatePoolTrimSchedule(stillOver)
  await context.log({
    level: 'info',
    message: 'candidate pool trim: trimmed',
    metadata: {
      backupPath,
      material: { visible: plan.material.visible, kept: plan.material.keep.length, discarded: plan.material.discard.length },
      view: { visible: plan.view.visible, kept: plan.view.keep.length, discarded: plan.view.discard.length },
      discarded,
      stillOver
    }
  })
}

export async function handleCandidatePoolTrimJob(_payload: unknown, context: JobContext): Promise<void> {
  await runCandidatePoolTrimJob(context)
}
