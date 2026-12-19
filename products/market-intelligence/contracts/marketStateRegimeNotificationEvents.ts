import { notificationEvent } from './notificationEventDeclaration'
import { MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS } from './notificationEventKeys'
import { crossAssetReadingStoryIds } from '@capabilities/market-watch/browser'

/**
 * 盘中环境通知（用户 2026-12-13 放行；需求稿 183 / 技术方案 184 §2）。
 *
 * 一件事：**环境档变了**。只在确认拍报——T 拍变化只落 pending，T+1 拍仍是新档才发；
 * 同一档里来回不算。事件 id 全仓只有 `market-intelligence.market-state.regime-changed` 这一个写法
 * （带 `-d`），批准表按 id 精确匹配。
 *
 * 三条写死的口径：
 * 1. **不写 `dailyLimit`**：本批不加限额（缺省＝不限），频次靠「同事件只报一次 + 两拍确认」保证；
 * 2. **第二行是新档自己的描述句**，五个变体与跨资产卡判读读**同一份**句子
 *    （`crossAssetReadingStoryCopy`），不复制、不另写；
 * 3. **去重键与信号同形**：信号的 `dedupeKey` 是 `<ruleId>:<判读>@<拍桶>`，这里逐字一致，
 *    轻通知与重分析因此共用同一个事件 id（用例钉住）。
 */
export const marketStateRegimeChangedNotificationEvent = notificationEvent(
  MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.marketStateRegimeChanged,
  {
    category: 'reminder',
    bodyVariants: crossAssetReadingStoryIds,
    requiresUserAction: false,
    // 读者在手机上要知道「环境变了」，所以申请 channel；批准由签署人落，这里只申请。
    requestedDisruptionLevels: ['channel'],
    dedupeKeyTemplate: '{ruleId}:{reading}@{bucket}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }
)

export const marketStateRegimeNotificationEvents = Object.freeze([marketStateRegimeChangedNotificationEvent])
