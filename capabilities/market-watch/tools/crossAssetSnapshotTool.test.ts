import { afterEach, describe, expect, it } from 'vitest'

import {
  handleGetCrossAssetSnapshot,
  setCrossAssetSnapshotToolPort
} from './crossAssetSnapshotTool'

afterEach(() => setCrossAssetSnapshotToolPort(undefined))

describe('get_cross_asset_snapshot 能力工具', () => {
  it('未配置读口时返回 unavailable，不伪造接口状态', async () => {
    await expect(handleGetCrossAssetSnapshot({ range: '24h' })).resolves.toMatchObject({
      state: 'unavailable',
      reason: 'not-wired',
      interface: { state: 'unknown', enabled: null, lease: 'unknown' }
    })
  })

  it('有读口时返回快照与接口状态，并规范化 asOf', async () => {
    const calls: unknown[] = []
    setCrossAssetSnapshotToolPort({
      queryCrossAssetSnapshot: async input => { calls.push(input); return { mode: 'historical' } },
      readConfiguration: async () => ({ state: 'configured', enabled: true }),
      readLeaseState: async () => 'active'
    })
    await expect(handleGetCrossAssetSnapshot({ range: '24h', asOf: '2026-12-20T16:00:00+08:00' }))
      .resolves.toMatchObject({
        state: 'available',
        interface: { state: 'configured', enabled: true, lease: 'active' }
      })
    expect(calls[0]).toMatchObject({ range: '24h', asOf: '2026-12-20T08:00:00.000Z' })
  })

  it('asOf 给了却解析不出来时具名拒绝', async () => {
    setCrossAssetSnapshotToolPort({
      queryCrossAssetSnapshot: async () => undefined,
      readConfiguration: async () => ({ state: 'configured', enabled: true }),
      readLeaseState: async () => 'none'
    })
    await expect(handleGetCrossAssetSnapshot({ range: '24h', asOf: 'not-a-time' }))
      .rejects.toThrow('cross-asset-invalid-as-of')
  })
})
