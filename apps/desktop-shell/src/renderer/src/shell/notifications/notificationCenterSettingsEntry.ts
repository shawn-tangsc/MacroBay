import { APP_NAVIGATE_EVENT } from '@platform/workspace/navigation/navigationRequest'

/**
 * 通知中心那颗「去设置」的落点：**平台自己的通知设置页**（不再看产品是否声明设置抽屉）。
 *
 * 2026-12-19：设置抽屉归能力层 `capabilities/settings-hub/`，产品删掉了 `shellContributions.settingsDrawer`；
 * 原来按 `productSettingsDrawers` 判有没有入口，会在删声明后返回 `null`，把「去设置」按钮藏掉。
 * 平台通知设置是内置设置面板，始终存在，所以入口恒在：`navKey: 'settings'`、
 * `settingsPanelKey: 'notifications'`，走既有 `app-shell:navigate`，不新增事件名。
 *
 * 产品的 `settingsDrawer` 通知落点仍由 `openProductSettingsDrawer` 单独承接（产品通知的 deeplink
 * 仍可带 `settingsDrawer`，那一条不依赖这份入口）。
 */
export type NotificationCenterSettingsEntry = Readonly<{
  navKey: 'settings'
  settingsPanelKey: 'notifications'
}>

/** 通知中心「去设置」的唯一落点；本构建的平台通知设置页永远存在。 */
export function resolveNotificationCenterSettingsEntry(): NotificationCenterSettingsEntry {
  return NOTIFICATION_SETTINGS_ENTRY
}

const NOTIFICATION_SETTINGS_ENTRY: NotificationCenterSettingsEntry = Object.freeze({
  navKey: 'settings',
  settingsPanelKey: 'notifications'
})

/** 发导航：切到设置页并选中平台通知面板。 */
export function openNotificationCenterSettings(entry: NotificationCenterSettingsEntry = NOTIFICATION_SETTINGS_ENTRY): void {
  window.dispatchEvent(
    new CustomEvent(APP_NAVIGATE_EVENT, {
      detail: { navKey: entry.navKey, settingsPanelKey: entry.settingsPanelKey }
    })
  )
}

/** 产品来的一屏设置抽屉落点（仍在产品自己的页里消费 `settingsDrawer`，与平台设置页无关）。 */
export type ProductSettingsDrawerTarget = Readonly<{
  productId: string
  menuId: string
  routePath: string
}>

/**
 * 发产品抽屉导航：先切到该产品页，否则监听者根本没挂载；`settingsDrawer` 由产品页按自己的 productId 消费。
 * 通知 deeplink 带 `settingsDrawer` 时走这里（不是通知中心的「去设置」按钮）。
 */
export function openProductSettingsDrawer(entry: ProductSettingsDrawerTarget): void {
  window.dispatchEvent(
    new CustomEvent(APP_NAVIGATE_EVENT, {
      detail: { navKey: entry.routePath, settingsDrawer: { productId: entry.productId, menuId: entry.menuId } }
    })
  )
}
