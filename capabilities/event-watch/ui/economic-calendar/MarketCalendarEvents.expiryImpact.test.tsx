// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import type { MarketCalendarOptionsExpiry } from '@capabilities/event-watch/browser'
import calendarPortalText from './calendarPortalText.json'
import { MarketCalendarInspector } from '../economic-calendarTestWrappers'

/**
 * 期权到期固定解读在选中事件详情里可见（用户 2026-12-26 同意）：
 * 走选中事件入口时月读带进来的 `optionsExpiry` 必须接到到期事件详情，固定解读块随之出现。
 */

const scoped = (node: React.ReactElement): React.ReactElement => <ShellTimeZoneProvider timeZone="UTC">{node}</ShellTimeZoneProvider>
const text = calendarPortalText['zh-CN']

const leg = { notionalUsd: 100, callShare: 0.5, putShare: 0.5 }
const seriesRow = (period: string) => ({
  period, scheduledAt: '2026-12-18T08:00:00.000Z', state: 'available' as const,
  notionalUsd: 100, callShare: 0.5, putShare: 0.5, btc: leg, eth: leg
})
const entry: MarketCalendarOptionsExpiry = {
  day: '2026-12-18',
  state: 'available',
  snapshotAt: '2026-12-18T07:00:00.000Z',
  btc: leg,
  eth: leg,
  totalNotionalUsd: 300,
  series: [seriesRow('week'), seriesRow('month'), seriesRow('quarter')]
}

const base = {
  eventKey: '00000000-0000-4000-8000-0000000000f1', title: 'BTC/ETH 期权月度到期 · 季度大到期', countryCode: 'GLB',
  eventType: 'financial-event' as const, eventNameKey: 'evt.options-expiry', scheduledAt: '2026-12-18T08:00:00.000Z',
  consensus: null, providerPrevious: null, providerActual: null,
  source: 'unspecified' as const, sourceObservedAt: '2026-12-18T00:00:00.000Z', coverage: 'observed-unverified' as const
}

it('选中事件详情带月读期权规模时，到期事件出最高档固定解读', async () => {
  const host = document.createElement('div'); const root = createRoot(host)
  try {
    await act(async () => root.render(scoped(
      <MarketCalendarInspector event={base} text={text} optionsExpiry={[entry]} />)))
    const impact = host.querySelector('[data-day-expiry-impact="quarterly"]')
    expect(impact?.textContent).toContain(text.optionsExpiry.impact.quarterly)
    expect(impact?.textContent).toContain(text.optionsExpiry.impact.title)
  } finally { await act(async () => root.unmount()) }
})
