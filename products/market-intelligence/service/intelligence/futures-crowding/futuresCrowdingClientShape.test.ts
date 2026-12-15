// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'

import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../../../contracts/intelligencePublicQueryMethods'
import { intelligenceFuturesCrowdingClient } from '../../../desktop/shared/ipc/intelligenceFuturesCrowdingClient'

/**
 * 渲染层 client 的形状校验（2026-12-07 真机：库里 190 行足迹数据齐全，界面却说「没读到」，
 * 日志是 `shape-rejected`——因为读库交出来的档位是**降序**，而契约要求升序）。
 *
 * 这一组走 client 这一关：`asOf` 必须是查询时刻；档位必须升序；降序必须被拒（改回降序要红）。
 */
const hour = 3_600_000
const asOf = '2026-12-07T10:30:00.000Z'

const band = (lowPrice: number, highPrice: number) => ({ lowPrice, highPrice, buyVolume: 100, sellVolume: 80 })

function stub(payload: unknown): void {
  ;(globalThis as unknown as { window: { platform: unknown } }).window.platform = {
    products: { invoke: async (_product: string, method: string) => method === INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFootprintDensity ? payload : undefined }
  }
}

const available = (bands: readonly unknown[], asOfValue: string = asOf) => ({
  state: 'available', asOf: asOfValue, windowMs: 7 * 24 * hour, barMs: hour, bars: 168,
  bands: { btc: bands, eth: bands }
})

describe('足迹图 DTO 的形状校验', () => {
  it('升序档位 + asOf 是查询时刻 -> 通过', async () => {
    stub(available([band(44_100, 44_400), band(44_400, 44_700)]))
    const result = await intelligenceFuturesCrowdingClient.queryFootprintDensity({ asOf, asset: 'btc' })
    expect(result.state).toBe('available')
  })

  it('降序档位 -> 判成读不到（这就是当天线上那次 shape-rejected）', async () => {
    stub(available([band(44_400, 44_700), band(44_100, 44_400)]))
    const result = await intelligenceFuturesCrowdingClient.queryFootprintDensity({ asOf, asset: 'btc' })
    expect(result.state).toBe('unavailable')
  })

  it('asOf 用的是快照采集时刻而不是查询时刻 -> 判成读不到', async () => {
    stub(available([band(44_100, 44_400)], '2026-12-07T10:00:00.000Z'))
    const result = await intelligenceFuturesCrowdingClient.queryFootprintDensity({ asOf, asset: 'btc' })
    expect(result.state).toBe('unavailable')
  })
})
