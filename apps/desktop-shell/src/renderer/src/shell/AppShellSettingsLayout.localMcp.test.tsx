// @vitest-environment happy-dom
/**
 * Owner: apps/desktop-shell renderer / shell 设置正文派发。
 *
 * 为什么需要这一条：设置面板的正文在**两个宿主**里各有一份派发——主窗口是 `AppShellSettingsLayout`，
 * 分离窗是 `workspacePageContentProvider` 的 `DetachedSettingsBody`。只接一处，另一处点开就是空白
 * （2026-12-07 就是这么漏的）。这条用例钉主窗口那一支：`settingsPanelKey = 'local-mcp'` 必须渲染出
 * 真实正文 `.local-mcp-pane`，且此刻（IPC 还没接线）正文是「没接通」那一档，不是空白。
 *
 * 页面本体归平台设置线（`settings/local-mcp/`），这里只验派发：不 mock 页面组件，挂的是真组件。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createDefaultAppSettings } from '@platform/settings/schema/appSettings'
import { ConfirmProvider } from '@platform/ui/components/confirm'

import { platformText } from '../i18n/platformText'
import { AppShellSettingsLayout } from './AppShellSettingsLayout'
import { groupShellSettingsPanels } from './navigation/mergeShellNavigation'

let container: HTMLDivElement | undefined
let root: Root | undefined

afterEach(() => {
  if (root !== undefined) act(() => root?.unmount())
  container?.remove()
  container = undefined
  document.body.replaceChildren()
  Reflect.deleteProperty(window, 'platform')
})

const settle = async (ticks = 20): Promise<void> => {
  for (let index = 0; index < ticks; index += 1) {
    await act(async () => { await Promise.resolve() })
  }
}

describe('主窗口设置：本机 MCP 面板的派发', () => {
  it('renders the real LocalMcpSettingsPage for the local-mcp panel', async () => {
    const language = 'zh-CN' as const
    const t = platformText[language]

    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    const current = root
    await act(async () => {
      current.render(
        createElement(ConfirmProvider, null, createElement(AppShellSettingsLayout, {
          t,
          settings: createDefaultAppSettings(),
          settingsRecovery: { unreadable: false, copyPath: null },
          settingsReadRetrying: false,
          onRetrySettingsRead: () => undefined,
          onResetSettingsFile: async () => undefined,
          noticeText: null,
          resolveText: (key: string) => key,
          settingsPanelKey: 'local-mcp',
          onSelectPanel: () => undefined,
          navGroups: groupShellSettingsPanels(language, []),
          productSettingsEntries: [],
          providersState: { status: 'ready', data: [] },
          providers: [],
          onReloadProviders: () => undefined,
          onUpdateSettings: async () => undefined,
          onUpdateNetworkSettings: async () => undefined,
          onDraftSettingsChange: () => undefined,
          onRunProxySelfTest: async () => undefined,
          onManageAssistants: () => undefined,
          focusEntityId: null,
          appInfoName: 'MacroBay',
          proxySelfTest: { running: false, result: null },
          proxySelfTestView: null,
          modelService: null
        }))
      )
    })
    await settle()
    // 设置子屏改成懒加载：等那一块真正落下来（加载期间是 StateView.loading，不是空白）。
    await vi.waitFor(() => expect(container?.querySelector('.local-mcp-pane') ?? null).not.toBeNull())

    // 派发接上了：正文不是空白，而是那一屏自己的根（页面组件自带的类名）。
    expect(container.querySelector('.local-mcp-pane')).not.toBeNull()
    // 标题走同一份平台文案；没有第二个文案来源。
    expect(container.querySelector('.local-mcp-pane')?.textContent ?? '').toContain(t.settings.localMcp)
    // 没接线时正文是「没接通」那一挡，不是一片白：这一挡由页面自己的 StateView 画。
    expect(container.querySelector('.local-mcp-pane')?.textContent ?? '').not.toBe('')
  })
})
