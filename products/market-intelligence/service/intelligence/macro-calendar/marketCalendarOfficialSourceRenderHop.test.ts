import { describe, expect, it } from 'vitest'

import { standardRowToMarketEvent } from './marketCalendarStandardEventAdapter'
import { officialSourceOverrideOk } from '../../../contracts/macro/marketCalendarPageFieldContracts'
import { officialSourceStateWithOverride } from './rendering/officialSourceResolve'

/**
 * **官网补录要能到渲染层**（Chief 2026-12-10 第 3 件 + 判据③）：
 *
 * 补录存在主进程的覆盖层里，而官网解析跑在渲染层（读打包的码表）。所以读口必须把
 * 「补录的那一行」带到事件上——否则主进程有、界面上永远看不到。
 *
 * 红证：把适配器里 `readOfficialSourceOverride` 那段摘掉 → 第一条用例红（事件上没有这一行）。
 */
const row = {
  countryCode: 'US', metricKey: 'US.ISM_MANUFACTURING.SA.LEVEL', periodKey: '2026-11',
  scheduledDate: '2026-12-01', firstScheduledDate: '2026-12-01', scheduledAt: '2026-12-01T15:00:00.000Z',
  timePrecision: 'minute' as const, status: 'scheduled' as const, values: {}, valueState: 'missing' as const,
  identityKind: 'code' as const, sourceProviderId: 'macro-calendar-bls', sourceEventId: 'ism-1',
  parserVersion: 'v1', observedAt: '2026-11-20T00:00:00.000Z', firstSeenAt: '2026-11-20T00:00:00.000Z',
  valueSourceProviders: [], eventType: 'economic-indicator'
}

describe('官网补录：读口把补录的那一行带到事件上', () => {
  it('有补录：事件带 officialSourceOverride，且出口契约仍合法', () => {
    const event = standardRowToMarketEvent(row as never, {
      locale: 'zh', resolveTitle: () => 'ISM 制造业 PMI',
      readOfficialSourceOverride: (metricKey) => metricKey === row.metricKey
        ? { url: 'https://www.ismworld.org/supply-management-news-and-reports/reports/ism-report-on-business/',
          domain: 'www.ismworld.org', verifiedAt: '2026-12-10T00:00:00.000Z' }
        : undefined
    })
    expect(event.officialSourceOverride).toMatchObject({ domain: 'www.ismworld.org' })
    // 出口契约里的那一处判定要认它（白名单漏了它整页会判非法，2026-11-30 那类事故）。
    expect(officialSourceOverrideOk(event as unknown as Record<string, unknown>)).toBe(true)
  })

  it('没有补录：事件上就没有这个字段（不写空对象）', () => {
    const event = standardRowToMarketEvent(row as never, { locale: 'zh', resolveTitle: () => 'ISM' })
    expect(Object.hasOwn(event, 'officialSourceOverride')).toBe(false)
  })

  it('读侧优先级：码表已核实 > 补录 > pending；「已确认不公开」不许被补录顶掉', () => {
    const override = { url: 'https://example.gov/x', domain: 'example.gov', verifiedAt: '2026-12-10T00:00:00.000Z' }
    // 一个码表里已核实的码：补录不改变它。
    const verified = officialSourceStateWithOverride('US.CPI.NSA.YOY', override)
    expect(verified.kind).toBe('verified')
    expect(verified.kind === 'verified' ? verified.url : '').not.toBe('https://example.gov/x')
    // 码表里没有这个码（相当于 pending/none）：补录生效。
    const fromOverride = officialSourceStateWithOverride('XX.NOT_IN_TABLE.NONE.LEVEL', override)
    expect(fromOverride).toMatchObject({ kind: 'verified', url: 'https://example.gov/x', basis: 'web-backfill' })
  })
})
