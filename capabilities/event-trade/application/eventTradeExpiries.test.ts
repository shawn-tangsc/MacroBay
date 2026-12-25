import { afterEach, describe, expect, it } from 'vitest'

import type { MarketCalendarPage } from '@capabilities/event-watch/browser'
import { queryEventTradeExpiries } from './eventTradeExpiries'
import { configureEventWatchReleaseRead } from './macroReleases'

const AS_OF = '2026-12-26T01:00:00.000Z'

function page(month: string, optionsExpiry: readonly Record<string, unknown>[] | undefined): MarketCalendarPage {
  return {
    state: 'available', month, locale: 'zh', asOf: AS_OF, events: [], sources: [],
    ...(optionsExpiry === undefined ? {} : { optionsExpiry })
  } as never
}

const at = (iso: string) => ({ scheduledAt: iso, state: 'available', notionalUsd: 1, btc: { notionalUsd: 1 }, eth: { notionalUsd: 0 } })

afterEach(() => {
  configureEventWatchReleaseRead(undefined)
})

describe('辰龙 · 月度/季度到期日程读口', () => {
  it('只留 month 档、按查询窗口过滤；3/6/9/12 月是季度大到期，其余是月度到期', () => {
    configureEventWatchReleaseRead({
      queryMarketCalendarMonth: (input) => {
        const month = (input as { month: string }).month
        if (month === '2026-12') {
          return page(month, [
            {
              day: '2026-12-25', state: 'available',
              series: [
                { period: 'day', ...at('2026-12-25T08:00:00.000Z') },
                { period: 'week', ...at('2026-12-25T08:00:00.000Z') },
                { period: 'month', ...at('2026-12-25T08:00:00.000Z') }
              ]
            }
          ])
        }
        const day = month === '2027-01' ? '2027-01-29' : month === '2027-02' ? '2027-02-26' : '2027-03-26'
        return page(month, [
          { day, state: 'available', series: [{ period: 'month', ...at(`${day}T08:00:00.000Z`) }] }
        ])
      }
    })
    const view = queryEventTradeExpiries({
      from: '2026-12-20T00:00:00.000Z', to: '2027-03-31T00:00:00.000Z', asOf: AS_OF
    })
    expect(view.state).toBe('available')
    if (view.state !== 'available') return
    expect(view.items).toEqual([
      { day: '2026-12-25', at: '2026-12-25T08:00:00.000Z', kind: 'quarterly' },
      { day: '2027-01-29', at: '2027-01-29T08:00:00.000Z', kind: 'monthly' },
      { day: '2027-02-26', at: '2027-02-26T08:00:00.000Z', kind: 'monthly' },
      { day: '2027-03-26', at: '2027-03-26T08:00:00.000Z', kind: 'quarterly' }
    ])
  })

  it('窗口外到期不返回；页不可用或该月没有可读到期档一律 unavailable（不当空）', () => {
    configureEventWatchReleaseRead({
      queryMarketCalendarMonth: (input) => {
        const month = (input as { month: string }).month
        if (month === '2027-01') {
          return page(month, [{
            day: '2027-01-29', state: 'available', series: [{ period: 'month', ...at('2027-01-29T08:00:00.000Z') }]
          }])
        }
        return page(month, [{ day: '2027-02-26', state: 'available', series: [{ period: 'month', ...at('2027-02-26T08:00:00.000Z') }] }])
      }
    })
    const outside = queryEventTradeExpiries({
      from: '2027-01-01T00:00:00.000Z', to: '2027-01-10T00:00:00.000Z', asOf: AS_OF
    })
    expect(outside).toEqual({ state: 'available', asOf: AS_OF, items: [] })

    configureEventWatchReleaseRead({ queryMarketCalendarMonth: () => ({ state: 'unavailable', failureCode: 'query-unavailable' }) })
    expect(queryEventTradeExpiries({
      from: '2027-01-01T00:00:00.000Z', to: '2027-01-10T00:00:00.000Z', asOf: AS_OF
    })).toEqual({ state: 'unavailable', reason: 'query-unavailable' })

    configureEventWatchReleaseRead({ queryMarketCalendarMonth: (input) => page((input as { month: string }).month, undefined) })
    expect(queryEventTradeExpiries({
      from: '2027-01-01T00:00:00.000Z', to: '2027-01-10T00:00:00.000Z', asOf: AS_OF
    })).toEqual({ state: 'unavailable', reason: 'query-unavailable' })
  })
})
