import { describe, expect, it } from 'vitest'

import { squareHotTopicsTool } from './squareHotTopicsTool'

describe('get_square_hot_topics capability tool metadata', () => {
  it('declares the read-only metadata and the cadence/lag limits the model reads', () => {
    expect(squareHotTopicsTool).toMatchObject({
      readOnly: true,
      requiresTemporalBoundary: false,
      requiresApproval: 'never',
      handlerKey: 'get-square-hot-topics',
      timeoutMs: 5_000
    })
    expect(squareHotTopicsTool.description).toContain('30 分钟')
    expect(squareHotTopicsTool.description).toContain('最多滞后一个周期')
    expect(squareHotTopicsTool.description).toContain('expired')
    expect(squareHotTopicsTool.outputSchema).toMatchObject({
      properties: { state: { enum: ['ok', 'expired', 'not-captured'] } }
    })
  })
})
