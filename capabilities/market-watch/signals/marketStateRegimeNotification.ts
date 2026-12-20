import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type { ModuleSignal } from '@capabilities/shared-contracts'
import { MARKET_WATCH_NOTIFICATION_EVENT_IDS } from '../macro-market/marketWatchIdentity'
import { crossAssetReadingStoryIds, type CrossAssetReadingStoryId } from '../contracts/crossAssetReadingStoryCopy'
import { MARKET_STATE_NOTIFICATION_AGENT_ID, MARKET_STATE_NOTIFICATION_PRODUCER_ID } from './marketStateNotifiers'

/**
 * 盘中环境通知（用户 2026-12-13 放行；方案 184 §2）：确认拍到了，把**那个信号**报给读者。
 *
 * 三条口径：
 * 1. **去重键与信号同形**：`dedupeVars` 用信号的 `dedupeKey` 三段（ruleId / reading / bucket），
 *    模板在声明里写的也是 `{ruleId}:{reading}@{bucket}`——轻通知与重分析因此共用一个事件 id；
 * 2. **第二行是这条腿自己的档**：`bodyVariant` 直接取判读档（五个变体与判读五档一一对应），
 *    句子与跨资产卡读同一份（`crossAssetReadingStoryCopy`），这里不写文案；
 * 3. **拿不到拍桶就不发**：正文与去重键都要它，缺了宁可这条不发，也不编一个时刻。
 */
export function buildRegimeChangeRequest(signal: Readonly<Pick<ModuleSignal, 'ruleId' | 'observedAt'>>, reading: string): NotificationSubmitRequest | undefined {
  const bucket = signal.observedAt
  if (typeof bucket !== 'string' || bucket === '') return undefined
  if (!(crossAssetReadingStoryIds as readonly string[]).includes(reading)) return undefined
  return {
    // 事件 id 取自能力包身份表（与产品事件登记表同一值），不写产品 id 字面量。
    eventTypeId: MARKET_WATCH_NOTIFICATION_EVENT_IDS.marketStateRegimeChanged,
    producerId: MARKET_STATE_NOTIFICATION_PRODUCER_ID,
    sourceAgentId: MARKET_STATE_NOTIFICATION_AGENT_ID,
    dedupeVars: { builder: 'template', vars: { ruleId: signal.ruleId, reading, bucket } },
    bodyVariant: reading as CrossAssetReadingStoryId,
    titleParams: {},
    bodyParams: {},
    actions: [],
    occurredAt: bucket
  }
}
