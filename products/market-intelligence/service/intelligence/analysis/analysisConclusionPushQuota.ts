/**
 * Owner: products/market-intelligence/service/intelligence/analysis。
 *
 * 「这一条要不要推手机」的额度判据，从 `analysisConclusionPush` 抽出（那份文件贴着体积门禁）。
 * 判据本身一字未改，只是换了文件；去重键仍在 `analysisConclusionPush` 里，不在这里。
 */
import { isBudgetObservationActive } from './analysisBudgetPolicy'
import { analysisConclusionPushPolicy } from './analysisConclusionPush'

/**
 * 这一条要不要推手机。**达门槛就推**（用户 2026-12-01：每一次发布都要自动推手机）。
 *
 * 2026-12-01 之前这里有第二档「同向只进中心」：信号方向与结论方向相同、且结论没引用信号没带的
 * 事实时，把这次提交收窄到 `center`。后果是市场状态与舆情这两条信号线在方向一致时手机永远不响
 * ——和「每次都推」直接冲突，产品经理 2026-12-01 签字去掉。
 *
 * **配额收窄保留**：同一个桶每天 30 条、模块每天 30 条，用尽时仍然只进中心。那条不是偏好，
 * 是防跑飞的闸：撞到上限说明某个模块的闸在跑飞，修闸、不许抬限。
 */
export function analysisConclusionPushesPhone(input: Readonly<{
  sentToday: Readonly<{ byBucket: number; module: number }>
  /** 判定时刻（默认现在）：额度是否放开跟**同一处**观察窗判，不另立开关。 */
  now?: string
}>): Readonly<{ phone: boolean; centerOnly: boolean; reason?: 'quota-trigger-key' | 'quota-module' }> {
  // 观察期不按这两个额度收窄；**去重键不动**，同一触发键 + 同一截止时刻仍只发一条。
  if (isBudgetObservationActive(input.now ?? new Date().toISOString())) return Object.freeze({ phone: true, centerOnly: false })
  if (input.sentToday.byBucket >= analysisConclusionPushPolicy.perBucketDailyLimit) {
    return Object.freeze({ phone: false, centerOnly: true, reason: 'quota-trigger-key' })
  }
  if (input.sentToday.module >= analysisConclusionPushPolicy.moduleDailyLimit) {
    return Object.freeze({ phone: false, centerOnly: true, reason: 'quota-module' })
  }
  return Object.freeze({ phone: true, centerOnly: false })
}
