import type { NotificationEventDeclaration } from '../../../platform/notifications/contracts/notificationEventCatalog'
import { notificationEvent } from './notificationEventDeclaration'

/**
 * 舆情到达提醒的通知事件：**一条，只弹桌面、不写通知中心**。
 *
 * 边界是用户 2026-11-16 定的、2026-12-02 再次纠正：中心只留异常类，新舆情该弹的是桌面。
 * 12-01 那版「强度 3 只进中心、不弹窗」做反了，已撤回——所以这里没有第二条中心事件，
 * 申请档位只有 `desktop`，批准表也只批这一档（事件不含 center 属允许省略的那类：
 * 提醒类、不需要读者动手、一次发生）。
 *
 * 为什么单独成文件：`product.manifest.ts` 一直贴着 500 行门禁，新事件不该再往那里堆——
 * 与 `marketStateNotificationEvents` 同一个理由、同一种做法。装配端仍从 manifest 读
 * `notificationEvents`，这里只是把声明放在一处。判据只有一处
 * （`newsArrivalNotice.isNewsArrivalWorthNotifying`）：量级过列表门槛就弹，够不上什么都不发。
 */
export const newsArrivalNotificationEvents: readonly NotificationEventDeclaration[] = Object.freeze([
  /** 达到中档（≥3）就弹桌面，每条一弹。 */
  notificationEvent('market-intelligence.news.item-arrived', {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    // 只申请桌面（2026-11-18 用户定：桌面说「来了条要紧的」，中心不掺和舆情）。
    // 手机那一条（旧的「舆情提醒」）已随评分侧推送链退役（2026-12-13）；批准表也只批这一档。
    requestedDisruptionLevels: ['desktop'],
    // 一条新闻一条：键里只有 itemId，重复提交由平台合并（不会弹第二次）。
    dedupeKeyTemplate: 'news-arrival:{itemId}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  })
])