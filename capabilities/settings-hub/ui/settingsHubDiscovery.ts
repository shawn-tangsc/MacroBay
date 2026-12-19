import { capabilityRegistry } from '@capabilities/generated/capabilityRegistry'
import { capabilitySettingsLoaders } from '@capabilities/generated/capabilitySettingsLoaders'
import type { LocalizedText } from '@platform/product-manifest'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

export type SettingsHubModuleSetting = Readonly<{
  id: string
  title?: LocalizedText
  component: string
  sources?: readonly string[]
}>

export type SettingsHubModule = Readonly<{
  capabilityId: string
  name: LocalizedText
  settings: readonly SettingsHubModuleSetting[]
}>

/** 发现壳从注册表只读这两样；其余章节保持宽松，便于守卫与夹具注入。 */
export type SettingsHubRegistryEntry = Readonly<{
  id: string
  declaration: Readonly<{
    name: LocalizedText
    settings?: readonly SettingsHubModuleSetting[]
  }>
}>

export type SettingsHubCommonEntryId = 'sources' | 'runLog' | 'aiAnalysis'
export type SettingsHubModuleEntryId = `module:${string}`
export type SettingsHubEntryId = SettingsHubCommonEntryId | SettingsHubModuleEntryId

export function settingsHubModuleEntryId(capabilityId: string): SettingsHubModuleEntryId {
  return `module:${capabilityId}`
}

/** 按注册表顺序列出声明了 settings 的能力；没有 settings 的能力不占模块组。 */
export function settingsHubModules(
  registry: readonly SettingsHubRegistryEntry[] = capabilityRegistry
): readonly SettingsHubModule[] {
  return registry.flatMap((entry) => {
    const settings = entry.declaration.settings ?? []
    if (settings.length === 0) return []
    return [{
      capabilityId: entry.id,
      name: entry.declaration.name,
      settings: settings.map((setting) => ({
        id: setting.id,
        ...(setting.title === undefined ? {} : { title: setting.title }),
        component: setting.component,
        ...(setting.sources === undefined ? {} : { sources: setting.sources })
      }))
    }]
  })
}

export function settingsHubLabelOf(
  text: LocalizedText | undefined,
  language: AppLanguage,
  fallback: string
): string {
  if (text === undefined) return fallback
  return text[language] || text['zh-CN'] || fallback
}

export function settingsHubSettingLoaderKey(capabilityId: string, settingId: string): string {
  return `${capabilityId}/${settingId}`
}

export function settingsHubSettingLoader(
  capabilityId: string,
  settingId: string,
  loaders: Readonly<Record<string, () => Promise<unknown>>> = capabilitySettingsLoaders
): (() => Promise<unknown>) | undefined {
  return loaders[settingsHubSettingLoaderKey(capabilityId, settingId)]
}
