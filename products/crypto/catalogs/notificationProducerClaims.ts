/**
 * 情报模块的产品级通知生产者认领（契约 §14.1）。
 *
 * 过渡来源（§4.1.19）：根 `productNotifications.ts` 删除后，生成器从本文件读取；能力 manifest 的
 * `notifications` 支持 `producerClaims` 声明后应迁入对应能力的 manifest（本节两个 producer 分别归属
 * `briefing` 的 dailyBriefing 与 `data-sources` 的 collectSource）。
 */
export const marketIntelligenceNotificationProducerClaims = Object.freeze([
  'market-intelligence.dailyBriefing',
  'market-intelligence.collectSource'
])
