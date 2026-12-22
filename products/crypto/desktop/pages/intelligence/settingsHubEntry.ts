import type { SettingsHubEntryId, SettingsHubOpenRequest } from '@capabilities/settings-hub/ui'

/** 页面层一次设置中心打开请求：带重建抽屉用的 key 与目标入口/聚焦目标。 */
export type SettingsHubPageRequest = SettingsHubOpenRequest & Readonly<{ key: number }>

/**
 * 壳层「去设置」导航 → 设置中心入口。
 *
 * 产品不再声明自己的 `settingsDrawer` 菜单；只保留对产品页导航事件里已知落点的映射：
 * 数据源两处旧入口都落到 settings-hub 的通用「数据源」屏，运行日志落到「运行日志」，
 * 旧的内容处理/日报入口落到对应能力模块。未知 menuId 一律返回 `undefined`（不猜默认屏）。
 */
const SHELL_MENU_ENTRIES: Readonly<Record<string, SettingsHubEntryId>> = Object.freeze({
  sources: 'sources',
  sourcesData: 'sources',
  runLog: 'runLog',
  processing: 'module:intelligence',
  briefing: 'module:briefing'
})

export function settingsHubEntryFromShellNavigation(
  detail: Readonly<{ productId?: string; menuId?: string }> | undefined
): SettingsHubEntryId | undefined {
  if (detail?.productId !== 'crypto' || detail.menuId === undefined) return undefined
  return SHELL_MENU_ENTRIES[detail.menuId]
}
