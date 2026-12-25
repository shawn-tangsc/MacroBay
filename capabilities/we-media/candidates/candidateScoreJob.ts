import { randomUUID } from 'node:crypto'

import { wakeDshBotByName } from '@platform/ai/agent/capabilities/askBot'
import type { JobContext } from '@platform/jobs'

import { weMediaLeadRole } from '../agents/roles'
import {
  CANDIDATE_SCORE_BATCH_MAX_CHARS,
  CANDIDATE_SCORE_BATCH_MAX_ITEMS,
  CANDIDATE_SCORE_BATCH_TTL_MS,
  type PendingScoreCandidate
} from '../store/candidateBackfill'
import {
  currentCandidateJobPort,
  syncCandidateScoreSchedule,
  type CandidateJobPort
} from './candidateJobPorts'

type JobLog = Pick<JobContext, 'log'>

export function candidateScoreWakeKeyOf(batchId: string): string {
  return `we-media.candidate-score:${batchId}`
}

/** 补评分唤醒文案（唯一一处）：批次 id、每条候选原文与六维交分指令。 */
export function candidateScoreWakeTextOf(batchId: string, candidates: readonly PendingScoreCandidate[]): string {
  const lines = [
    '有一批已入库候选还没评分，请你按同一张六维评分表补齐分数：',
    `- scoreBatchId：${batchId}`,
    `- 本批条数：${candidates.length}`,
    ''
  ]
  candidates.forEach((candidate, index) => {
    lines.push(
      `【${index + 1}】candidateId：${candidate.id}｜池：${candidate.pool === 'material' ? '候选素材（material）' : '候选观点（view）'}`
    )
    if (candidate.title !== undefined) lines.push(`标题：${candidate.title}`)
    if (candidate.url !== undefined) lines.push(`链接：${candidate.url}`)
    if (candidate.sourceLabel !== undefined) lines.push(`来源：${candidate.sourceLabel}`)
    if (candidate.validUntil !== undefined) lines.push(`有效期终点：${new Date(candidate.validUntil).toISOString()}`)
    lines.push(`正文原文：\n${candidate.text}`)
    lines.push('')
  })
  lines.push(
    '请按 publish-candidate-gate 技能的六维评分表给每条打分（audience 0-5，hook/wallet/timing/source/writable 各 0-3，整数），'
      + '有时效窗口的可选给 `timingUntil`（ISO 或毫秒，通常不晚于有效期终点；慢变量/无期限可省略，缺省用有效期终点兜底），'
      + '然后调 `score_post_candidates({ scoreBatchId, scores: [{ candidateId, score, timingUntil? }] })` 一次交齐：'
      + '必须正好覆盖本批每条候选（无缺/无重/无外）；缺项、越界、批次过期/已用、候选内容或状态已变都会整批被拒。'
  )
  return lines.join('\n')
}

export type CandidateScoreJobDeps = Readonly<{
  port?: CandidateJobPort
  wake?: typeof wakeDshBotByName
  now?: () => number
}>

/**
 * `we-media.candidate-score`（临时自收口）：有未用未过期批次则 no-op；否则取最多 5 条或正文≤6000 字
 * 待补评候选建批，wake 巳蛇（fresh-part）交分；wake 失败作废批次并记 warn；清零后移除调度。
 */
export async function runCandidateScoreJob(context: JobLog, deps: CandidateScoreJobDeps = {}): Promise<void> {
  const port = deps.port ?? currentCandidateJobPort()
  if (port === undefined) {
    await context.log({ level: 'warn', message: 'candidate score: port not wired' })
    return
  }
  const expired = port.expireScoreBatches?.() ?? 0
  if (expired > 0) {
    await context.log({ level: 'info', message: 'candidate score: expired batches cleared', metadata: { expired } })
  }
  if (port.activeScoreBatch() !== undefined) return
  const candidates = port.pendingScoreCandidates(CANDIDATE_SCORE_BATCH_MAX_ITEMS, CANDIDATE_SCORE_BATCH_MAX_CHARS)
  if (candidates.length === 0) {
    syncCandidateScoreSchedule(false)
    await context.log({ level: 'info', message: 'candidate score: nothing pending', metadata: { remaining: 0 } })
    return
  }
  const nowMs = (deps.now ?? Date.now)()
  const batchId = `score-${randomUUID()}`
  port.createScoreBatch({
    batchId,
    items: candidates.map((candidate) => ({ candidateId: candidate.id, contentHash: candidate.contentHash })),
    createdAt: nowMs,
    expiresAt: nowMs + CANDIDATE_SCORE_BATCH_TTL_MS
  })
  const wake = deps.wake ?? wakeDshBotByName
  let outcome: Awaited<ReturnType<typeof wakeDshBotByName>>
  try {
    outcome = await wake({
      botName: weMediaLeadRole.title,
      text: candidateScoreWakeTextOf(batchId, candidates),
      idempotencyKey: candidateScoreWakeKeyOf(batchId)
    }, {
      log: (event, fields) => {
        void context.log({
          level: fields.state === 'not-started' ? 'warn' : 'info',
          message: event,
          metadata: fields
        })
      }
    })
  } catch (error) {
    outcome = { ok: false, code: `wake-threw:${error instanceof Error ? error.message : String(error)}`, attempts: 0 }
  }
  if (!outcome.ok) {
    port.discardScoreBatch(batchId)
    syncCandidateScoreSchedule(true)
    await context.log({
      level: 'warn',
      message: 'candidate score: wake failed, batch discarded',
      metadata: { batchId, count: candidates.length, code: outcome.code }
    })
    return
  }
  const remaining = port.pendingScoreCandidates(1_000, Number.MAX_SAFE_INTEGER).length
  syncCandidateScoreSchedule(remaining > 0)
  await context.log({
    level: 'info',
    message: 'candidate score: batch created',
    metadata: { batchId, count: candidates.length, remaining }
  })
}

export async function handleCandidateScoreJob(_payload: unknown, context: JobContext): Promise<void> {
  await runCandidateScoreJob(context)
}
