import { describe, expect, it } from 'vitest'

import { createAgentHallClient, createAgentHallLivePorts } from './agentHallClient'

const hostOf = (dshDailyUsage?: (input?: unknown) => Promise<unknown>) => ({
  list: async () => ({ state: 'unavailable', reasonCode: 'x' }),
  detail: async () => ({ state: 'unavailable', reasonCode: 'x' }),
  activity: async () => ({ state: 'unavailable', reasonCode: 'x' }),
  statusSummary: async () => ({ state: 'unavailable', reasonCode: 'x' }),
  completeness: async () => ({ state: 'unavailable', reasonCode: 'x' }),
  projection: async () => ({ state: 'unavailable', reasonCode: 'x' }),
  stream: async () => ({ state: 'unavailable', reasonCode: 'x' }),
  copy: async () => ({ state: 'unavailable', reasonCode: 'x' }),
  onAppended: () => () => {},
  onActivity: () => () => {},
  onStream: () => () => {},
  ...(dshDailyUsage === undefined ? {} : { dshDailyUsage })
})

describe('agentHallClient.dshDailyUsage', () => {
  it('available 原样交回每请求日；unavailable 交回原因码（不造 0）', async () => {
    const days = [{ day: '2026-12-26', totalTokens: 457335379, calls: 12 }]
    const available = createAgentHallClient(hostOf(async () => ({ state: 'available', days })) as never)
    expect(await available.dshDailyUsage?.({ timeZone: 'Asia/Shanghai', days: ['2026-12-26'] })).toEqual({ state: 'available', days })

    const unavailable = createAgentHallClient(hostOf(async () => ({ state: 'unavailable', reasonCode: 'usage-db-missing' })) as never)
    expect(await unavailable.dshDailyUsage?.({ timeZone: 'UTC', days: ['2026-12-26'] })).toEqual({
      state: 'unavailable', reasonCode: 'usage-db-missing'
    })
  })

  it('旧假主机没有 dshDailyUsage → unavailable / daily-usage-bridge-missing；抛错/畸形 → bad-response', async () => {
    const missing = createAgentHallClient(hostOf() as never)
    expect(await missing.dshDailyUsage?.({ timeZone: 'UTC', days: ['2026-12-26'] })).toEqual({
      state: 'unavailable', reasonCode: 'daily-usage-bridge-missing'
    })
    const thrown = createAgentHallClient(hostOf(async () => { throw new Error('boom') }) as never)
    expect(await thrown.dshDailyUsage?.({ timeZone: 'UTC', days: ['2026-12-26'] })).toEqual({
      state: 'unavailable', reasonCode: 'daily-usage-bad-response'
    })
    const malformed = createAgentHallClient(hostOf(async () => ({ state: 'available' })) as never)
    expect(await malformed.dshDailyUsage?.({ timeZone: 'UTC', days: ['2026-12-26'] })).toEqual({
      state: 'unavailable', reasonCode: 'daily-usage-bad-response'
    })
  })

  it('createAgentHallLivePorts 透传 dshDailyUsage', async () => {
    const client = createAgentHallClient(hostOf(async () => ({ state: 'available', days: [] })) as never)
    const ports = createAgentHallLivePorts(client, hostOf(async () => ({ state: 'unavailable', reasonCode: 'usage-db-missing' })) as never)
    expect(ports.dshDailyUsage).toBe(client.dshDailyUsage)
    expect(await ports.dshDailyUsage?.({ timeZone: 'UTC', days: [] })).toEqual({ state: 'available', days: [] })
  })
})
