// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import calendarPortalText from './calendarPortalText.json'

/** 显示时区由窗口级 provider 提供；固定 UTC，断言才与宿主时区无关。 */
const scoped = (node: React.ReactElement): React.ReactElement => <ShellTimeZoneProvider timeZone="UTC">{node}</ShellTimeZoneProvider>
const text = calendarPortalText['zh-CN']

/**
 * **发布时刻在来源正文里也能改**（用户 2026-12-10「这个发布时间要支持修改」）。
 *
 * 读者点的是情报页月历下方那一天里的「议息会议」——`US.FOMC.<日期>` 这种日期型会期行在官方读口
 * 里没有行，抽屉打开的是来源正文（`MarketCalendarEvents`），而那一块以前只有一行静态时刻：
 * 没有时刻可编辑，也没有一句「官方未公布具体时间」。日期型的 `00:00Z` 还会被换算成 08:00 印出来。
 *
 * 红证（每条都跑过）：把 `date-only` 那一档去掉 → ①印出 `08:00`；把共享行换回静态 `<div>` →
 * ①③ 红（没有 `[data-release-time-row]`、没有铅笔）。
 */
const sessionEvent = {
  eventKey: '11111111-2222-4333-8444-555555555555', title: '议息会议', countryCode: 'US', countryName: '美国',
  eventType: 'central-bank-activity' as const, importance: 'high' as const,
  // 源只给了日期：标准表里补出来的是 00:00Z（换成北京时间就是 08:00，那不是发布时刻）。
  scheduledAt: '2026-12-09T00:00:00.000Z', timePrecision: 'date' as const,
  consensus: null, providerPrevious: null, providerActual: null,
  source: 'Narwhal' as const, sourceObservedAt: '2026-12-01T00:00:00.000Z', coverage: 'observed-unverified' as const
}

it('日期型会期行：写着「官方未公布具体时间」，一位钟点都不印，并且给得出铅笔', async () => {
  const { MarketCalendarInspector } = await import('../economic-calendarTestWrappers')
  const host = document.createElement('div'); const root = createRoot(host)
  try {
    await act(async () => root.render(scoped(<MarketCalendarInspector event={sessionEvent as never} text={text}
      releaseTimeClient={{ setReleaseTime: vi.fn(), clearReleaseTime: vi.fn() }} onReleaseTimeChanged={() => undefined} />)))
    const row = host.querySelector('[data-release-time-row]')
    expect(row).not.toBeNull()
    expect(row?.getAttribute('data-release-time-row')).toBe('date-only')
    // 日期是事实、时刻不是：日期照写，钟点一个都不许出现（08:00 就是那个被补出来的时刻）。
    expect(row?.textContent).toContain('2026-12-09')
    expect(row?.textContent).toContain(text.details.scheduledDateOnly)
    expect(row?.textContent).not.toContain('08:00')
    expect(row?.textContent).not.toContain('00:00')
    // 可写：有键、还没有实际值 → 铅笔在（判据 `canEditReleaseTime`）。
    expect(row?.querySelector(`button[aria-label="${text.details.editTime.label}"]`)).not.toBeNull()
  } finally { await act(async () => root.unmount()) }
})

it('已经发布过的行：时刻是历史，只读，不给铅笔', async () => {
  const { MarketCalendarInspector } = await import('../economic-calendarTestWrappers')
  const host = document.createElement('div'); const root = createRoot(host)
  try {
    await act(async () => root.render(scoped(<MarketCalendarInspector event={{ ...sessionEvent, providerActual: { displayValue: '5.25%' } } as never}
      text={text} releaseTimeClient={{ setReleaseTime: vi.fn(), clearReleaseTime: vi.fn() }} onReleaseTimeChanged={() => undefined} />)))
    const row = host.querySelector('[data-release-time-row]')
    expect(row?.querySelector('[data-release-time-fixed="true"]')).not.toBeNull()
    expect(row?.querySelector('button[aria-label]')).toBeNull()
  } finally { await act(async () => root.unmount()) }
})

it('读者改过的时刻：显示新时刻并标「已编辑」，可以恢复', async () => {
  const { MarketCalendarInspector } = await import('../economic-calendarTestWrappers')
  const host = document.createElement('div'); const root = createRoot(host)
  try {
    await act(async () => root.render(scoped(<MarketCalendarInspector
      event={{ ...sessionEvent, scheduledAt: '2026-12-10T03:00:00.000Z', timePrecision: 'minute', releaseTimeSource: 'user-edited' } as never}
      text={text} releaseTimeClient={{ setReleaseTime: vi.fn(), clearReleaseTime: vi.fn() }} onReleaseTimeChanged={() => undefined} />)))
    const row = host.querySelector('[data-release-time-row]')
    expect(row?.getAttribute('data-release-time-row')).toBe('user-edited')
    expect(row?.textContent).toContain('2026-12-10')
    expect(row?.textContent).toContain('03:00')
    expect(row?.textContent).toContain(text.details.editedTime)
    expect(row?.querySelector(`button[aria-label="${text.details.editTime.restore}"]`)).not.toBeNull()
  } finally { await act(async () => root.unmount()) }
})

it('没有键就不给铅笔：假控件比不给更坏', async () => {
  const { canEditReleaseTime } = await import('../economic-calendarTestWrappers')
  expect(canEditReleaseTime({ eventKey: undefined, released: false })).toBe(false)
  expect(canEditReleaseTime({ eventKey: '', released: false })).toBe(false)
  expect(canEditReleaseTime({ eventKey: 'k', released: true })).toBe(false)
  expect(canEditReleaseTime({ eventKey: 'k', released: false })).toBe(true)
})
