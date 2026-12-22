// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { APP_NAVIGATE_EVENT } from '@platform/workspace/navigation/navigationRequest'

import { platformText } from '../../i18n/platformText'

import { NotificationCenterDrawer } from './NotificationCenterDrawer'
import {
  openNotificationCenterSettings,
  openProductSettingsDrawer,
  resolveNotificationCenterSettingsEntry
} from './notificationCenterSettingsEntry'

/**
 * 通知中心那颗「去设置」现在恒定指向平台通知设置页（`navKey: 'settings'`、
 * `settingsPanelKey: 'notifications'`），不再依赖产品设置抽屉声明。
 */
const labels = platformText['zh-CN'].notifications

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

async function mountDrawer(detail: Parameters<typeof NotificationCenterDrawer>[0]): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(createElement(NotificationCenterDrawer, detail))
  })
  return container
}

const source = {
  list: async () => ({ items: [] }),
  unread: async () => ({ unread: 0, version: 1 }),
  markAllRead: async () => ({ unread: 0, version: 1 }),
  deleteRead: async () => ({ deleted: 0 }),
  markRead: async (id: string) => ({ id }),
  onChanged: () => () => undefined
} as unknown as Parameters<typeof NotificationCenterDrawer>[0]['source']

describe('the notification centre settings entry points at the platform notification settings page', () => {
  it('resolves to the platform notification settings panel, not a product drawer', () => {
    expect(resolveNotificationCenterSettingsEntry()).toEqual({
      navKey: 'settings',
      settingsPanelKey: 'notifications'
    })
  })

  it('renders exactly one entry and opens the platform settings page with one navigation', async () => {
    const entry = resolveNotificationCenterSettingsEntry()
    const onOpenSettings = vi.fn()
    const container = await mountDrawer({
      open: true,
      onClose: () => undefined,
      labels,
      onOpenDeeplink: () => undefined,
      onOpenExternal: async () => undefined,
      source,
      settingsEntry: entry,
      onOpenSettings
    })

    const button = document.querySelector<HTMLButtonElement>('[data-notification-open-settings]')
    expect(document.querySelectorAll('[data-notification-open-settings]')).toHaveLength(1)
    expect(button?.textContent).toBe(labels.centerOpenSettings)

    await act(async () => { button?.click() })
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
    expect(onOpenSettings).toHaveBeenCalledWith(entry)

    const details: Array<Record<string, unknown>> = []
    const listener = ((event: CustomEvent) => { details.push(event.detail as Record<string, unknown>) }) as EventListener
    window.addEventListener(APP_NAVIGATE_EVENT, listener)
    openNotificationCenterSettings(entry)
    window.removeEventListener(APP_NAVIGATE_EVENT, listener)

    expect(details).toEqual([{ navKey: 'settings', settingsPanelKey: 'notifications' }])
  })

  it('keeps product deeplink drawer landings separate from the notification settings button', () => {
    const details: Array<Record<string, unknown>> = []
    const listener = ((event: CustomEvent) => { details.push(event.detail as Record<string, unknown>) }) as EventListener
    window.addEventListener(APP_NAVIGATE_EVENT, listener)
    openProductSettingsDrawer({
      productId: 'sample-product',
      menuId: 'notifications',
      routePath: '/sample-product/home'
    })
    window.removeEventListener(APP_NAVIGATE_EVENT, listener)

    expect(details).toEqual([
      { navKey: '/sample-product/home', settingsDrawer: { productId: 'sample-product', menuId: 'notifications' } }
    ])
  })
})
