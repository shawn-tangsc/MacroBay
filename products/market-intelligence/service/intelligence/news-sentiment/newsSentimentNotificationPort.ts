import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications'

/**
 * 平台的通知提交口：**只给「新抓到的舆情」桌面提醒用**（R40）。
 *
 * 阈值推送整条链（门槛存储、账本、出口服务）已于 2026-12-13 退役——手机上那条推送改由申猴
 * 判读后的结论负责，评分侧不再投递任何东西到这里。这里留下的 submit / timeZone 只服务到达提醒：
 * 它不进手机（只申请桌面档），也不读任何门槛。
 *
 * 给了它，到达提醒照自己的判据走；没给就一条都不弹（默认关）。
 * 它**不影响评分**：通知那边抖一下不该让这一轮评分算失败，所以异常在出口里吞掉。
 *
 * 抽成单独类型只为让评分服务本身留在 500 行以内，语义与原来一模一样。
 */
export type NewsSentimentNotificationPort = Readonly<{
  submit: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  /** 读者时区（设置里那个）：桌面通知正文里的时刻按它写。 */
  timeZone?: () => string
}>
