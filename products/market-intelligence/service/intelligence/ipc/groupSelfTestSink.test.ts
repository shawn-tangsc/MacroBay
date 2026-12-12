import { afterEach, describe, expect, it } from 'vitest'

import {
  deliverGroupSelfTestOutcome,
  forgetGroupSelfTestSink,
  registerGroupSelfTestSink,
  type GroupSelfTestOutcome
} from './groupSelfTestSink'

/**
 * 自测结果的落点（Chief 2026-12-12 A 案）两条守卫：
 * ① 注册了 sink → 结果被交给它（产品侧据此写两行 + 推一条）；
 * ② 没注册 → `delivered:false`，**不假装写过**（平台不许越界写产品记录）。
 */
const outcome: GroupSelfTestOutcome = {
  roomName: '测试 · 二人接龙 · 23:16',
  ok: true,
  detail: '通过',
  seconds: 42,
  steps: [
    { actorKey: 'zodiac-snake', summary: '编号 1 已交' },
    { actorKey: 'zodiac-ox', summary: '编号 2 已交' }
  ]
}

afterEach(() => {
  forgetGroupSelfTestSink()
})

describe('测试群能力：结果交给产品侧 sink', () => {
  it('注册了 sink → 原样收到结果，delivered:true', async () => {
    const seen: GroupSelfTestOutcome[] = []
    registerGroupSelfTestSink((value) => {
      seen.push(value)
    })
    const result = await deliverGroupSelfTestOutcome(outcome)
    expect(result.delivered).toBe(true)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toEqual(outcome)
  })

  it('没注册 sink → delivered:false，不假装写过记录', async () => {
    const result = await deliverGroupSelfTestOutcome(outcome)
    expect(result.delivered).toBe(false)
  })
})
