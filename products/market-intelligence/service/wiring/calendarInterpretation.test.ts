import { describe, expect, it, vi } from 'vitest'

import { DatabaseSync } from 'node:sqlite'

import type { StructuredModelTaskRequest, StructuredModelTaskResult } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { DshInvocationPort } from '@platform/desktop/main/dsh/dshInvocationPort'

import { wireMacroCalendarEventInterpretation, withAnalysisModel } from './calendarInterpretation'
import { createCalendarInterpretationIoStore } from '../intelligence/macro-calendar/interpretation/calendarInterpretationIoStore'
import { migrateMacroCalendarSchema } from '../intelligence/macro-calendar/macroCalendarSchema'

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

/**
 * **解读正文由 DSH 丑牛写**（用户 2026-12-15）：装配出来的生成器要打 DSH 端口，
 * 不再打产品侧模型服务（`deps.invoke`），也不许「DSH 不在就退回本地那一套」。
 *
 * 红证：把装配里的 `invoke` 换回 `withAnalysisModel(deps.invoke, …)` → 第一例红
 * （`expected "spy" to be called 1 times, but got 0 times`），第二例红
 * （`expected "spy" not to be called`）。
 */
describe('日历解读：调用点换成 DSH 丑牛', () => {
  const facts = {
    eventKey: 'US.CPI.RELEASE.2026-M10', title: '美国 10 月 CPI 年率', country: 'US',
    importance: 'high' as const, periodKey: '2026-M10', scheduledDate: '2026-11-13',
    actual: '3.2%', previous: '3.0%', consensus: '3.1%', source: '[secret]'
  }
  const values = { actual: '3.2%', consensus: '3.1%', previous: '3.0%' }

  function build() {
    const db = new DatabaseSync(':memory:')
    migrateMacroCalendarSchema(db as never, (sql) => db.exec(sql))
    const io = createCalendarInterpretationIoStore(db as never)
    const sent: Array<Record<string, unknown>> = []
    const port: DshInvocationPort = {
      invoke: async (input) => {
        sent.push(input as unknown as Record<string, unknown>)
        return {
          outcome: { state: 'completed', runId: 'run-1', text: '美国 10 月 CPI 年率 3.2%，高于预期的 3.1%。' },
          runId: 'run-1', mode: 'terminal', fieldNames: ['output'], replayed: false
        }
      },
      startFreshPart: async () => ({ state: 'not-started', code: 'dsh-new-part-unsupported' } as const)
    }
    // 旧链路：真被调到会「成功」，这样红证是「打错了通道」，而不是「打回来一个 undefined」。
    const legacyInvoke = vi.fn(async () => ({
      ok: true as const, output: { text: '旧链路写的正文 3.2%' }, providerId: 'p', modelId: 'm',
      trace: { taskId: 't', durationMs: 1 }
    }))
    const service = wireMacroCalendarEventInterpretation({
      repository: {
        getEffectiveEventAsOf: () => undefined,
        listEffectiveMonthAsOf: () => []
      } as never,
      database: db as never,
      invoke: legacyInvoke as never,
      resolveDshRuntime: async () => ({ port, botId: 'session-ox' }),
      interpretationIo: io,
      workLogWrites: { interpretationRecorded: vi.fn() } as never,
      now: () => '2026-12-15T03:00:00.000Z'
    })
    const generate = () => service.backfill({ eventKey: facts.eventKey, locale: 'zh-CN' }, {
      actual: '3.2%', previous: '3.0%', consensus: '3.1%', scheduledDate: '2026-11-13',
      metricKey: 'US.CPI.NSA.YOY', title: '美国 10 月 CPI 年率', country: 'US',
      importance: 'high', periodKey: '2026-M10', sourceLabel: '[secret]'
    })
    return { db, io, sent, legacyInvoke, generate }
  }

  it('DSH 端口收到丑牛的 botId 与「任务 + 冻结读数」，旧的产品侧模型服务一次都没调', async () => {
    const { sent, legacyInvoke, generate } = build()
    const result = await generate()
    expect(result.state).toBe('ready')
    expect(legacyInvoke).not.toHaveBeenCalled()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ botId: 'session-ox' })
    expect(String(sent[0]!.text)).toContain('任务：')
    expect(String(sent[0]!.text)).toContain('2026-M10')
    expect(String(sent[0]!.text)).toContain('"actual":"3.2%"')
  })

  it('一次调用落一行回执行：记谁的 bot、状态 answered', async () => {
    const { io, generate } = build()
    await generate()
    const rows = io.readByEventKey({ eventKey: facts.eventKey })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ botId: 'session-ox', providerId: 'dsh', outputStatus: 'answered', generation: 1 })
  })
})
