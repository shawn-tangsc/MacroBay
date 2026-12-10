import { describe, expect, it, vi } from 'vitest'

import type { StructuredModelTaskRequest, StructuredModelTaskResult } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import { withAnalysisModel } from './calendarInterpretation'

/**
 * **日历解读不许再用「第一家就绪的供应商」**（2026-12-10 真机事故）。
 *
 * 平台的默认解析按「enabled 且就绪」取第一家，而「就绪」只看端点通不通——鉴权被拒（401）的
 * 供应商也算就绪。分析线用的是配置里显式写的那一对（`deepseek:deepseek-flash`），日历解读
 * 却落到了别人身上。这一条钉住：调用请求里必须带着配置的那一对。
 *
 * 红证：把 `withAnalysisModel` 改成原样 `invoke(request)` → 第一例红
 * （`expected { taskId: 't', …(2) } to match object { providerId: 'deepseek', …(1) }`）。
 */
type Invoke = StructuredModelInvocationService['invoke']

/** 记下每次调用收到的请求，回一段固定成功——只为看**请求里带了什么**。 */
function recordingInvoke(): { invoke: Invoke; calls: StructuredModelTaskRequest<{ text: string }>[] } {
  const calls: StructuredModelTaskRequest<{ text: string }>[] = []
  const invoke = (async <TOutput>(request: StructuredModelTaskRequest<TOutput>) => {
    calls.push(request as StructuredModelTaskRequest<{ text: string }>)
    return {
      ok: true as const, output: { text: 'x' } as unknown as TOutput, providerId: 'p', modelId: 'm',
      trace: { taskId: 't', durationMs: 1 }
    } as StructuredModelTaskResult<TOutput>
  }) as Invoke
  return { invoke, calls }
}

const request = { taskId: 't', messages: [{ role: 'user' as const, content: 'hi' }], parse: () => ({ text: '' }) }

describe('日历解读：显式用配置里的分析模型', () => {
  it('配置里是 deepseek:deepseek-flash → 请求就带这一对', async () => {
    const { invoke, calls } = recordingInvoke()
    const wrapped = withAnalysisModel(invoke, async () => ({ providerId: 'deepseek', modelId: 'deepseek-flash' }))
    await wrapped(request)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ providerId: 'deepseek', modelId: 'deepseek-flash' })
  })

  it('读不到配置 → 回落平台默认解析（请求不带 provider/model），并留一条可见的回落日志', async () => {
    const { invoke, calls } = recordingInvoke()
    const log = vi.fn()
    const wrapped = withAnalysisModel(invoke, async () => ({ providerId: '', modelId: '' }), log)
    await wrapped(request)
    expect(calls[0]?.providerId).toBeUndefined()
    expect(calls[0]?.modelId).toBeUndefined()
    expect(log).toHaveBeenCalledWith('warn', 'MI_CALENDAR_INTERPRETATION_MODEL_FALLBACK',
      { reason: 'analysis-model-unset' })
  })

  it('设置服务抛错 → 同样回落，不拖垮解读', async () => {
    const { invoke, calls } = recordingInvoke()
    const wrapped = withAnalysisModel(invoke, async () => { throw new Error('settings-unreadable') })
    await expect(wrapped(request)).resolves.toMatchObject({ ok: true })
    expect(calls[0]?.providerId).toBeUndefined()
  })
})
