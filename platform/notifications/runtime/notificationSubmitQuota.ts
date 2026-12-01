import type { NotificationRequest, NotificationRecord } from '../contracts/notificationContracts'
import type { NotificationStoreState } from '../store/notificationStore'
import { decideDailyCap } from './notificationAggregate'
import { decideChannelQuota } from './notificationBreaker'

/**
 * 一次提交该不该写、该不该推手机——**两套计数，不共享**（2026-12-01 断供）。
 *
 * 现场：`market-intelligence` 一天 118 条中心记录，桶是 `owner|UTC 日` 一个 50，
 * 于是第 51 条起全部折叠；而手机那条 `sentiment.alert` 当天只成功 2 条，被中心噪声挤掉。
 *
 * 判据不是「谁先到」，是**这两个数在回答不同的问题**：
 * - 中心桶回答「读者的列表一天能塞多少条」→ 超了折叠，压噪声；
 * - 手机额度回答「今天已经打扰过读者几次」→ 按去重故事数算，超了不推。
 *
 * 所以会真发手机的记录**不进中心桶**：中心再吵，也挤不掉手机。反过来手机被额度挡住时，
 * 记录照常进中心——读者看得见，只是没被手机打扰。
 */
export type SubmitQuotaDecision =
  | { kind: 'fold'; records: NotificationRecord[]; aggregate: NotificationRecord; counters: NotificationStoreState['dailyCounters'] }
  | {
    kind: 'write'
    counters: NotificationStoreState['dailyCounters']
    /** 有值＝这次照写中心，但手机不推，原因写进 `delivery.push.reason`。 */
    pushSuppressionReason?: 'daily-cap'
  }

export function decideSubmitQuota(input: {
  state: NotificationStoreState
  request: NotificationRequest
  record: NotificationRecord
  ownerId: string
  now: string
  /** 事件声明上的手机额度（按去重故事数）；缺省＝不限。 */
  channelDailyLimit?: number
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
      ? { kind: 'fold', records: cap.records, aggregate: cap.aggregate, counters: cap.counters }
      : { kind: 'write', counters: cap.counters }
  }

  // 手机这一条：中心桶**不参与**，所以这里一次折都不该发生。
  const quota = decideChannelQuota({
    counters: input.state.dailyCounters,
    ownerId: input.ownerId,
    eventTypeId: input.record.eventTypeId,
    dedupeKey: input.record.dedupeKey,
    now: input.now,
    ...(input.channelDailyLimit === undefined ? {} : { limit: input.channelDailyLimit })
  })
  return quota.allowed
    ? { kind: 'write', counters: quota.counters }
    : { kind: 'write', counters: quota.counters, pushSuppressionReason: 'daily-cap' }
}
