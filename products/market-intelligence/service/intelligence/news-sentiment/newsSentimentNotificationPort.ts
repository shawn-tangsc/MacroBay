import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications'

/**
 * 平台的通知提交口（阈值推送与「新抓到的舆情」桌面提醒共用）。
 *
 * 给了它，每条判断落库之后各自过自己的闸；没给就一条都不推（默认关）。
 * 它**不影响评分**：通知那边抖一下不该让这一轮评分算失败，所以异常在出口里吞掉。
 *
 * 抽成单独类型只为让评分服务本身留在 500 行以内，语义与原来一模一样。
 */
export type NewsSentimentNotificationPort = Readonly<{
  ledgerPath: string
  submit: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  /** 读者设的强度门槛存在这个文件里（与账本同目录）；缺省「中」。 */
  thresholdFilePath?: string
  /** 读者时区（设置里那个）：桌面通知正文里的时刻按它写。 */
  timeZone?: () => string
}>
