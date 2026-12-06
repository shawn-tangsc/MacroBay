import { describe, expect, it } from 'vitest'

import type { SquareHotTopicsCapture } from '../../../contracts/squareHotTopics'
import { createSquareHotTopicsStore } from './squareHotTopicsStore'

const CAPTURE: SquareHotTopicsCapture = Object.freeze({
  capturedAt: '2026-12-06T05:00:00.000Z',
  sourcePage: 'https://www.binance.com/en/square/trends',
  items: [
    { rank: 1, topicTag: '#BTCBottom', topicUrl: 'https://www.binance.com/en/square/hashtag/BTCBottom', coinSymbol: 'BTC', coinChange: '-0.99%', discussingCount: 838 },
    // 第 2 行没有讨论数：读回来也必须是「没有这一项」，不是 0。
    { rank: 2, topicTag: '#AIStatement', topicUrl: 'https://www.binance.com/en/square/hashtag/AIStatement' }
  ]
})

describe('squareHotTopicsStore', () => {
  it('keeps only the latest capture and reads a missing count back as missing', () => {
    const store = createSquareHotTopicsStore(':memory:')
    expect(store.readLatest('2026-12-06T05:10:00.000Z')).toBeUndefined()

    store.replaceCapture(CAPTURE)
    const latest = store.readLatest('2026-12-06T05:10:00.000Z')
    expect(latest?.capture.capturedAt).toBe('2026-12-06T05:00:00.000Z')
    expect(latest?.capture.sourcePage).toBe('https://www.binance.com/en/square/trends')
    expect(latest?.stale).toBe(false)
    expect(latest?.capture.items[0]).toEqual(CAPTURE.items[0])
    expect(latest?.capture.items[1]!.discussingCount).toBeUndefined()

    // 再抓一次：整表只留最新一份，旧的一份不再出现。
    store.replaceCapture({ ...CAPTURE, capturedAt: '2026-12-06T05:30:00.000Z', items: [CAPTURE.items[0]!] })
    const next = store.readLatest('2026-12-06T05:35:00.000Z')
    expect(next?.capture.capturedAt).toBe('2026-12-06T05:30:00.000Z')
    expect(next?.capture.items).toHaveLength(1)
  })

  it('marks the last capture stale after three capture cycles, so it cannot pass for current', () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(CAPTURE)
    // 三个周期 = 90 分钟：正好 90 分钟内仍算可用，超过就过期。
    expect(store.readLatest('2026-12-06T06:29:59.999Z')?.stale).toBe(false)
    expect(store.readLatest('2026-12-06T06:30:00.001Z')?.stale).toBe(true)
    // 时刻读不出来时不猜：按过期处理。
    expect(store.readLatest('not-a-date')?.stale).toBe(true)
  })

  it('leaves the previous capture intact when a later run fails, because a failure never writes', () => {
    // 失败不调 `replaceCapture`（调用方的约定），这里钉的是「不写就没有破坏」：
    // 读回来仍是上一次成功的那一份，且带它自己的 capturedAt。
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(CAPTURE)
    const afterFailure = store.readLatest('2026-12-06T06:00:00.000Z')
    expect(afterFailure?.capture.capturedAt).toBe('2026-12-06T05:00:00.000Z')
    expect(afterFailure?.stale).toBe(false)
  })
})
