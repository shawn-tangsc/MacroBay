// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import calendarPortalText from './calendarPortalText.json'
import { MarketCalendarInspector } from '../economic-calendarTestWrappers'

/**
 * 结构日固定解读在事件详情里可见（用户 2026-12-26 定）：
 * - 结构日事件 → 出机制文案，不写方向判断、不带倍数与样本；
 * - 非结构日事件 → 不出这一块（不占空行）。
 */

const scoped = (node: React.ReactElement): React.ReactElement => <ShellTimeZoneProvider timeZone="UTC">{node}</ShellTimeZoneProvider>
const text = calendarPortalText['zh-CN']

const base = {
  eventKey: '00000000-0000-4000-8000-0000000000e1', title: '四巫日', countryCode: 'GLB',
  eventType: 'financial-event' as const, scheduledAt: '2026-12-18T00:00:00.000Z',
  consensus: null, providerPrevious: null, providerActual: null,
  source: 'unspecified' as const, sourceObservedAt: '2026-12-18T00:00:00.000Z', coverage: 'observed-unverified' as const
}

it('结构日事件详情出机制文案，且不含方向中性/不决定方向/影响大小', async () => {
  const host = document.createElement('div'); const root = createRoot(host)
  try {
    await act(async () => root.render(scoped(<MarketCalendarInspector event={{ ...base, eventNameKey: 'evt.quad-witching' }} text={text} />)))
    const block = host.querySelector('[data-structure-impact="market.quad-witching"]')
    expect(block?.textContent).toBe(`${text.marketStructure.impact.title}${text.marketStructure.impact.quadWitching}`)
    for (const forbidden of ['方向中性', '不决定方向', '影响大', '影响小']) {
      expect(block?.textContent ?? '').not.toContain(forbidden)
    }
  } finally { await act(async () => root.unmount()) }
})

it('非结构日事件不出结构日解读块', async () => {
  const host = document.createElement('div'); const root = createRoot(host)
  try {
    await act(async () => root.render(scoped(<MarketCalendarInspector event={{ ...base, eventNameKey: 'evt.black-friday' }} text={text} />)))
    expect(host.querySelector('[data-structure-impact]')).toBeNull()
  } finally { await act(async () => root.unmount()) }
})
