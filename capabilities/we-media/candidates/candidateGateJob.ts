import { randomUUID } from 'node:crypto'

import { wakeDshBotByName } from '@platform/ai/agent/capabilities/askBot'
import type { JobContext } from '@platform/jobs'

import { weMediaLeadRole } from '../agents/roles'
import { SNAKE_STREAM_ACTOR, appendWeMediaStreamLine, shortTitleOf } from './streamLines'
import type { CandidateDetail } from '../contracts/candidate'
import { currentCandidateJobPort, requestCandidateGate, type CandidateJobPort } from './candidateJobPorts'

type JobLog = Pick<JobContext, 'log'>

/**
 * `we-media.candidate-gate`（manual，串行）：FIFO 取最老一条 pending_gate，CAS 占用 + 随机
 * gate_session_id，叫醒巳蛇（botName 取角色表 title）；一次只判一条，已有在判会话直接返回。
 * 图片初读前就确定读不到 → 直接 gate_failed，不叫醒；叫醒失败 → gate_failed（可重试）并入队下一条。
 */
export function candidateGateWakeKeyOf(candidateId: string, attempt: number): string {
  return `we-media.candidate-gate:${candidateId}:${String(attempt)}`
}

function isoOf(ms: number | undefined): string | undefined {
  return ms === undefined ? undefined : new Date(ms).toISOString()
}

/** 叫醒消息全文（唯一一处）：给出本次 gateSessionId 与候选 id，要求先 read 再 decide。 */
export function candidateGateWakeTextOf(candidate: CandidateDetail, sessionId: string): string {
  const lines = [
    '有一条候选等你初读（一次只判这一条）：',
    `- candidateId：${candidate.id}`,
    `- 池：${candidate.pool === 'material' ? '候选素材（material）' : '候选观点（view）'}`,
    `- 内容类型：${candidate.contentKind}`,
    `- 提供方：${candidate.providerLabel}`,
    `- 来源：${candidate.sourceLabel ?? candidate.sourceRef ?? candidate.sourceKind}`,
    `- 入池时间：${isoOf(candidate.enteredAt) ?? candidate.enteredAt}`,
    ...(candidate.eventAt === undefined ? [] : [`- 事件时间：${isoOf(candidate.eventAt)}`]),
    ...(candidate.sourcePublishedAt === undefined ? [] : [`- 来源发布时间：${isoOf(candidate.sourcePublishedAt)}`]),
    ...(candidate.userRequest === undefined ? [] : [`- 用户口头要求（原话，照读不改写）：${candidate.userRequest}`]),
    `- 本次初读会话 gateSessionId：${sessionId}`,
    '',
    '请只处理这一条：先调 `read_post_candidate({ gateSessionId, candidateId })` 看全文、来源、图片与链接正文；返回里同时带 `context`（池/在编/已发的同题线索 sections + 顶层 `hotTopics` 当前热点榜/势能，同题与热点判断规则见技能）。初读只看这一份 context，普通情况不再单独调其它上下文工具。',
    '**仅当**返回的 `context.sections` 里有任一区带 `nextCursor` 时，才允许用旧的 `list_post_candidate_context({ gateSessionId, candidateId, section: <该区名>, cursor: <nextCursor> })` 带同一 section+cursor 继续翻那一页；没有 `nextCursor` 不要调旧工具。',
    '看完直接调 `decide_post_candidate({ gateSessionId, candidateId, outcome, canWrite, validityKind, validityHours?, validUntil?, reason, score:{audience,hook,wallet,timing,source,writable}, timingUntil? })` 给出结论、有效期、理由与六维评分；accept 与 reject 都必须给整数六维 score（audience 0-5，其余 0-3），failed 不评分。'
      + '「时效与势能」这一维若有时效窗口（正在热/本周见分晓/硬期限/热点势能），同时给可选 timingUntil（这个档位到什么时候为止还成立，ISO 或毫秒，通常不晚于 validUntil）；慢变量/无期限可省略（缺省用有效期终点兜底）。'
      + '已公布数据实际值类（宏观数据实际读数、财报已公布实际数字等）公布时刻起 3 小时内才可 accept，并给 timelinessKind:\'released-actual\' 与 timelinessAnchorAt（公布/事件时刻，ISO 或毫秒）；超 3h 或算不出公布时刻不写；只复述实际值无未来预期/炒冷饭也不写；预期/前瞻/政策决议不标此类。',
    '读不到/看不了图就用 outcome `failed` 如实记，不猜；不传或传错 gateSessionId 会被拒；已判的不要重复判。'
  ]
  return lines.join('\n')
}

export type CandidateGateJobDeps = Readonly<{
  port?: CandidateJobPort
  wake?: typeof wakeDshBotByName
}>

export async function runCandidateGateJob(context: JobLog, deps: CandidateGateJobDeps = {}): Promise<void> {
  const port = deps.port ?? currentCandidateJobPort()
  if (port === undefined) {
    await context.log({ level: 'warn', message: 'candidate gate: port not wired' })
    return
  }
  if (port.hasInFlightGate()) return
  const wake = deps.wake ?? wakeDshBotByName
  for (;;) {
    const sessionId = randomUUID()
    const claimed = port.claimNextGate(sessionId)
    if (claimed === null) return
    const { candidate, attempts } = claimed
    if (candidate.imageState === 'failed') {
      port.failGate({ candidateId: candidate.id, reason: 'image-unreadable', sessionId })
      appendWeMediaStreamLine({
        actorKey: SNAKE_STREAM_ACTOR, actionKey: 'gate', resultKey: 'gateFailed',
        resultParams: { title: shortTitleOf(candidate.title ?? candidate.text) }, failure: true
      })
      await context.log({
        level: 'info',
        message: 'candidate gate: image unreadable, marked gate_failed',
        metadata: { candidateId: candidate.id, imageError: candidate.imageError ?? 'unknown' }
      })
      continue
    }
    let outcome: Awaited<ReturnType<typeof wakeDshBotByName>>
    try {
      outcome = await wake({
        botName: weMediaLeadRole.title,
        text: candidateGateWakeTextOf(candidate, sessionId),
        idempotencyKey: candidateGateWakeKeyOf(candidate.id, attempts)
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
    if (outcome.ok) {
      await context.log({
        level: 'info',
        message: 'candidate gate: woke snake for pending candidate',
        metadata: { candidateId: candidate.id, attempts }
      })
      return
    }
    port.failGate({ candidateId: candidate.id, reason: 'wake-failed', sessionId })
    appendWeMediaStreamLine({
      actorKey: SNAKE_STREAM_ACTOR, actionKey: 'gate', resultKey: 'gateFailed',
      resultParams: { title: shortTitleOf(candidate.title ?? candidate.text) }, failure: true
    })
    await context.log({
      level: 'warn',
      message: 'candidate gate: wake failed, marked gate_failed',
      metadata: { candidateId: candidate.id, code: outcome.code, attempts }
    })
    requestCandidateGate()
    return
  }
}

export async function handleCandidateGateJob(_payload: unknown, context: JobContext): Promise<void> {
  await runCandidateGateJob(context)
}
