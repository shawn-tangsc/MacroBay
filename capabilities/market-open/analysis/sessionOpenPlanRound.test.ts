import { describe, expect, it } from 'vitest'

import { runSessionPlanRound, sessionPlanFrom, sessionPlanGap } from './sessionOpenPlanRound'

/**
 * 盘口第二轮（只补两段动作）：成功合入 / 缺段拒收 / 没跑起来写缺口。
 * 失败语义由产品编排器决定：第二轮没跑起来写缺口段，跑起来但两段缺则拒收。
 */
const baseInput = (invoke: (request: unknown) => Promise<unknown>) => ({
  messages: [],
  invoke: invoke as never,
  taskId: 'session-plan',
  timeoutMs: 10_000,
  signal: new AbortController().signal,
  model: {},
  now: () => 0
})

describe('盘口第二轮动作', () => {
  it('两段都齐就合入', async () => {
    const result = await runSessionPlanRound(baseInput(async () => ({
      ok: true, output: { sessionPlan: { avoid: '不追第一根放量', suggested: '等确认再进' } }, providerId: 'p', modelId: 'm', trace: {}
    })) as never)
    expect(result).toMatchObject({ kind: 'merged', sessionPlan: { avoid: '不追第一根放量', suggested: '等确认再进' } })
  })

  it('第二轮没跑起来（抛错 / 返回失败）写缺口，不拒收整条', async () => {
    const threw = await runSessionPlanRound(baseInput(async () => { throw new Error('timeout') }) as never)
    expect(threw).toMatchObject({ kind: 'gap', errorCode: 'threw' })
    const failed = await runSessionPlanRound(baseInput(async () => ({
      ok: false, errorCode: 'timeout'
    })) as never)
    expect(failed).toMatchObject({ kind: 'gap', errorCode: 'timeout' })
  })

  it('跑起来但缺任一段就拒收', async () => {
    const result = await runSessionPlanRound(baseInput(async () => ({
      ok: true, output: { sessionPlan: { suggested: '等确认再进' } }, providerId: 'p', modelId: 'm', trace: {}
    })) as never)
    expect(result).toEqual({ kind: 'rejected' })
  })

  it('从 JSON 字符串或对象里取出 sessionPlan', () => {
    expect(sessionPlanFrom('{"sessionPlan":{"avoid":"a","suggested":"b"}}')).toEqual({ avoid: 'a', suggested: 'b' })
    expect(sessionPlanFrom({ avoid: 'a', suggested: 'b' })).toEqual({ avoid: 'a', suggested: 'b' })
    expect(sessionPlanFrom('not json')).toBeUndefined()
    expect(sessionPlanGap).toEqual({ avoid: '这次没拿到：第二轮没有完成', suggested: '这次没拿到：第二轮没有完成' })
  })
})
