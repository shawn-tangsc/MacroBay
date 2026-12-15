import type { NotificationRequest, NotificationRecord } from '../contracts/notificationContracts'
import type { NotificationStoreState } from '../store/notificationStore'
import { decideDailyCap } from './notificationAggregate'

/**
 * 一次提交该不该写——**手机这一档没有任何按条数的额度**（用户 2026-12-13 两次明确）。
 *
 * 剩下的只有**中心桶的防跑飞熔断**：某个 owner 一个 UTC 日写太多了就只记计数、不落原文，
 * 免得一次跑飞的作业把读者的列表灌满。它是「异常风暴」的硬限，不是内容额度，也不看事件的条数。
 *
 * 手机那一档：批准表说能推就推，重复由声明自己的去重键挡（同一故事只占一个键），没有日上限。
 * 曾经的「手机按去重故事数十条封顶」整条退役——那枚声明字段已从契约里删掉（2026-12-13）。
 */
export type SubmitQuotaDecision =
  | { kind: 'fold'; counters: NotificationStoreState['dailyCounters']; used: number }
  | { kind: 'write'; counters: NotificationStoreState['dailyCounters'] }

export function decideSubmitQuota(input: {
  state: NotificationStoreState
  request: NotificationRequest
  record: NotificationRecord
  ownerId: string
  now: string
}): SubmitQuotaDecision {
  const reachesChannel = (input.record.appliedLevels ?? []).includes('channel')
  if (!reachesChannel) {
    const cap = decideDailyCap({
      records: input.state.records,
      request: input.request,
      ownerId: input.ownerId,
      counters: input.state.dailyCounters,
      now: input.now
    })
    return cap.fold
      ? { kind: 'fold', counters: cap.counters, used: cap.used }
      : { kind: 'write', counters: cap.counters }
  }

  // 手机这一条：中心桶**不参与**，也没有自己的日上限——照写、照推，重复交给去重键。
  return { kind: 'write', counters: input.state.dailyCounters }
}
