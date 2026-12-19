import type { AppLanguage } from '@platform/settings/schema/appSettings'

/**
 * 设置 → 通知 这一屏自己的文案表（规范 v2.27 §2/§5；2026-12-19 补事件级频道推送开关）。
 *
 * 本机两个开关 + 推送提醒（批准含 channel 的事件逐条开关）+ 免打扰 + 测试按钮 + 页脚。
 * 订阅层在 v2.20 撤销，所以订阅矩阵、未批准灰格、频道行那批键一并删掉了——留着就是死键，
 * 下一任维护者会以为界面上还有那个对象。
 *
 * 规矩不变：**屏幕上一个字面量都不许有**，全部从这里取；说明只进 ⓘ，页面每块最多一行。
 */
export type NotificationSettingsText = {
  /** 组标题：本机 / 测试。 */
  localGroup: string
  testGroup: string
  toastRow: string
  /** ⓘ 里的两句话：它为什么存在、两个都关之后剩下什么。 */
  toastHint: string
  desktopRow: string
  /** ⓘ：弹什么、只打扰一次、系统里关掉通知时我们读不到。 */
  desktopHint: string
  /** 三个 ⓘ 的读屏名（不是句子，是控件名）。 */
  toastHintLabel: string
  desktopHintLabel: string
  footerHintLabel: string
  sendTestRow: string
  sendTest: string
  /** 冷却期内的就地提示：刚发过就别再发（秒数由主进程之外的守卫算）。 */
  sendCooldown: (seconds: number) => string
  /** 页脚 ⓘ 第二段：内置规则、本机只打扰一次、系统层面不二次兜底、手机是另一个维度。 */
  footerHint: string
  /**
   * 测试回执（新三档 `TestNoticeReceipt`）：成功**必须点名通道**；失败只给一句人话，
   * 原因码留在折叠区、不进主句；`link` 永远有样例，所以没有「无数据」那一句。
   *
   * 旧的「已推送到应用内 / 桌面已交给系统」两句随类型一起删掉：新回执里没有 `delivery`，
   * 留着它们就是「句子还在说上一版」。
   */
  testSentToChannel: (channel: string) => string
  testUnavailable: string
  reasonCode: string
  /** 开关没存上：不点亮、不假装成功、不显示内部码。 */
  writeFailed: string
  retry: string
  loading: string
  /** 免打扰时段：组标题、开关行、开始/结束两行。 */
  quietHoursGroup: string
  quietHoursRow: string
  /** 组标题下那一句：关闭时是什么、打开后是什么（用户 2026-12-07 要「抬头一句话」）。 */
  quietHoursBehavior: string
  quietHoursHint: string
  quietHoursHintLabel: string
  quietHoursStart: string
  quietHoursEnd: string
  /** 开着但起止没填全：不写盘，界面上要明说「还没生效」。 */
  quietHoursIncomplete: string
  quietHoursCollapsed: string
  quietHoursWriteFailed: string
  quietHoursLoading: string
  /** 「推送提醒」：批准含 channel 的事件逐条给「推不推频道」开关。 */
  channelEventsGroup: string
  /** 频道不可用时的整区提示：开关仍可点，选择会保留。 */
  channelEventsNotReady: string
  /** 事件标题键解析不到（或只有占位符）时的兜底行名；绝不印键名或占位符。 */
  channelEventFallback: string
}

const zh: NotificationSettingsText = {
  localGroup: '本机',
  testGroup: '测试',
  toastRow: '应用内提示',
  toastHint: '桌面关着时，它接住这些提醒；桌面开着时，弹过桌面的不会在这里重复。',
  desktopRow: '桌面提醒',
  desktopHint:
    '桌面开着时，失败与系统状态会弹到桌面；同一件事只打扰一次，不会再在应用内重复。第一次真要弹通知时，系统会问你要不要允许。系统里如果关掉了 MacroBay 的通知，我们看不到——没看到横幅就去『系统设置 › 通知 › MacroBay』打开允许通知，再点一次『发送测试通知』。',
  toastHintLabel: '应用内提示的说明',
  desktopHintLabel: '桌面提醒的说明',
  footerHintLabel: '页脚说明',
  sendTestRow: '发送测试通知',
  sendTest: '发送测试',
  sendCooldown: (seconds) => `刚发过，${seconds} 秒后再试`,
  footerHint:
    '本机只打扰一次：桌面开着就弹桌面、不再在应用内重复；只有「桌面关着、这台机器不支持桌面通知、发送报错」这三种情况才改在应用内提示。系统里关掉通知这件事我们读不到，也不会因此重复弹一次。推送到频道按上面「推送提醒」里的逐项开关决定，还要频道已启用且可用。',
  testSentToChannel: (channel) => `已发到 ${channel}（测试）`,
  testUnavailable: '测试消息没发出去',
  reasonCode: '原因码',
  writeFailed: '这次没有保存上。',
  retry: '重试',
  loading: '正在读取通知设置…',
  quietHoursGroup: '免打扰时段',
  quietHoursRow: '启用免打扰时段',
  quietHoursBehavior:
    '关闭时任何时间都推手机。打开后，这段时间里不推手机、也不补发；应用内仍会留下记录。',
  quietHoursHint:
    '按你的设置时区判断，跨零点照常算（例如 22:00–08:00 覆盖凌晨 2 点）。开始与结束相同等于不设免打扰。三个都空着就是没有免打扰。',
  quietHoursHintLabel: '免打扰时段说明',
  quietHoursStart: '开始',
  quietHoursEnd: '结束',
  quietHoursIncomplete: '还没生效：开始和结束时间都要填上，两个都填了才会保存。',
  quietHoursCollapsed: '开始和结束相同，等于不设免打扰——已按关闭保存。',
  quietHoursWriteFailed: '这次没有保存上，时间仍是上一次保存的。',
  quietHoursLoading: '正在读取免打扰时段…',
  channelEventsGroup: '推送提醒',
  channelEventsNotReady: '还没有可用频道，勾选会保留，等频道能用时生效。',
  channelEventFallback: '通知事件'
}

const en: NotificationSettingsText = {
  localGroup: 'On this device',
  testGroup: 'Test',
  toastRow: 'In-app hint',
  toastHint:
    'When desktop alerts are off, this catches those reminders; when they are on, anything already shown on the desktop does not repeat here.',
  desktopRow: 'Desktop alerts',
  desktopHint:
    'Failures and system status show on the desktop when desktop alerts are on; one notification disturbs you once and does not repeat in the app. The first time a notification really needs to appear, the system asks whether to allow it. We cannot see whether MacroBay notifications are turned off in the system — if no banner appears, open 「System Settings › Notifications › MacroBay」, allow notifications, then press "Send test" again.',
  toastHintLabel: 'About the in-app hint',
  desktopHintLabel: 'About desktop alerts',
  footerHintLabel: 'About this footer',
  sendTestRow: 'Send a test notification',
  sendTest: 'Send test',
  sendCooldown: (seconds) => `Just sent — try again in ${seconds}s`,
  footerHint:
    'On this device a notification disturbs you once: if desktop alerts are on it shows on the desktop and does not repeat in the app; only when desktop is off, the system does not support desktop notifications, or sending fails does it fall back to the in-app hint. We cannot read whether notifications are turned off in the system, so we do not fall back a second time and do not repeat the alert. Whether an event is pushed to a channel follows its switch under "Push reminders" above, and the channel must also be enabled and available.',
  testSentToChannel: (channel) => `Sent to ${channel} (test)`,
  testUnavailable: 'The test message did not go out',
  reasonCode: 'Reason code',
  writeFailed: 'That change was not saved.',
  retry: 'Retry',
  loading: 'Reading the notification settings…',
  quietHoursGroup: 'Quiet hours',
  quietHoursRow: 'Turn on quiet hours',
  quietHoursBehavior:
    'When off, notifications reach your phone at any hour. When on, nothing is sent to your phone and nothing is held back for later; the in-app list still keeps every record.',
  quietHoursHint:
    'Judged in your configured time zone, and a window that crosses midnight works normally (22:00–08:00 covers 2 AM). The same start and end time means no quiet hours. All three empty means there are none.',
  quietHoursHintLabel: 'How quiet hours work',
  quietHoursStart: 'Start',
  quietHoursEnd: 'End',
  quietHoursIncomplete: 'Not in effect yet: fill in both the start and end time, and it saves once both are set.',
  quietHoursCollapsed: 'Start and end are the same, so this means no quiet hours — saved as off.',
  quietHoursWriteFailed: 'That change was not saved; the times are still the last saved ones.',
  quietHoursLoading: 'Reading quiet hours…',
  channelEventsGroup: 'Push reminders',
  channelEventsNotReady: 'No channel is available yet. Your choice is kept and will take effect once a channel works.',
  channelEventFallback: 'Notification event'
}

/**
 * 免打扰时段那颗 ⓘ 的两个键与解析器。
 *
 * 句子映射住在 `.ts` 里：正文门禁按「`*Hint` 成员访问出现在哪」判，写在 `.tsx` 的分支里
 * 哪怕只喂给 ⓘ 也会被算成正文位置的使用；页面只交键，句子由这里给。
 */
export const QUIET_HOURS_HINT_KEY = 'settings.notifications.hint.quietHours'
export const QUIET_HOURS_HINT_LABEL_KEY = 'settings.notifications.hintLabel.quietHours'

export function quietHoursHintText(key: string, text: NotificationSettingsText): string {
  if (key === QUIET_HOURS_HINT_KEY) return text.quietHoursHint
  if (key === QUIET_HOURS_HINT_LABEL_KEY) return text.quietHoursHintLabel
  return ''
}

export const notificationSettingsText: Record<AppLanguage, NotificationSettingsText> = {
  'zh-CN': zh,
  'en-US': en
}
