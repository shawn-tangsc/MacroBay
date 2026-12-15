// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ConfigProvider } from 'antd'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { WINDOW_ANTD_BUTTON_CONFIG } from '@platform/ui/theme/windowAntdTheme'
import { productText } from '../../../shared/i18n/productText'
import { MarketCalendarInspector } from './MarketCalendarEvents'
import type { CalendarInterpretationClient } from './CalendarEventInterpretation'

/**
 * **用户实际看的那一面**（Chief 2026-12-13）：日历里点事件/当天事件列表打开的是
 * `MarketCalendarInspector`，不是 `EconomicCalendarEventDetail`。`833f4520a` 只挂了抽屉那一面，
 * 所以「AI 解读 · 未生成」那一行用户刷新了也看不到。
 *
 * 这里钉四件事：① 无稿时行出现且动作可点（不挂 → 红）；② 点击只调一次生成；
 * ③ 失败态同一颗按钮重试；④ 已出稿行仍在、正文只一份；`not-applicable` 整行不出现。
 * 两个面用的是**同一个组件、同一套文案键**，所以这里断言的句子与抽屉那一面逐字相同。
 */
const text = productText['zh-CN'].pages.intelligence.portal.calendar
const scoped = (node: React.ReactElement): React.ReactElement => (
  <ConfigProvider button={WINDOW_ANTD_BUTTON_CONFIG}>
    <ShellTimeZoneProvider timeZone="UTC">{node}</ShellTimeZoneProvider>
  </ConfigProvider>
)
const readyView = { state: 'ready' as const, text: '美国 11 月 CPI 同比 3.3%。', generatedAt: '2026-12-12T16:00:00.000Z', evidenceScope: ['event', 'actual'] }

const event = { eventKey: '00000000-0000-4000-8000-000000000003', title: '实际时薪 月率', countryCode: 'US',
  eventType: 'economic-indicator' as const, importance: 'high' as const, scheduledAt: '2026-12-10T13:30:00.000Z',
  eventNameKey: 'US.REAL_AHE.NONE.MOM', periodKey: '2026-11',
  consensus: null, providerPrevious: { displayValue: '0%' }, providerActual: { displayValue: '0.3%' },
  source: 'Narwhal' as const, sourceObservedAt: '2026-12-10T13:31:00.000Z', coverage: 'observed-unverified' as const }

function fakeClient(read: () => unknown, request?: () => unknown) {
  const readFn = vi.fn(async () => read() as never)
  const requestFn = vi.fn(async () => (request?.() ?? { state: 'not-applicable' }) as never)
  return { client: { readEventInterpretation: readFn, requestEventInterpretation: requestFn } as CalendarInterpretationClient, readFn, requestFn }
}

async function render(client: CalendarInterpretationClient): Promise<HTMLElement> {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(scoped(
    <MarketCalendarInspector event={event} text={text} interpretationClient={client} />
  )))
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  ;(host as unknown as { unmount: () => Promise<void> }).unmount = async () => { await act(async () => root.unmount()) }
  return host
}
const statusOf = (host: HTMLElement): string | null =>
  host.querySelector('[data-calendar-interpretation-row] .mi-calendar-value strong')?.textContent ?? null
const actionOf = (host: HTMLElement): HTMLButtonElement | null =>
  host.querySelector<HTMLButtonElement>('[data-calendar-interpretation-row] button')

it('① 无稿：这一面也出现「AI 解读 · 未生成」+ 行尾按钮（不挂 → 整行不出现）', async () => {
  const fake = fakeClient(() => ({ state: 'absent' }))
  const host = await render(fake.client)
  expect(host.querySelector('[data-calendar-interpretation-row]')).not.toBeNull()
  expect(host.querySelector('[data-calendar-interpretation-row] span')?.textContent).toBe(text.interpretation.title)
  expect(statusOf(host)).toBe(text.interpretation.status.absent)
  expect(actionOf(host)?.disabled).toBe(false)
  expect(fake.requestFn).not.toHaveBeenCalled()
})

it('② 点击 → 调一次 requestEventInterpretation（同一事件、同一 locale）', async () => {
  const fake = fakeClient(() => ({ state: 'absent' }), () => readyView)
  const host = await render(fake.client)
  await act(async () => { actionOf(host)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((r) => setTimeout(r, 0)) })
  expect(fake.requestFn).toHaveBeenCalledTimes(1)
  expect(fake.requestFn).toHaveBeenCalledWith({ eventKey: event.eventKey, locale: 'zh-CN' })
  expect(statusOf(host)).toBe(text.interpretation.status.readyVersion.replace('{version}', '1'))
})

it('③ 失败态：同一颗按钮重试，句子是模型侧人话', async () => {
  const fake = fakeClient(() => ({ state: 'failed', failureCode: 'provider-error' }), () => readyView)
  const host = await render(fake.client)
  expect(statusOf(host)).toBe(text.interpretation.failure['provider-error'])
  const buttons = [...host.querySelectorAll('[data-calendar-interpretation-row] button')]
  expect(buttons).toHaveLength(1)
  await act(async () => { buttons[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((r) => setTimeout(r, 0)) })
  expect(fake.requestFn).toHaveBeenCalledTimes(1)
  expect(statusOf(host)).toBe(text.interpretation.status.readyVersion.replace('{version}', '1'))
})

it('④ 已出稿：行仍在、正文只一份；not-applicable 整行不出现', async () => {
  const ready = await render(fakeClient(() => readyView).client)
  expect(ready.querySelector('[data-calendar-interpretation-row]')).not.toBeNull()
  expect(statusOf(ready)).toBe(text.interpretation.status.readyVersion.replace('{version}', '1'))
  expect(ready.querySelectorAll('[data-interpretation-text]')).toHaveLength(1)

  const notApplicable = await render(fakeClient(() => ({ state: 'not-applicable' })).client)
  expect(notApplicable.querySelector('[data-calendar-interpretation-row]')).toBeNull()
})
