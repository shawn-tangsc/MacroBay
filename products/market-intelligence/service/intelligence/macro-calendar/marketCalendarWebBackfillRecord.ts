import type { EvidencePartPorts } from './calendarEvidencePartSession'
import { appendEvidencePartEnd } from './calendarEvidencePartSession'
import type { EvidenceTaskRecorder } from '../store/calendarEvidenceTaskRecord'
import type { WorkLogWritePoints } from '../store/workLogWritePoints'
import { oxDivisionTaskKeyOf } from './marketCalendarWebMetadataTick'
import type { WebBackfillTickOutcome } from './marketCalendarWebBackfillDispatch'

/**
 * 一次派单之后的**三件记账**（Chief 2026-12-12 从 dispatch 抽出来：那个文件已到 500 行门禁）：
 *
 * 1. **W7 每次尝试一行**（用户 2026-12-10）：一次尝试一行，重试是新的 `attemptedAt`；
 * 2. **任务链终态**：补到值 = `succeeded`；写回被拒 / 次数用尽 / 过期 = `failed`；
 *    没找到、超时、没手段这一拍不算完，**不写终态**（判死了就再也看不出它还在跑）；本线不产生 `refused`；
 * 3. **收档**（规范 §3.6）：有终态就往来这一次的上下文追加一条系统消息；还在重试的那几档不写。
 *
 * 三件都是旁路：写不进去只记日志，已经落库的值不回滚。
 */
export type WebBackfillWorkLog = Pick<WorkLogWritePoints, 'webBackfillRecorded'>
  & Readonly<{ evidenceTask?: EvidenceTaskRecorder; evidencePart?: EvidencePartPorts }>

export async function recordDispatchedAttempt(input: Readonly<{
  workLog: WebBackfillWorkLog
  dispatched: NonNullable<WebBackfillTickOutcome['dispatched']>
  nowMs: number
}>): Promise<void> {
  const { workLog, dispatched, nowMs } = input
  const occurredAt = new Date(nowMs).toISOString()
  const requestKey = oxDivisionTaskKeyOf({ field: dispatched.measure, eventKey: dispatched.valueKey })
  const workLogKey = `web-backfill:${dispatched.measure === 'consensus' ? 'consensus' : 'official-source'}:${dispatched.valueKey}`
  workLog.webBackfillRecorded({
    action: dispatched.measure === 'consensus' ? 'consensus' : 'official-source',
    objectKey: dispatched.valueKey, occurredAt,
    state: dispatched.result === 'found' ? 'done' : 'failed',
    ...(dispatched.result === 'found' ? {} : { reasonCode: dispatched.result }),
    ...(dispatched.push === undefined ? {} : { push: dispatched.push }),
    ...(dispatched.domain === undefined ? {} : { domain: dispatched.domain }),
    ...{ measure: dispatched.measure },
    ...(dispatched.value === undefined ? {} : { value: dispatched.value })
  })

  const finalStatus = dispatched.result === 'found' ? 'succeeded' as const
    : dispatched.result === 'rejected' || dispatched.expired === true ? 'failed' as const : undefined
  if (finalStatus !== undefined) {
    workLog.evidenceTask?.({
      requestKey, status: finalStatus, step: 'final', occurredAt, objectKey: dispatched.valueKey,
      ...(dispatched.expired === true ? { reasonCode: 'expired' } : {}),
      // 终态行带 sessionId：殿里按它点回这一次的上下文。
      ...(dispatched.sessionId === undefined ? {} : { sessionId: dispatched.sessionId })
    })
  }

  if (dispatched.sessionId !== undefined && workLog.evidencePart !== undefined
    && (dispatched.result === 'found' || dispatched.result === 'rejected')) {
    await appendEvidencePartEnd(workLog.evidencePart, {
      sessionId: dispatched.sessionId, requestKey,
      succeeded: dispatched.result === 'found', workLogKey
    })
  }
}
