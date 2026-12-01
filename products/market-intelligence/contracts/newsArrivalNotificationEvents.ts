import type { NotificationEventDeclaration } from '../../../platform/notifications/contracts/notificationEventCatalog'
import { notificationEvent } from './notificationEventDeclaration'

/**
 * 舆情到达提醒的两个通知事件（用户 2026-12-01 拍的强度分档）。
 *
 * 为什么单独成文件：`product.manifest.ts` 一直贴着 500 行门禁（加这两条就会越线），新事件
 * 不该再往那里堆——与 `marketStateNotificationEvents` 同一个理由、同一种做法。装配端仍从
 * manifest 读 `notificationEvents`，这里只是把两条声明放在一处。
 *
 * 为什么必须是**两条事件**：`requestedDisruptionLevels` 是事件静态声明，不能按每条新闻改。
 * 强度 3 在 11-30 那天有 88 条，桌面「每条一弹」把平台对这个产品的每日额度打满，手机推送
 * 跟着被折叠；所以按强度分流只能靠两条声明不同档位的事件。判据只有一处
 * （`newsArrivalNotice.arrivalDeliveryFor`），提交流程按它选事件 id。
 */
export const newsArrivalNotificationEvents: readonly NotificationEventDeclaration[] = Object.freeze([
  /** 强度 ≥4：桌面，每条一弹。 */
  notificationEvent('market-intelligence.news.item-arrived', {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    // 只申请桌面（2026-11-18 用户定：桌面说「来了条要紧的」，手机由 `sentiment.alert` 负责，
    // 中心不掺和舆情）。批准表也只批这一档，两边同一个值。
    requestedDisruptionLevels: ['desktop'],
    // 一条新闻一条：键里只有 itemId，重复提交由平台合并（不会弹第二次）。
    dedupeKeyTemplate: 'news-arrival:{itemId}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  /**
   * 强度恰为 3：只写一条通知中心记录、不弹窗。
   *
   * 降的是打扰，不是覆盖——那条新闻在通知中心与舆情页都还在。申请档位是空数组：
   * `center` 是默认面、不写进申请，桌面/手机/提示一概不要。
   */
  notificationEvent('market-intelligence.news.item-arrived-center-only', {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: [],
    // 与上一条同一个键：同一件新闻两档之间不会生成两条记录。
    dedupeKeyTemplate: 'news-arrival:{itemId}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  })
])
