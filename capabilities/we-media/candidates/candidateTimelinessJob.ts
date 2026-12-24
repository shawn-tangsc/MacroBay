import { randomUUID } from 'node:crypto'

import { wakeDshBotByName } from '@platform/ai/agent/capabilities/askBot'
import type { JobContext } from '@platform/jobs'

import { weMediaLeadRole } from '../agents/roles'
import {
  CANDIDATE_TIMELINESS_BATCH_MAX_CHARS,
  CANDIDATE_TIMELINESS_BATCH_MAX_ITEMS,
  CANDIDATE_TIMELINESS_BATCH_TTL_MS,
  RELEASED_ACTUAL_WINDOW_MS,
  type PendingTimelinessCandidate
} from '../store/candidateTimeliness'
import {
  currentCandidateJobPort,
  syncCandidateTimelinessSchedule,
  type CandidateJobPort
} from './candidateJobPorts'

type JobLog = Pick<JobContext, 'log'>

export function candidateTimelinessWakeKeyOf(batchId: string): string {
  return `we-media.candidate-timeliness-review:${batchId}`
}

/** 一次性时效复评唤醒文案（唯一一处）：批次 id、每条候选事实与判定口径。 */
export function candidateTimelinessWakeTextOf(
  batchId: string,
  candidates: readonly PendingTimelinessCandidate[],
  nowMs: number
): string {
  const iso = (value: number | undefined): string => value === undefined ? '未记录' : new Date(value).toISOString()
  const lines = [
    '有一批已入池候选需要按最新时效口径做一次性复评（只判这一批；不写正文、不重发频道）：',
    `- scoreBatchId：${batchId}`,
    `- 本批条数：${candidates.length}`,
    `- 当前时刻：${new Date(nowMs).toISOString()}`,
    `- 规则：已公布数据实际值（宏观数据实际读数、财报已公布实际结果等）自公布/事件时刻起 ${String(RELEASED_ACTUAL_WINDOW_MS / 3_600_000)} 小时时效；超窗或只有回顾实际值、无未来预期/旧闻重发/已热透/无新变化/炒冷饭 → expire；窗口内且能给出明确未来预期 → keep（可把有效期/时效窗口收紧到不晚于公布+3h）；非实际值类 → keep 不动。类型/公布时刻/未来预期由你判断，代码不按关键词判。`,
    ''
  ]
  candidates.forEach((candidate, index) => {
    lines.push(
      `【${index + 1}】candidateId：${candidate.id}｜池：${candidate.pool === 'material' ? '候选素材（material）' : '候选观点（view）'}`
    )
    if (candidate.title !== undefined) lines.push(`标题：${candidate.title}`)
    if (candidate.url !== undefined) lines.push(`链接：${candidate.url}`)
    if (candidate.sourceLabel !== undefined) lines.push(`来源：${candidate.sourceLabel}`)
    if (candidate.sourceRef !== undefined) lines.push(`来源引用：${candidate.sourceRef}`)
    lines.push(`事件时间：${iso(candidate.eventAt)}`)
    lines.push(`来源发布时间：${iso(candidate.sourcePublishedAt)}`)
    lines.push(`入池时间：${iso(candidate.enteredAt)}`)
    lines.push(`当前有效期终点：${iso(candidate.validUntil)}`)
    lines.push(`当前时效窗口终点：${iso(candidate.timingUntil)}`)
    lines.push(`当前分：${candidate.currentScore === undefined ? '未评分' : String(candidate.currentScore)}（初评总分：${candidate.scoreTotal === undefined ? '未评分' : String(candidate.scoreTotal)}）`)
    lines.push(`正文原文：\n${candidate.text}`)
    lines.push('')
  })
  lines.push(
    '请调 `review_post_candidate_timeliness({ scoreBatchId, verdicts: [{ candidateId, action: \'expire\' | \'keep\', validUntil?, timingUntil?, reason }] })` 一次交齐：'
      + 'verdicts 必须正好覆盖本批每条候选（无缺/无重/无外），每条都要给 action 与理由；'
      + 'keep 可选收紧 validUntil/timingUntil（只许比当前更早，不许延后）；'
      + '批次过期/已用、候选内容或状态已变、已复评都会整批被拒，不写部分结论。'
  )
  return lines.join('\n')
}

export type CandidateTimelinessJobDeps = Readonly<{
  port?: CandidateJobPort
  wake?: typeof wakeDshBotByName
  now?: () => number
}>

/**
 * `we-media.candidate-timeliness-review`（一次性自收口，§9.17.5）：
 * 有未用未过期批次则 no-op；否则取最多 5 条/正文≤6000 字未复评候选建批并唤醒巳蛇；
 * wake 失败作废批次并保留调度；清零后 removeSchedule；不周期复评。
 */
export async function runCandidateTimelinessJob(context: JobLog, deps: CandidateTimelinessJobDeps = {}): Promise<void> {
  const port = deps.port ?? currentCandidateJobPort()
  if (port === undefined) {
    await context.log({ level: 'warn', message: 'candidate timeliness: port not wired' })
    return
  }
  if (port.activeTimelinessBatch() !== undefined) return
  const candidates = port.pendingTimelinessCandidates(CANDIDATE_TIMELINESS_BATCH_MAX_ITEMS, CANDIDATE_TIMELINESS_BATCH_MAX_CHARS)
  if (candidates.length === 0) {
    syncCandidateTimelinessSchedule(false)
    await context.log({ level: 'info', message: 'candidate timeliness: nothing pending', metadata: { remaining: 0 } })
    return
  }
  const nowMs = (deps.now ?? Date.now)()
  const batchId = `timeliness-${randomUUID()}`
  port.createTimelinessBatch({
    batchId,
    items: candidates.map((candidate) => ({ candidateId: candidate.id, contentHash: candidate.contentHash })),
    createdAt: nowMs,
    expiresAt: nowMs + CANDIDATE_TIMELINESS_BATCH_TTL_MS
  })
  const wake = deps.wake ?? wakeDshBotByName
  let outcome: Awaited<ReturnType<typeof wakeDshBotByName>>
  try {
    outcome = await wake({
      botName: weMediaLeadRole.title,
      text: candidateTimelinessWakeTextOf(batchId, candidates, nowMs),
      idempotencyKey: candidateTimelinessWakeKeyOf(batchId)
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
    port.discardTimelinessBatch(batchId)
    syncCandidateTimelinessSchedule(true)
    await context.log({
      level: 'warn',
      message: 'candidate timeliness: wake failed, batch discarded',
      metadata: { batchId, count: candidates.length, code: outcome.code }
    })
    return
  }
  const remaining = port.pendingTimelinessCandidates(1_000, Number.MAX_SAFE_INTEGER).length
  syncCandidateTimelinessSchedule(remaining > 0)
  await context.log({
    level: 'info',
    message: 'candidate timeliness: batch created',
    metadata: { batchId, count: candidates.length, remaining }
  })
}

export async function handleCandidateTimelinessJob(_payload: unknown, context: JobContext): Promise<void> {
  await runCandidateTimelinessJob(context)
}
