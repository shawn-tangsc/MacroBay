import { describe, expect, it } from 'vitest'

import { legsFromPredictionPayload } from './predictionPayloadLegs'

/**
 * 台账的 `legs_json` 从预测行 payload 里取（Chief 2026-12-13 ③）。
 *
 * 三条要钉：闭集外的不收、空不伪造成 `[]`、超长截断到 5 条（判读腿最多五条）。
 */
describe('预测 payload 里的腿', () => {
  it('正常：闭集内的腿按序取回', () => {
    expect(legsFromPredictionPayload(JSON.stringify({ legs: ['btc', 'dxy'] }))).toEqual(['btc', 'dxy'])
  })

  it('闭集外与非字符串一律不收；收完为空即 undefined（不写 []）', () => {
    expect(legsFromPredictionPayload(JSON.stringify({ legs: ['spx', 3, null] }))).toBeUndefined()
    expect(legsFromPredictionPayload(JSON.stringify({ legs: [] }))).toBeUndefined()
    expect(legsFromPredictionPayload(JSON.stringify({}))).toBeUndefined()
  })

  it('坏 payload / 非字符串：undefined，不猜', () => {
    expect(legsFromPredictionPayload('not-json')).toBeUndefined()
    expect(legsFromPredictionPayload(undefined)).toBeUndefined()
    expect(legsFromPredictionPayload(42)).toBeUndefined()
  })

  it('超过五条截断（判读腿最多五条）', () => {
    const many = JSON.stringify({ legs: ['btc', 'eth', 'index', 'dxy', 'gold', 'btc', 'eth'] })
    expect(legsFromPredictionPayload(many)).toHaveLength(5)
  })
})
