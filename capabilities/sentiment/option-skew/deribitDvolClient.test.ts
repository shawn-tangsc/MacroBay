import { describe, expect, it, vi } from 'vitest'

import { createDeribitDvolClient } from './deribitDvolClient'

/**
 * DVOL 读取口的判据（用户 2026-12-13）：
 * - 两个指数各一次 GET，名字是 Deribit 自己的 `btcdvol_usdc` / `ethdvol_usdc`；
 * - 一条腿失败不许把另一条也判失败；两条都失败才算这一轮不可用；
 * - 形状不对（没有 index_price、非正数）当读不到，不猜默认值。
 */
const NOW = Date.parse('2026-12-13T01:24:00.000Z')

function response(payload: unknown, status = 200): Response {
  return { status, text: async () => JSON.stringify(payload) } as unknown as Response
}

describe('Deribit DVOL 读取口', () => {
  it('两个指数各读一次，值与观测时刻分开给', async () => {
    const fetchMock = vi.fn(async (url: string) => (
      url.includes('btcdvol_usdc') ? response({ result: { index_price: 68.37 } }) : response({ result: { index_price: 74.89 } })
    ))
    const snapshot = await createDeribitDvolClient({ fetch: fetchMock }).fetchDvol(NOW)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      'https://www.deribit.com/api/v2/public/get_index_price?index_name=btcdvol_usdc',
      'https://www.deribit.com/api/v2/public/get_index_price?index_name=ethdvol_usdc'
    ])
    expect(snapshot).toMatchObject({
      state: 'available',
      missing: [],
      readings: [
        { index: 'BTC', value: 68.37, observedAt: '2026-12-13T01:24:00.000Z' },
        { index: 'ETH', value: 74.89, observedAt: '2026-12-13T01:24:00.000Z' }
      ]
    })
  })

  it('ETH 失败不回退成 BTC 的数：读出 BTC，缺的那条记在 missing', async () => {
    const fetchMock = vi.fn(async (url: string) => (
      url.includes('ethdvol_usdc') ? response({}, 500) : response({ result: { index_price: 68.37 } })
    ))
    const snapshot = await createDeribitDvolClient({ fetch: fetchMock }).fetchDvol(NOW)
    expect(snapshot).toMatchObject({ state: 'available', missing: ['ETH'] })
    if (snapshot.state !== 'available') throw new Error('unexpected')
    expect(snapshot.readings.map((reading) => reading.index)).toEqual(['BTC'])
  })

  it('两条都失败才算这一轮不可用，并带失败码', async () => {
    const fetchMock = vi.fn(async () => { throw new Error('proxy down') })
    const snapshot = await createDeribitDvolClient({ fetch: fetchMock }).fetchDvol(NOW)
    expect(snapshot).toEqual({ state: 'unavailable', failureCode: 'connection-unavailable' })
  })

  it('形状不对不猜默认值（缺 index_price / 非正数都算读不到）', async () => {
    const fetchMock = vi.fn(async (url: string) => (
      url.includes('btcdvol_usdc') ? response({ result: {} }) : response({ result: { index_price: 0 } })
    ))
    const snapshot = await createDeribitDvolClient({ fetch: fetchMock }).fetchDvol(NOW)
    expect(snapshot).toEqual({ state: 'unavailable', failureCode: 'upstream-shape-invalid' })
  })

  it('没有注入 fetch 时不发请求，回连接不可用', async () => {
    const snapshot = await createDeribitDvolClient({}).fetchDvol(NOW)
    expect(snapshot).toEqual({ state: 'unavailable', failureCode: 'connection-unavailable' })
  })
})
