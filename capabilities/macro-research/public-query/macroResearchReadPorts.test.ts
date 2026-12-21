import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  configureMacroResearchReadPorts,
  macroResearchReadPorts,
  setMacroResearchMarketSnapshotQuery,
  setMacroResearchPolicyPathQuery
} from './macroResearchReadPorts'

/**
 * macro-research 公开读口（manifest `readPorts`）：未绑定时各口回不可用，
 * 绑定后原样转发；它和 event-watch 的统一端口路径读的是同一份绑定。
 */
describe('macro-research 公开读口', () => {
  afterEach(() => {
    configureMacroResearchReadPorts(undefined)
  })

  it('未绑定时同步口回 undefined、政策路径回 unavailable', async () => {
    expect(macroResearchReadPorts.queryMacroMarketSnapshot()).toBeUndefined()
    expect(macroResearchReadPorts.queryMacroRatesSnapshot()).toBeUndefined()
    expect(macroResearchReadPorts.queryMacroHistoryAsOf({ series: 'dxy', asOf: '2026-12-01T00:00:00.000Z' }))
      .toBeUndefined()
    await expect(macroResearchReadPorts.queryPolicyPath({ asOf: '2026-12-01T00:00:00.000Z' }))
      .resolves.toEqual({ state: 'unavailable' })
  })

  it('逐口绑定后原样转发，解绑回到不可用', async () => {
    const market = { state: 'available', readings: [], asOf: '2026-12-01T00:00:00.000Z' } as never
    const policy = { state: 'available', reading: {} } as never
    setMacroResearchMarketSnapshotQuery({ snapshot: () => market })
    const read = vi.fn(async () => policy)
    setMacroResearchPolicyPathQuery({ read })
    expect(macroResearchReadPorts.queryMacroMarketSnapshot()).toBe(market)
    await expect(macroResearchReadPorts.queryPolicyPath({ asOf: '2026-12-01T00:00:00.000Z' })).resolves.toBe(policy)
    configureMacroResearchReadPorts(undefined)
    expect(macroResearchReadPorts.queryMacroMarketSnapshot()).toBeUndefined()
    await expect(macroResearchReadPorts.queryPolicyPath({ asOf: '2026-12-01T00:00:00.000Z' }))
      .resolves.toEqual({ state: 'unavailable' })
  })
})
