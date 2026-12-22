import { describe, expect, it, vi } from 'vitest'

import { createMacroReadPort } from './macroReadPort'

/**
 * 宏观/政策读口（从产品 publicQueryService 迁入）：未接线与时抛错都折成同一档不可用，
 * 但同步快照读口用 `undefined`、政策路径用 `{ state: 'unavailable' }`，与旧实现逐值一致。
 */
describe('宏观与政策读口', () => {
  it('四个入口在未绑定时都回答不可用', async () => {
    const port = createMacroReadPort()
    expect(port.queryMacroMarketSnapshot()).toBeUndefined()
    expect(port.queryMacroRatesSnapshot()).toBeUndefined()
    expect(port.queryMacroHistoryAsOf({ series: 'dxy', asOf: '2026-12-01T00:00:00.000Z' })).toBeUndefined()
    await expect(port.queryPolicyPath({ asOf: '2026-12-01T00:00:00.000Z' }))
      .resolves.toEqual({ state: 'unavailable' })
  })

  it('绑定后逐个原样转发，解绑后回到不可用', async () => {
    const market = { state: 'available', readings: [], asOf: '2026-12-01T00:00:00.000Z' } as never
    const rates = { state: 'available', readings: [], spreads: [], caveats: [], asOf: '2026-12-01T00:00:00.000Z' } as never
    const history = { state: 'available', series: 'dxy', points: [] } as never
    const policy = { state: 'available', reading: {} } as never
    const read = vi.fn(async () => policy)
    const port = createMacroReadPort()
    port.setMacroMarketSnapshotQuery({ snapshot: () => market })
    port.setMacroRatesSnapshotQuery({ snapshot: () => rates })
    port.setMacroHistoryAsOfQuery({ read: () => history })
    port.setPolicyPathQuery({ read })
    expect(port.queryMacroMarketSnapshot()).toBe(market)
    expect(port.queryMacroRatesSnapshot()).toBe(rates)
    expect(port.queryMacroHistoryAsOf({ series: 'dxy', asOf: '2026-12-01T00:00:00.000Z' })).toBe(history)
    await expect(port.queryPolicyPath({ asOf: '2026-12-01T00:00:00.000Z' })).resolves.toBe(policy)
    expect(read).toHaveBeenCalledWith({ asOf: '2026-12-01T00:00:00.000Z' })
    port.setMacroMarketSnapshotQuery(undefined)
    port.setMacroRatesSnapshotQuery(undefined)
    port.setMacroHistoryAsOfQuery(undefined)
    port.setPolicyPathQuery(undefined)
    expect(port.queryMacroMarketSnapshot()).toBeUndefined()
    expect(port.queryMacroRatesSnapshot()).toBeUndefined()
    expect(port.queryMacroHistoryAsOf({ series: 'dxy', asOf: '2026-12-01T00:00:00.000Z' })).toBeUndefined()
    await expect(port.queryPolicyPath({ asOf: '2026-12-01T00:00:00.000Z' }))
      .resolves.toEqual({ state: 'unavailable' })
  })

  it('读者抛错不许变成空数据：同步口折成 undefined，政策路径折成 unavailable', async () => {
    const port = createMacroReadPort()
    const boom = () => { throw new Error('store down') }
    port.setMacroMarketSnapshotQuery({ snapshot: boom })
    port.setMacroRatesSnapshotQuery({ snapshot: boom })
    port.setMacroHistoryAsOfQuery({ read: boom })
    port.setPolicyPathQuery({ read: async () => { throw new Error('store down') } })
    expect(port.queryMacroMarketSnapshot()).toBeUndefined()
    expect(port.queryMacroRatesSnapshot()).toBeUndefined()
    expect(port.queryMacroHistoryAsOf({ series: 'dxy', asOf: '2026-12-01T00:00:00.000Z' })).toBeUndefined()
    await expect(port.queryPolicyPath({ asOf: '2026-12-01T00:00:00.000Z' }))
      .resolves.toEqual({ state: 'unavailable' })
  })
})
