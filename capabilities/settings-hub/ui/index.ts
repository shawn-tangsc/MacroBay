/**
 * settings-hub 的渲染层公开入口（`@capabilities/settings-hub/ui`）。
 *
 * 这是设置抽屉壳的唯一公开面：没有运行时 `index.ts`，只给渲染层。跨根只走这里；
 * 壳内部通过生成的能力注册表与 `capabilitySettingsLoaders` 发现/加载各能力 `settings/` 组件。
 */
export { SettingsHubDrawer, type SettingsHubCommonSettingsProps, type SettingsHubDrawerProps } from './SettingsHubDrawer'
export { SettingsHubAiAnalysis } from './SettingsHubAiAnalysis'
export {
  settingsHubLabelOf,
  settingsHubModuleEntryId,
  settingsHubModules,
  settingsHubSettingLoader,
  settingsHubSettingLoaderKey,
  type SettingsHubCommonEntryId,
  type SettingsHubEntryId,
  type SettingsHubModule,
  type SettingsHubModuleEntryId,
  type SettingsHubModuleSetting,
  type SettingsHubRegistryEntry
} from './settingsHubDiscovery'
export {
  openSettingsHub,
  registerSettingsHubHost,
  type SettingsHubHostHandler,
  type SettingsHubOpenRequest
} from './settingsHubNavigation'
export { resolveSettingsHubText, type SettingsHubTextKey } from './settingsHubText'
export type { SettingsHubPaneState, SettingsHubSettingComponentProps } from './settingsHubTypes'
export { testSourceConnectionWithCalendarProbe } from './sourceConnectionTestAssembly'
