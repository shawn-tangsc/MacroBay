import { afterEach, describe, expect, it } from 'vitest'

import {
  handleGetCrossAssetSnapshot,
  setCrossAssetSnapshotToolPort
} from './crossAssetSnapshotTool'
import { handleGetCrossAssetSnapshotTool } from './marketWatchToolHandlers'
import { recordCrossAssetFailure } from '../public-query/crossAssetFailureReason'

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

  const CANONICAL = '2026-12-13T16:10:00.000Z'

  it('任意合法 RFC3339 写法都规范成 UTC 再交给读口', async () => {
    setCrossAssetSnapshotToolPort({
      queryCrossAssetSnapshot: async ({ asOf }) => /Z$/u.test(asOf) ? { asOf, marker: 'snapshot' } : undefined,
      readConfiguration: async () => ({ state: 'configured', enabled: true }),
      readLeaseState: async () => 'active'
    })
    const result = await handleGetCrossAssetSnapshotTool({ range: '24h', asOf: '2026-12-14T00:13:00+08:00' }) as {
      state: string; window: string; snapshot: { asOf: string }
    }
    expect(result.state).toBe('available')
    expect(result.window).toBe('24h')
    expect(result.snapshot.asOf).toBe('2026-12-13T16:13:00.000Z')
  })

  it('本地写法也照样能读，只有解析不出来才具名拒绝', async () => {
    setCrossAssetSnapshotToolPort({
      queryCrossAssetSnapshot: async ({ asOf }) => /Z$/u.test(asOf) ? { asOf } : undefined,
      readConfiguration: async () => ({ state: 'configured', enabled: true }),
      readLeaseState: async () => 'active'
    })
    await expect(handleGetCrossAssetSnapshotTool({ range: '1h', asOf: '2026-12-14 00:13' }))
      .resolves.toMatchObject({ state: 'available' })
    for (const bad of ['not-a-time', '']) {
      await expect(handleGetCrossAssetSnapshotTool({ range: '1h', asOf: bad }))
        .rejects.toThrow('Tool execution failed.')
    }
  })

  it('一个窗口失败不连坐另外两个窗口，原因按窗口交出去', async () => {
    setCrossAssetSnapshotToolPort({
      queryCrossAssetSnapshot: async ({ range, asOf }) => {
        if (!/Z$/u.test(asOf)) return undefined
        if (range === '7d') { recordCrossAssetFailure('threw:invalid-query'); return undefined }
        return { asOf }
      },
      readConfiguration: async () => ({ state: 'configured', enabled: true }),
      readLeaseState: async () => 'active',
      readFailure: () => 'threw:invalid-query'
    })
    const week = await handleGetCrossAssetSnapshotTool({ range: '7d', asOf: CANONICAL }) as { state: string; window: string; reason: string }
    const oneHour = await handleGetCrossAssetSnapshotTool({ range: '1h', asOf: CANONICAL }) as { state: string; window: string }
    const day = await handleGetCrossAssetSnapshotTool({ range: '24h', asOf: CANONICAL }) as { state: string; window: string }
    expect([oneHour.state, day.state]).toEqual(['available', 'available'])
    expect([oneHour.window, day.window]).toEqual(['1h', '24h'])
    expect(week.state).toBe('unavailable')
    expect(week.window).toBe('7d')
    expect(week.reason).toBe('threw:invalid-query')
    recordCrossAssetFailure(null)
  })
})
