import { lazy } from 'react'

import { StateView } from '@platform/ui/components/state'

/**
 * 设置各子屏的**懒加载**入口（首屏用不到它们）。
 *
 * 为什么要拆：首屏静态 import 图里，设置这一棵子树（含 antd 表单与各屏自己的组件）在 dev 下
 * 一律要先加载并 transform，代码越长启动越慢。只有读者真进设置、真点某一屏时才需要它们。
 *
 * 规矩：**只有这里能声明这些屏的加载方式**——两个宿主（主窗设置正文、分离窗设置正文）都从这里取，
 * 否则同一屏会出现两种加载语义（一处静态一处懒加载）。首屏骨架、导航、状态视图仍是静态的。
 */
export const LazyAboutSettingsPage = lazy(async () => ({
  default: (await import('./about/AboutSettingsPage')).AboutSettingsPage
}))

export const LazyAssistantLibrarySettingsPage = lazy(async () => ({
  default: (await import('./assistants/AssistantLibrarySettingsPage')).AssistantLibrarySettingsPage
}))

export const LazyAgentRolesSettingsPage = lazy(async () => ({
  default: (await import('./ai-roles/AgentRolesSettingsPage')).AgentRolesSettingsPage
}))

export const LazyChannelSettingsPage = lazy(async () => ({
  default: (await import('./channels/ChannelSettingsPage')).ChannelSettingsPage
}))

export const LazyNotificationSettingsScreen = lazy(async () => ({
  default: (await import('./NotificationSettingsScreen')).NotificationSettingsScreen
}))

export const LazyStorageCacheSettingsPage = lazy(async () => ({
  default: (await import('./storage-cache/StorageCacheSettingsPage')).StorageCacheSettingsPage
}))

export const LazyTaskAutomationSettingsPage = lazy(async () => ({
  default: (await import('./task-automation/TaskAutomationSettingsPage')).TaskAutomationSettingsPage
}))

export const LazyWebSearchSettingsPage = lazy(async () => ({
  default: (await import('./web-search/WebSearchSettingsPage')).WebSearchSettingsPage
}))

export const LazyLocalMcpSettingsPage = lazy(async () => ({
  default: (await import('./local-mcp/LocalMcpSettingsPage')).LocalMcpSettingsPage
}))

/** 懒加载块下载期间的样子：与其它等待一致（StateView.loading），不许留空白。 */
export function SettingsPaneFallback(): React.ReactElement {
  return <StateView state="loading" />
}
