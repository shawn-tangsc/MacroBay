import type { JobContext } from '@platform/jobs'

import { CANDIDATE_GATE_TIMEOUT_MS } from '../contracts/candidateJobIds'
import { currentCandidateJobPort, type CandidateJobPort } from './candidateJobPorts'
import { SNAKE_STREAM_ACTOR, appendWeMediaStreamLine } from './streamLines'

type JobLog = Pick<JobContext, 'log'>

/**
 * `we-media.candidate-expiry`（interval 60s）：
 * ① 到期移出：pooled 且 valid_until <= now → expired + expired_at + decision(expire, system)；
 * ② 初读占用超时清扫：pending_gate 占用超过 10 分钟 → 未到尝试上限先释放占用重排 pending_gate，
 *    达到上限才 gate_failed(timeout)；有 pending_gate 时重新入队初读作业（超时只是处理失败，不是不写/不收）。
 * 全程不叫醒巳蛇；不碰 picked/used；不删候选与留痕。
 */
export async function runCandidateExpiryJob(context: JobLog, deps: Readonly<{ port?: CandidateJobPort }> = {}): Promise<void> {
  const port = deps.port ?? currentCandidateJobPort()
  if (port === undefined) {
    await context.log({ level: 'warn', message: 'candidate expiry: port not wired' })
    return
  }
  const expired = port.expireCandidates()
  const swept = port.sweepGateTimeouts(CANDIDATE_GATE_TIMEOUT_MS)
  const timedOut = swept.requeued + swept.failed
  // 积压自愈：没有在判会话且还有未占用的 pending_gate（例如重启前入队丢了）→ 再入队初读作业。
  const shouldEnqueueGate = swept.requeued > 0 || (port.hasPendingGate() && !port.hasInFlightGate())
  if (shouldEnqueueGate) {
    try {
      await port.enqueueGate()
    } catch (error) {
      port.log?.('warn', 'candidate-gate-enqueue-failed', {
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
  // §9.37.3 积压自愈（复用现有 60s 作业，不新增定时器）：真正有 pending 且无活跃批才入队一次。
  if (port.activeScoreBatch() === undefined && port.hasUnscoredCandidates() && port.enqueueScore !== undefined) {
    try {
      await port.enqueueScore()
    } catch (error) {
      port.log?.('warn', 'candidate-score-enqueue-failed', {
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
  if (port.activeTimelinessBatch() === undefined && port.hasPendingTimelinessCandidates() && port.enqueueTimeliness !== undefined) {
    try {
      await port.enqueueTimeliness()
    } catch (error) {
      port.log?.('warn', 'candidate-timeliness-enqueue-failed', {
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
  if (expired > 0 || timedOut > 0) {
    if (expired > 0) {
      appendWeMediaStreamLine({
        actorKey: SNAKE_STREAM_ACTOR, actionKey: 'expiry', resultKey: 'expiry',
        resultParams: { n: expired }, routine: true
      })
    }
    await context.log({
      level: 'info',
      message: 'candidate expiry: swept',
      metadata: { expired, timedOut }
    })
  }
}

export async function handleCandidateExpiryJob(_payload: unknown, context: JobContext): Promise<void> {
  await runCandidateExpiryJob(context)
}
