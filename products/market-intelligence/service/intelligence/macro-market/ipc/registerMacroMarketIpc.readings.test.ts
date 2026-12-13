import { describe, expect, it, vi } from 'vitest'

import { marketIntelligenceServiceRoutes } from '../../../../productServiceRoutes'
import { macroSeriesReadingsPublicPolicy } from '../../../../contracts/macro/macroSeriesReadingsContracts'
import { dailyClosesOnly, registerMacroMarketIpc } from './registerMacroMarketIpc'

/**
 * 日频读数入口只认 **UTC 0 点那条当日收盘**（Chief 2026-12-12）。
 *
 * 真库 `usd-jpy` 这个键上同时有盘中 15 分钟 bar（例如 12-12 17:17 = 161.37）与 FRED 日线
 * （落盘在 UTC 0 点）。按 `recent` 取最近 N 条，盘中 bar 会排在前面；不过滤就会把 17:17 的
 * 盘中价当「昨日收盘」，正好破掉卡上「约滞后一个交易日」那句。
 */
const reading = (date: string, value: number, atMs: number): Readonly<{ date: string; value: number; atMs: number }> =>
  Object.freeze({ date, value, atMs })
const DAY = 86_400_000
const midnight = Date.parse('2026-12-12T00:00:00.000Z')

describe('日频读数：只放行 UTC 0 点的当日收盘', () => {
  it('盘中 bar 不进卡：只保留 atMs 落在 UTC 0 点的那条', () => {
    const result = dailyClosesOnly({
      state: 'available',
      series: 'usd-jpy',
      readings: [reading('2026-12-12', 161.33, midnight + 17 * 3_600_000), reading('2026-12-12', 157.84, midnight)]
    })
    expect(result.state).toBe('available')
    if (result.state !== 'available') throw new Error('unreachable')
    expect(result.readings).toEqual([{ date: '2026-12-12', value: 157.84 }])
  })

  it('全是盘中 bar（没有日线）→ no-readings，不拿盘中价冒充收盘', () => {
    const result = dailyClosesOnly({
      state: 'available',
      series: 'usd-jpy',
      readings: [reading('2026-12-12', 161.33, midnight + 17 * 3_600_000)]
    })
    expect(result).toEqual({ state: 'unavailable', series: 'usd-jpy', reasonCode: 'no-readings' })
  })

  it('本来就是缺的（读失败 / 没有读数）原样返回，不改成空数组', () => {
    expect(dailyClosesOnly({ state: 'unavailable', series: 'tga', reasonCode: 'read-failed' }))
      .toEqual({ state: 'unavailable', series: 'tga', reasonCode: 'read-failed' })
  })

  it('多条日线全留，顺序不动', () => {
    const result = dailyClosesOnly({
      state: 'available',
      series: 'credit-spread-hy',
      readings: [reading('2026-12-10', 3.76, Date.parse('2026-12-10T00:00:00.000Z')), reading('2026-12-09', 3.65, Date.parse('2026-12-09T00:00:00.000Z'))]
    })
    if (result.state !== 'available') throw new Error('unreachable')
    expect(result.readings.map((entry) => entry.date)).toEqual(['2026-12-10', '2026-12-09'])
    expect(DAY).toBe(86_400_000)
  })
})

/**
 * 2026-12-13 启动失败（`product-runtime-method-baseline-mismatch`）的守卫：
 * 契约里声明了 `intelligence.queryMacroSeriesReadings`，但路由清单没登记，启动自检就 fail。
 * 这条同时钉住「路由清单里有」与「真的注册了 handler」——只钉一半，另一半还能漏。
 */
describe('日频读数 IPC：路由与 handler 都登记', () => {
  it('方法名在 productServiceRoutes 里（漏登记启动即崩）', () => {
    expect(macroSeriesReadingsPublicPolicy.method).toBe('intelligence.queryMacroSeriesReadings')
    expect(marketIntelligenceServiceRoutes.map((route) => route.method)).toContain(macroSeriesReadingsPublicPolicy.method)
  })

  it('给了 store 就真的注册 handler，并走 UTC 日收盘过滤', async () => {
    const handlers = new Map<string, (payload?: unknown) => Promise<unknown>>()
    const register = vi.fn((productId: string, method: string, handler: (payload?: unknown) => Promise<unknown>) => {
      expect(productId).toBe('market-intelligence')
      handlers.set(method, handler)
    })
    const midnight = Date.parse('2026-12-12T00:00:00.000Z')
    registerMacroMarketIpc(register as never, { snapshot: vi.fn() as never, readiness: async () => ({ enabled: true, hasCredential: true }) }, {
      macroSeriesStore: {
        recent: () => [
          // 存储层的行形状：atMs 是数据日，observedAtMs 是抓取时刻（查询口会把它换成 observedAt）。
          { atMs: midnight + 17 * 3_600_000, value: 161.33, observedAtMs: midnight + 17 * 3_600_000 },
          { atMs: midnight, value: 157.84, observedAtMs: midnight }
        ]
      } as never
    })
    const handler = handlers.get(macroSeriesReadingsPublicPolicy.method)
    expect(handler).toBeDefined()
    await expect(handler!({ series: 'usd-jpy-official', limit: 90 })).resolves.toEqual({
      state: 'available', series: 'usd-jpy-official', readings: [{ date: '2026-12-12', value: 157.84 }]
    })
  })
})
