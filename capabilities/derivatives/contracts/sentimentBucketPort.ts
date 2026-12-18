/**
 * 情绪五档（恐惧贪婪）的注入端口。
 *
 * 五档边界归 `sentiment` 能力；驾驶舱只把库里的分数映射成档位，不允许自己再写一份 24/49/50/74/100，
 * 也不允许 derivatives 反过来 import sentiment（架构师裁定：双向 0 命中）。产品装配期把真实策略
 * 从这里注入；未绑定即抛具名错误——档位映射不能静默回退成另一套阈值。
 */
export type SentimentBucketKey = 'extreme-fear' | 'fear' | 'neutral' | 'greed' | 'extreme-greed'
export type SentimentBucketTone = 'down' | 'flat' | 'up'

export type SentimentBucketBand = Readonly<{
  key: SentimentBucketKey
  maximum: number
  tone: SentimentBucketTone
}>

export type SentimentBucketPolicy = Readonly<{
  minimum: number
  maximum: number
  buckets: readonly SentimentBucketBand[]
}>

let current: SentimentBucketPolicy | undefined

export function registerSentimentBucketPolicy(policy: SentimentBucketPolicy): void {
  current = policy
}

export function resetSentimentBucketPolicyForTests(): void {
  current = undefined
}

export function sentimentBucketPolicy(): SentimentBucketPolicy {
  if (current === undefined) throw new Error('sentiment-bucket-policy-unregistered')
  return current
}
