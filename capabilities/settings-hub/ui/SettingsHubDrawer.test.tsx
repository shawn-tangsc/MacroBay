// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SourcesUiRuntime } from '@capabilities/data-sources'
import type { SourcesSettingsText, SyncRunText } from '@capabilities/data-sources/ui'
import type { SettingsHubPaneState } from './settingsHubTypes'

const { saveSpy } = vi.hoisted(() => ({ saveSpy: vi.fn() }))

vi.mock('@capabilities/generated/capabilityRegistry', () => ({
  capabilityRegistry: [
    {
      id: 'alpha',
      declaration: {
        name: { 'zh-CN': '甲', 'en-US': 'Alpha' },
        settings: [
          {
            id: 'alpha-sources',
            title: { 'zh-CN': '甲源配置', 'en-US': 'Alpha sources' },
            component: './settings/AlphaSourcesSettings.tsx'
          },
          {
            id: 'alpha-extra',
            title: { 'zh-CN': '甲额外', 'en-US': 'Alpha extra' },
            component: './settings/AlphaExtraSettings.tsx'
          }
        ]
      }
    },
    {
      id: 'beta',
      declaration: {
        name: { 'zh-CN': '乙', 'en-US': 'Beta' },
        settings: [
          {
            id: 'beta-main',
            title: { 'zh-CN': '乙设置', 'en-US': 'Beta settings' },
            component: './settings/BetaSettings.tsx'
          }
        ]
      }
    },
    { id: 'gamma', declaration: { name: { 'zh-CN': '丙', 'en-US': 'Gamma' } } }
  ]
}))

vi.mock('@capabilities/generated/capabilitySettingsLoaders', () => ({
  capabilitySettingsLoaders: {
    'alpha/alpha-sources': () => Promise.resolve(function AlphaSourcesSettings({ onState, onOpenSourceConfig }: {
      onState?: (state: SettingsHubPaneState) => void
      onOpenSourceConfig?: (sourceId: string) => void
    }) {
      return <div data-stub="alpha-sources-settings">
        <button data-testid="make-dirty" onClick={() => onState?.({ dirty: true, save: saveSpy })} type="button">dirty</button>
        <button data-testid="make-dirty-failed" onClick={() => onState?.({ dirty: true, failure: '保存失败', save: saveSpy })} type="button">failed</button>
        <button data-testid="open-source-config" onClick={() => onOpenSourceConfig?.('cryptoetf-etf-flows')} type="button">open source</button>
      </div>
    }),
    'alpha/alpha-extra': () => Promise.resolve(function AlphaExtraSettings() {
      return <div data-stub="alpha-extra-settings">extra</div>
    }),
    'beta/beta-main': () => Promise.resolve(function BetaSettings() {
      return <div data-stub="beta-settings">beta</div>
    })
  }
}))

vi.mock('@capabilities/data-sources/ui', () => ({
  SourcesSettingsPanel: ({ pane, text, initialSourceId }: { pane?: string; text?: unknown; initialSourceId?: string }) =>
    <div data-stub="sources-settings-panel" data-pane={pane} data-initial-source={initialSourceId ?? ''}>{typeof text === 'object' ? 'sources' : ''}</div>,
  SourcesUiProvider: ({ children }: { children?: React.ReactNode }) =>
    <div data-stub="sources-provider">{children}</div>,
  SyncRunSection: ({ text }: { text?: unknown }) =>
    <div data-stub="sync-run-section">{typeof text === 'object' ? 'runlog' : ''}</div>
}))

import { SettingsHubDrawer } from './SettingsHubDrawer'

let root: Root | undefined

beforeEach(() => {
  saveSpy.mockReset()
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

async function mount(element: React.ReactElement): Promise<void> {
  root = createRoot(document.createElement('div'))
  await act(async () => root!.render(element))
  await act(async () => { await Promise.resolve() })
}

const buttonByText = (text: string): HTMLButtonElement | undefined =>
  [...document.body.querySelectorAll<HTMLButtonElement>('button')]
    .find((button) => (button.textContent ?? '').replace(/\s+/gu, '') === text)

const commonSettings = {
  runtime: {} as unknown as SourcesUiRuntime,
  sourcesText: {} as SourcesSettingsText,
  runLogText: {} as SyncRunText
}

describe('SettingsHubDrawer', () => {
  it('renders common entries and capability modules discovered from the registry', async () => {
    await mount(<SettingsHubDrawer open onClose={() => undefined} />)
    const items = [...document.body.querySelectorAll<HTMLButtonElement>('.settings-hub__nav-item')]
    expect(items.map((item) => item.textContent)).toEqual(['数据源', '运行日志', 'AI 分析', '甲', '乙'])
    expect(items.filter((item) => item.getAttribute('aria-current') === 'page')).toHaveLength(1)
    expect(buttonByText('丙')).toBeUndefined()
    expect(document.body.querySelector('[data-settings-group="general"] .settings-hub__nav-group-title')?.textContent).toBe('通用设置')
    expect(document.body.querySelector('[data-settings-group="modules"] .settings-hub__nav-group-title')?.textContent).toBe('模块设置')
  })

  it('lazy-loads module settings through the generated loader and shows sub-nav for multiple settings', async () => {
    await mount(<SettingsHubDrawer open onClose={() => undefined} />)
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-settings-module="alpha"]')?.click()
      await Promise.resolve()
    })
    await act(async () => { await Promise.resolve() })
    expect(document.body.querySelectorAll('.settings-hub__subnav-item').length).toBe(2)
    expect(document.body.querySelector('[data-stub="alpha-sources-settings"]')).not.toBeNull()
    expect(document.body.querySelector('[data-stub="alpha-extra-settings"]')).toBeNull()

    await act(async () => {
      buttonByText('甲额外')?.click()
      await Promise.resolve()
    })
    await act(async () => { await Promise.resolve() })
    expect(document.body.querySelector('[data-stub="alpha-extra-settings"]')).not.toBeNull()

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-settings-module="beta"]')?.click()
      await Promise.resolve()
    })
    await act(async () => { await Promise.resolve() })
    expect(document.body.querySelectorAll('.settings-hub__subnav-item').length).toBe(0)
    expect(document.body.querySelector('[data-stub="beta-settings"]')).not.toBeNull()
  })

  it('renders common settings with the data-sources components and shows disabled when not wired', async () => {
    await mount(<SettingsHubDrawer open onClose={() => undefined} />)
    expect(document.body.querySelector('.state-view[data-state="disabled"]')).not.toBeNull()
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()

    await mount(<SettingsHubDrawer commonSettings={commonSettings} open onClose={() => undefined} />)
    expect(document.body.querySelector('[data-stub="sources-settings-panel"][data-pane="sources"]')).not.toBeNull()

    await act(async () => {
      buttonByText('运行日志')?.click()
      await Promise.resolve()
    })
    expect(document.body.querySelector('[data-stub="sources-provider"] [data-stub="sync-run-section"]')).not.toBeNull()
  })

  it('模块设置请求打开某个源的配置时，切到通用数据源入口并把源 id 带给来源面板', async () => {
    await mount(<SettingsHubDrawer commonSettings={commonSettings} open onClose={() => undefined} />)
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-settings-module="alpha"]')?.click()
      await Promise.resolve()
    })
    await act(async () => { await Promise.resolve() })
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="open-source-config"]')?.click()
    })
    const panel = document.body.querySelector('[data-stub="sources-settings-panel"]')
    expect(panel).not.toBeNull()
    expect(panel?.getAttribute('data-pane')).toBe('sources')
    expect(panel?.getAttribute('data-initial-source')).toBe('cryptoetf-etf-flows')
    expect(document.body.querySelector<HTMLButtonElement>('.settings-hub__nav-item')?.getAttribute('aria-current')).toBe('page')
  })

  it('模块里有未保存改动时，跳去配置源先问是否丢弃', async () => {
    await mount(<SettingsHubDrawer commonSettings={commonSettings} open onClose={() => undefined} />)
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-settings-module="alpha"]')?.click()
      await Promise.resolve()
    })
    await act(async () => { await Promise.resolve() })
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="make-dirty"]')?.click()
    })
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="open-source-config"]')?.click()
    })
    expect(document.body.querySelector('.ant-modal-confirm')).not.toBeNull()
    expect(document.body.querySelector('[data-stub="sources-settings-panel"]')).toBeNull()
    await act(async () => {
      buttonByText('丢弃改动')?.click()
      await Promise.resolve()
    })
    expect(document.body.querySelector('[data-stub="sources-settings-panel"]')?.getAttribute('data-initial-source'))
      .toBe('cryptoetf-etf-flows')
  })

  it('shows the save bar for dirty module settings and asks before closing; clean close does not ask', async () => {
    const onClose = vi.fn()
    await mount(<SettingsHubDrawer open onClose={onClose} />)
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-settings-module="alpha"]')?.click()
      await Promise.resolve()
    })
    await act(async () => { await Promise.resolve() })
    expect(document.body.querySelector('[data-settings-savebar]')).toBeNull()
    expect(document.body.querySelector('[data-testid="make-dirty"]')).not.toBeNull()

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="make-dirty"]')?.click()
    })
    expect(document.body.querySelector('[data-settings-savebar]')).not.toBeNull()
    await act(async () => { document.body.querySelector<HTMLButtonElement>('.settings-hub__save')?.click() })
    expect(saveSpy).toHaveBeenCalledTimes(1)

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('.drawer__header-actions button')?.click()
      await Promise.resolve()
    })
    expect(document.body.querySelector('.ant-modal-confirm')).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    await act(async () => {
      buttonByText('丢弃改动')?.click()
      await Promise.resolve()
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does not ask when closing a clean drawer', async () => {
    const onClose = vi.fn()
    await mount(<SettingsHubDrawer open onClose={onClose} />)
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('.drawer__header-actions button')?.click()
      await Promise.resolve()
    })
    expect(document.body.querySelector('.ant-modal-confirm')).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('asks before switching away from dirty settings and keeps the pane until discarded', async () => {
    await mount(<SettingsHubDrawer open onClose={() => undefined} />)
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-settings-module="alpha"]')?.click()
      await Promise.resolve()
    })
    await act(async () => { await Promise.resolve() })
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="make-dirty"]')?.click()
    })
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-settings-module="beta"]')?.click()
      await Promise.resolve()
    })
    expect(document.body.querySelector('.ant-modal-confirm')).not.toBeNull()
    expect(document.body.querySelector('[data-stub="alpha-sources-settings"]')).not.toBeNull()
    expect(document.body.querySelector('[data-stub="beta-settings"]')).toBeNull()
    await act(async () => {
      buttonByText('丢弃改动')?.click()
      await Promise.resolve()
    })
    await act(async () => { await Promise.resolve() })
    expect(document.body.querySelector('[data-stub="beta-settings"]')).not.toBeNull()
  })

  it('shows a save failure notice when the pane reports one', async () => {
    await mount(<SettingsHubDrawer open onClose={() => undefined} />)
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-settings-module="alpha"]')?.click()
      await Promise.resolve()
    })
    await act(async () => { await Promise.resolve() })
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="make-dirty-failed"]')?.click()
    })
    const notice = document.body.querySelector('[data-inline-notice="danger"]')
    expect(notice?.textContent).toContain('保存失败')
  })
})
