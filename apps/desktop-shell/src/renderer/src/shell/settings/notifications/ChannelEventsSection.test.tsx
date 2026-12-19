// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { NotificationEventCatalogEntry } from '@platform/notifications/contracts/notificationEventCatalog'

import { ChannelEventsSection } from './ChannelEventsSection'
import { clearAllChannelEventWriteFailures } from './channelEventWriteFailures'
import { notificationSettingsText } from './notificationSettingsText'
import type { NotificationSettingsClient } from './useNotificationSettingsData'

const text = notificationSettingsText['zh-CN']

function entry(over: Partial<NotificationEventCatalogEntry> & { id: string }): NotificationEventCatalogEntry {
  return {
    productId: 'platform',
    titleKey: `notification.event.${over.id}.title`,
    reasonKey: `notification.event.${over.id}.reason`,
    requiresUserAction: false,
    category: 'reminder',
    requestedDisruptionLevels: ['channel'],
    dedupeUnit: 'occurrence',
    approvedDisruptionLevels: ['center', 'channel'],
    approvedBypassQuietHours: false,
    ...over
  } as NotificationEventCatalogEntry
}

const PHONE_ONLY = entry({ id: 'platform.notification.self-test', approvedDisruptionLevels: ['center', 'channel'] })
const CENTER_ONLY = entry({ id: 'platform.job.failed-terminal', approvedDisruptionLevels: ['center'] })

function client(over: Partial<NotificationSettingsClient> = {}): NotificationSettingsClient {
  return {
    listEventCatalog: async () => [PHONE_ONLY, CENTER_ONLY],
    getChannelEvents: async () => ({}),
    setChannelEvent: async () => ({}),
    getDeliverySettings: async () => ({
      toastEnabled: true,
      desktopEnabled: true,
      pushWired: true,
      channels: [{ deliverable: true }]
    }),
    ...over
  }
}

let root: Root | undefined

beforeEach(() => {
  clearAllChannelEventWriteFailures()
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  clearAllChannelEventWriteFailures()
})

async function mount(settings: NotificationSettingsClient): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(
      createElement(ChannelEventsSection, {
        client: settings,
        language: 'zh-CN',
        text,
        delivery: { pushWired: true, channels: [{ deliverable: true }] }
      })
    )
  })
  await act(async () => {
    await Promise.resolve()
  })
  return container
}

describe('the event-level push switches', () => {
  it('lists only events approved for channel, defaulting to on', async () => {
    const container = await mount(client())
    const rows = [...container.querySelectorAll<HTMLElement>('[data-channel-event]')]
    expect(rows.map((row) => row.getAttribute('data-channel-event'))).toEqual([PHONE_ONLY.id])
    // 行名来自平台事件文案表：不是键名、不是内部 id。
    expect(rows[0]?.textContent).toContain('通知链路自检')
    expect(container.querySelector(`[data-channel-event-switch="${PHONE_ONLY.id}"]`)?.getAttribute('aria-checked')).toBe('true')
    expect(container.querySelector(`[data-channel-event="${CENTER_ONLY.id}"]`)).toBeNull()
  })

  it('writes through setChannelEvent and reflects a platform false value', async () => {
    const setChannelEvent = vi.fn(async () => ({}))
    const container = await mount(client({
      getChannelEvents: async () => ({ [PHONE_ONLY.id]: false }),
      setChannelEvent
    }))
    const toggle = container.querySelector<HTMLElement>(`[data-channel-event-switch="${PHONE_ONLY.id}"]`)!
    expect(toggle.getAttribute('aria-checked')).toBe('false')

    await act(async () => {
      toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => { await Promise.resolve() })
    expect(setChannelEvent).toHaveBeenCalledWith(PHONE_ONLY.id, true)
    expect(toggle.getAttribute('aria-checked')).toBe('true')
  })

  it('keeps the reader choice after a failed write and says so on that row', async () => {
    const container = await mount(client({
      setChannelEvent: async () => Promise.reject(new Error('write-failed'))
    }))
    const toggle = container.querySelector<HTMLElement>(`[data-channel-event-switch="${PHONE_ONLY.id}"]`)!

    await act(async () => {
      toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => { await Promise.resolve() })

    // 读者按的是关就是关：写失败不回退，只在那一行说没保存上。
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(container.querySelector('[role="status"]')?.textContent).toBe(text.writeFailed)
    expect(container.textContent).not.toContain('write-failed')
  })

  it('clears the failure once the platform value matches what the reader asked for', async () => {
    const failed = await mount(client({
      setChannelEvent: async () => Promise.reject(new Error('write-failed'))
    }))
    const toggle = failed.querySelector<HTMLElement>(`[data-channel-event-switch="${PHONE_ONLY.id}"]`)!
    await act(async () => {
      toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => { await Promise.resolve() })
    expect(failed.querySelector('[role="status"]')?.textContent).toBe(text.writeFailed)

    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()

    const remounted = await mount(client({ getChannelEvents: async () => ({ [PHONE_ONLY.id]: false }) }))
    expect(remounted.querySelector(`[data-channel-event-switch="${PHONE_ONLY.id}"]`)?.getAttribute('aria-checked')).toBe('false')
    expect(remounted.querySelector('[role="status"]')).toBeNull()
  })

  it('keeps the reader choice and the failure when the platform value still differs', async () => {
    const failed = await mount(client({
      setChannelEvent: async () => Promise.reject(new Error('write-failed'))
    }))
    const toggle = failed.querySelector<HTMLElement>(`[data-channel-event-switch="${PHONE_ONLY.id}"]`)!
    await act(async () => {
      toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => { await Promise.resolve() })

    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()

    const remounted = await mount(client({ getChannelEvents: async () => ({ [PHONE_ONLY.id]: true }) }))
    expect(remounted.querySelector(`[data-channel-event-switch="${PHONE_ONLY.id}"]`)?.getAttribute('aria-checked')).toBe('false')
    expect(remounted.querySelector('[role="status"]')?.textContent).toBe(text.writeFailed)
  })

  it('warns when no channel is deliverable but keeps the switches usable', async () => {
    const wrapper = document.createElement('div')
    document.body.append(wrapper)
    root = createRoot(wrapper)
    await act(async () => {
      root!.render(
        createElement(ChannelEventsSection, {
          client: client(),
          language: 'zh-CN',
          text,
          delivery: { pushWired: false, channels: [] }
        })
      )
    })
    await act(async () => { await Promise.resolve() })
    expect(wrapper.querySelector('[data-inline-notice="caution"]')?.textContent).toBe(text.channelEventsNotReady)
    const toggle = wrapper.querySelector<HTMLElement>(`[data-channel-event-switch="${PHONE_ONLY.id}"]`)
    expect(toggle).not.toBeNull()
    expect(toggle?.hasAttribute('disabled')).toBe(false)
  })

  it('renders nothing when an older bridge has no catalog methods', async () => {
    const container = await mount(client({
      listEventCatalog: undefined,
      getChannelEvents: undefined
    }))
    expect(container.querySelector('[data-channel-event]')).toBeNull()
    expect(container.textContent).toBe('')
  })
})
