import { describe, expect, it } from 'vitest'

import {
  settingsHubLabelOf,
  settingsHubModuleEntryId,
  settingsHubModules,
  settingsHubSettingLoader,
  settingsHubSettingLoaderKey,
  type SettingsHubRegistryEntry
} from './settingsHubDiscovery'

const registry: readonly SettingsHubRegistryEntry[] = [
  {
    id: 'alpha',
    declaration: {
      name: { 'zh-CN': '甲', 'en-US': 'Alpha' },
      settings: [
        {
          id: 'alpha-sources',
          title: { 'zh-CN': '甲源配置', 'en-US': 'Alpha sources' },
          component: './settings/AlphaSourcesSettings.tsx',
          sources: ['alpha-source']
        },
        { id: 'alpha-extra', component: './settings/AlphaExtraSettings.tsx' }
      ]
    }
  },
  {
    id: 'beta',
    declaration: { name: { 'zh-CN': '乙', 'en-US': 'Beta' }, settings: [] }
  },
  {
    id: 'gamma',
    declaration: { name: { 'zh-CN': '丙', 'en-US': 'Gamma' } }
  }
]

describe('settings-hub discovery', () => {
  it('lists only capabilities that declare settings, in registry order, with module names and settings', () => {
    const modules = settingsHubModules(registry)
    expect(modules).toHaveLength(1)
    expect(modules[0]).toEqual({
      capabilityId: 'alpha',
      name: { 'zh-CN': '甲', 'en-US': 'Alpha' },
      settings: [
        {
          id: 'alpha-sources',
          title: { 'zh-CN': '甲源配置', 'en-US': 'Alpha sources' },
          component: './settings/AlphaSourcesSettings.tsx',
          sources: ['alpha-source']
        },
        { id: 'alpha-extra', component: './settings/AlphaExtraSettings.tsx' }
      ]
    })
  })

  it('derives stable entry ids and resolves the package-language label with a fallback', () => {
    expect(settingsHubModuleEntryId('alpha')).toBe('module:alpha')
    expect(settingsHubLabelOf({ 'zh-CN': '甲', 'en-US': 'Alpha' }, 'en-US', 'fallback')).toBe('Alpha')
    expect(settingsHubLabelOf(undefined, 'zh-CN', 'setting-id')).toBe('setting-id')
  })

  it('maps capability/setting to the generated loader key and returns the loader when present', () => {
    const loader = async (): Promise<unknown> => 'component'
    expect(settingsHubSettingLoaderKey('alpha', 'alpha-sources')).toBe('alpha/alpha-sources')
    expect(settingsHubSettingLoader('alpha', 'alpha-sources', { 'alpha/alpha-sources': loader })).toBe(loader)
    expect(settingsHubSettingLoader('alpha', 'missing', {})).toBeUndefined()
  })
})
