/**
 * 「这一条要不要推手机」的额度判据。
 *
 * 达门槛就推；只有配额用尽才收窄到中心。额度上限由调用方注入，平台不记住具体产品的数值。
 * 防「同一件事推两遍」的是去重键，不是日额度；同一个桶（原因码 + 事件组）每天的上限仍保留。
 */
export type ConclusionPushQuotaDecision = Readonly<{
  phone: boolean
  centerOnly: boolean
  reason?: 'quota-trigger-key' | 'quota-module'
}>

export function analysisConclusionPushesPhone(
  input: Readonly<{
    sentToday: Readonly<{ byBucket: number; module: number }>
    now?: string
  }>,
  perBucketDailyLimit: number
): ConclusionPushQuotaDecision {
  if (input.sentToday.byBucket >= perBucketDailyLimit) {
    return Object.freeze({ phone: false, centerOnly: true, reason: 'quota-trigger-key' })
  }
  return Object.freeze({ phone: true, centerOnly: false })
}
