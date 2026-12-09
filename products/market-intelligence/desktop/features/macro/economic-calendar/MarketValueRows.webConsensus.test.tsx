// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { productText } from '../../../shared/i18n/productText'
import { MarketValueRows } from './MarketValueRows'

/**
 * **共识回补的展示**（Chief 契约 §2.5，用户 2026-12-10）：
 * ① 网上共识标「网上共识 · 域名」（不是笼统的「网上回补」——那是给实际值用的说法）；
 * ② 同一格上已有共识、又抓到一个不同的数 → 并列标「两源不一致」，数在 ⓘ 里，不替读者选；
 * ③ 只有共识这一格这么标，实际值仍是「网上回补 · 域名」。
 *
 * 红证：把 `webBackfillAlternates` 从事件上摘掉 → ②红；把共识那行换回笼统标签 → ①红。
 */
const text = productText['zh-CN'].pages.intelligence.portal.calendar
const scoped = (node: React.ReactElement): React.ReactElement => <ShellTimeZoneProvider timeZone="UTC">{node}</ShellTimeZoneProvider>

function event(overrides: Record<string, unknown> = {}): MarketCalendarEvent {
  return {
    eventKey: '00000000-0000-4000-8000-0000000000b2', title: '美国 CPI 年率', countryCode: 'US',
    eventType: 'economic-indicator', importance: 'high', scheduledAt: '2026-12-10T13:30:00.000Z',
    consensus: { displayValue: '3.0%' }, providerPrevious: { displayValue: '2.9%' }, providerActual: null,
    source: 'Narwhal', sourceObservedAt: '2026-12-09T00:00:00.000Z', coverage: 'observed-unverified',
    eventNameKey: 'US.CPI.NSA.YOY', periodKey: '2026-11',
    valueSources: { consensus: 'web-backfill' },
    webBackfill: { consensus: { domain: 'www.investing.com', sourceUrl: 'https://www.investing.com/x', fetchedAt: '2026-12-09T12:00:00.000Z' } },
    ...overrides
  } as MarketCalendarEvent
}

async function mount(node: React.ReactElement): Promise<{ host: HTMLElement; root: ReturnType<typeof createRoot> }> {
  document.body.innerHTML = ''
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(scoped(node)))
  return { host, root }
}

it('网上共识标「网上共识 · 域名」，并列出另一个数与它的域名', async () => {
  const { host, root } = await mount(<MarketValueRows event={event({
    webBackfillAlternates: [{ value: '3.2%', domain: 'tradingeconomics.com', sourceUrl: 'https://tradingeconomics.com/x',
      fetchedAt: '2026-12-09T13:00:00.000Z' }]
  })} text={text} />)
  try {
    const consensus = host.querySelector('[data-market-value="consensus"]')
    expect(consensus?.textContent).toContain(text.details.valueEdit.webConsensus.replace('{domain}', 'www.investing.com'))
    // 不是给实际值用的那句笼统说法。
    expect(consensus?.textContent).not.toContain(text.details.valueEdit.webBackfill.replace('{domain}', 'www.investing.com'))
    expect(consensus?.textContent).toContain(text.details.valueEdit.webConsensusConflict)
    expect(consensus?.querySelector('[data-web-consensus-conflict="1"]')).not.toBeNull()
  } finally { await act(async () => root.unmount()) }
})

it('没有并列时不标「两源不一致」：一条事实抓两次不算冲突', async () => {
  const { host, root } = await mount(<MarketValueRows event={event()} text={text} />)
  try {
    expect(host.querySelector('[data-web-consensus-conflict]')).toBeNull()
    expect(host.textContent).not.toContain(text.details.valueEdit.webConsensusConflict)
  } finally { await act(async () => root.unmount()) }
})
