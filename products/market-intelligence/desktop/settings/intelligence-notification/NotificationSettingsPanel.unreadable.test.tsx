// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import { clearAllWriteFailures } from './channelEventWriteFailures'
import { NotificationSettingsPanel } from './NotificationSettingsPanel'
import { intelligenceNotificationText } from './text'

/**
 * 读不到 ≠ 关：日历那一段读失败时，列表里那一行必须是「读不到」（muted），详情给错误态与真重试；
 * 不许画成「关着」，也不许留白。
 */
const text = intelligenceNotificationText['zh-CN']
const CALENDAR_EVENT_ID = 'market-intelligence.calendar.event-upcoming'

let root: Root | undefined

beforeEach(() => {
  clearAllWriteFailures()
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  Reflect.deleteProperty(window, 'platform')
  vi.restoreAllMocks()
})

function install(calendarFails: boolean, options: { deliverableChannels?: readonly unknown[]; writeFails?: boolean } = {}): void {
  const productsInvoke = vi.fn(async (_productId: string, method: string) => {
    if (String(method).includes('getNewsPushThreshold')) return { pushThreshold: 'medium' }
    if (String(method).includes('getNewsPushOutletState')) return { enabled: true }
    if (String(method).includes('getCalendarReminderSettings')) {
      if (calendarFails) throw new Error('read failed')
      return { enabled: true, leadMinutes: 60, importance: ['high'], landedFilter: 'also-matched', landedCountries: { scope: 'us', codes: [] } }
    }
    return { enabled: false }
  })
  ;(window as unknown as { platform: unknown }).platform = {
    notifications: {
      getChannelEvents: vi.fn(async () => ({})),
      setChannelEvent: vi.fn(async (eventId: string, enabled: boolean) => {
        if (options.writeFails === true) throw new Error('ipc failed')
        return { eventId, enabled }
      }),
      getDeliverySettings: vi.fn(async () => ({ toastEnabled: true, desktopEnabled: false, pushWired: true, channels: options.deliverableChannels ?? [{ deliverable: true }], lastPushFailureAt: null, lastPushFailureReason: null })),
      getSurfaceSelection: vi.fn(async () => ({ key: 'calendar-events', available: ['channel', 'toast'], selection: { channel: true, toast: true }, conflict: false })),
      setSurfaceSelection: vi.fn(async () => undefined)
    },
    products: { invoke: productsInvoke }
  }
}

async function render(): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(<ShellLanguageProvider language="zh-CN"><NotificationSettingsPanel variant="drawer" /></ShellLanguageProvider>)
  })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  return container
}

async function selectCalendar(container: HTMLElement): Promise<void> {
  const row = [...container.querySelectorAll<HTMLButtonElement>('.intelligence-provider-row')]
    .find((button) => button.textContent?.includes(text['pages.intelligence.notification.rows.calendar.title']))
  await act(async () => { row?.click(); await Promise.resolve() })
}

describe('a failed write stays a short, readable row note', () => {
  it('keeps the core sentence and never turns it into "core: reason"', async () => {
    install(false, { writeFails: true })
    const container = await render()
    const firstSwitch = container.querySelector('.config-drawer__row input[role="switch"], .config-drawer__row .ant-switch')
    await act(async () => { (firstSwitch as HTMLElement | null)?.click(); await new Promise((resolve) => setTimeout(resolve, 0)) })
    const note = container.querySelector('.intelligence-notification-form-note')
    expect(note).not.toBeNull()
    // 核心必须留：截断只允许发生在补充说明上；原因/细节要进 ⓘ，不能靠 ellipsis 吃掉唯一能懂的部分。
    expect(note?.textContent).toBe(text['pages.intelligence.notification.saveFailed'])
    expect(note?.textContent).not.toMatch(/[:：]/)
  })
})

describe('the channel-not-ready banner', () => {
  it('is a caution banner with the state sentence and a real action to the channel settings', async () => {
    install(false, { deliverableChannels: [] })
    const container = await render()
    const banner = container.querySelector('[data-inline-notice="caution"]')
    expect(banner).not.toBeNull()
    expect(banner?.textContent).toContain(text['pages.intelligence.notification.channelNotReadyState'])
    const action = [...(banner?.querySelectorAll('button') ?? [])]
      .find((button) => button.textContent === text['pages.intelligence.notification.channelNotReadyAction'])
    expect(action, '通道没配通时给一条真动作：去频道设置').toBeDefined()

    const navigations: unknown[] = []
    const listener = (event: Event): void => { navigations.push((event as CustomEvent).detail) }
    window.addEventListener('app-shell:navigate', listener)
    try {
      await act(async () => { action?.click(); await Promise.resolve() })
    } finally {
      window.removeEventListener('app-shell:navigate', listener)
    }
    expect(navigations).toEqual([{ navKey: 'settings', settingsPanelKey: 'channels' }])
  })
})

describe('an unreadable calendar settings block is never drawn as off', () => {
  it('says unreadable on its own row and offers a real retry, not an off switch', async () => {
    install(true)
    const container = await render()

    const row = container.querySelector('[data-setting-key="setting:notifications.calendar.enabled"]')
    expect(row?.textContent).toContain(text['pages.intelligence.notification.status.unreadable'])
    expect(row?.textContent).not.toContain(text['pages.intelligence.notification.status.off'])
    // 读不到时**不画开关**：一颗灰开关会被读成「关着」。
    expect(row?.querySelector('button[role="switch"]')).toBeNull()
    // 真重试：可点的按钮，不是一句话。
    expect([...(row?.querySelectorAll('button') ?? [])].length).toBeGreaterThan(0)

    // 区块标题仍要在（读不到也是一件要看见、要重试的事）；**条件与摘要不画**——
    // 条件属于那一刻读到的值，读不到就没有「已存值」可摆。
    expect(container.querySelector('.intelligence-notification-drawer')?.textContent)
      .toContain(text['pages.intelligence.notification.calendarSection'])
    expect(container.querySelector('[data-calendar-summary="true"]')).toBeNull()
  })

  it('renders the real controls of both condition blocks when their switches are on', async () => {
    install(false)
    const container = await render()
    // 三块各自套了一个定位锚点（`data-notification-section`，`focus.notifications.section` 用），
    // 所以这里按后代找，不按直接子元素——判据仍是「三块、顺序固定」，不依赖有没有包一层。
    const sections = container.querySelectorAll('.intelligence-notification-drawer .settings-section')
    expect(sections).toHaveLength(2)
    // 「舆情条件」那一整块已随三档口径退役（用户 2026-12-13）：抽屉里不再有那一节。
    expect(container.querySelector('[data-notification-section="sentiment"]')).toBeNull()
    // 日历提醒：下拉 + 复选 + 两颗测试按钮都在控件列里。
    const calendar = container.querySelector('[data-notification-section="calendar"]')
    expect(calendar?.querySelectorAll('.ant-select').length).toBeGreaterThanOrEqual(1)
    expect(calendar?.querySelectorAll('[role="group"]').length).toBeGreaterThanOrEqual(2)
    expect(calendar?.querySelectorAll('input[type="checkbox"]').length).toBeGreaterThanOrEqual(1)
    expect(calendar?.querySelectorAll('[data-test-notification]').length).toBe(2)
  })

  it('keeps the row explanation in the ⓘ, not in the row body', async () => {
    install(false)
    const container = await render()
    const row = container.querySelector('.config-drawer__row')
    const info = text['pages.intelligence.notification.rows.signalTriggered.info'] ?? ''
    expect(row?.textContent ?? '').not.toContain(info)
    const trigger = [...(row?.querySelectorAll('button') ?? [])]
      .find((button) => button.getAttribute('aria-label') === info)
    expect(trigger).toBeDefined()
  })
})
