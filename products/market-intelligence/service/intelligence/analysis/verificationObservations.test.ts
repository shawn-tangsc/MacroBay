import { describe, expect, it } from 'vitest'

import { buildMarketAnalysisVerificationObservations } from './verificationObservations'

/**
 * 核验观测要认第三态 `closed`（架构师 2026-12-13 签的契约变体；Chief 2026-12-14 派）。
 *
 * `closed` ＝ 场次判定说这条腿此刻不产生新成交，但**最后收盘值代表当前状态**，带值、`atMs` 必填。
 * 它不许被当成「没读到」：周五用美元/黄金下的判断，到下周一核验时那两条腿会消失，于是
 * 「核验不了」可能被写成「作废 / 不成立」——判断台账最不该出的错。
 *
 * 也不许把时点洗成 `analysisEnd`：那等于说「这个收盘值是刚刚的」，读者与核验器都看不出它停在周五。
 */
const asOf = '2026-12-14T00:00:00.000Z'
const fridayClose = '2026-12-12T21:55:00.000Z'

const snapshotWith = (metric: unknown) => ({
  mode: 'historical', asOf, analysisEnd: asOf, historyCoverage: {},
  curves: { btc: [], eth: [], index: [] },
  closedReturns: { btc: { '24h': metric }, eth: { '24h': metric }, index: { '24h': metric } }
} as never)

const observationsWith = (metric: unknown) => buildMarketAnalysisVerificationObservations(asOf, [], {
  crossAsset: { query: () => snapshotWith(metric) }
})

const dayObservation = (items: ReturnType<typeof observationsWith>) =>
  items.find(item => item.asset === 'BTC' && item.horizon === '24h')

describe('停盘腿的收盘值要进核验观测', () => {
  it('treats a closed leg as usable and keeps its last-close instant', () => {
    const observation = dayObservation(observationsWith({ state: 'closed', value: 3729.78, atMs: fridayClose }))
    expect(observation).toBeDefined()
    expect(observation).toMatchObject({ priceReturnPct: 3729.78, comparable: true })
    // 时点必须是**最后收盘那一刻**，不是快照的 analysisEnd。
    expect(observation!.observedAt).toBe(fridayClose)
    expect(observation!.observedAt).not.toBe(asOf)
  })

  it('leaves the available case exactly as it was', () => {
    const observation = dayObservation(observationsWith({ state: 'available', value: -2.23 }))
    expect(observation).toMatchObject({ priceReturnPct: -2.23, observedAt: asOf })
  })

  it('still treats unavailable as missing', () => {
    expect(dayObservation(observationsWith({ state: 'unavailable', reason: 'missing' }))).toBeUndefined()
  })

  it('refuses a closed reading whose instant cannot be read', () => {
    // 说不出这个收盘值有多旧，就不收——半条证据比没有证据更危险。
    expect(dayObservation(observationsWith({ state: 'closed', value: 3729.78, atMs: '2026-12-12 21:55' }))).toBeUndefined()
  })
})
