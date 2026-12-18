import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { buildCalendarInterpretationEnvelope } from './calendarEventInterpretationEnvelope'
import { createCalendarInterpretationGenerator } from './calendarEventInterpretationGenerator'
import { migrateMacroCalendarSchema } from '@capabilities/event-watch'

/**
 * **失败现场要能判因**（Chief 2026-12-13）：真机只剩一个 `provider-error`，401（key 失效）/
 * 402（额度）/ 超时 / 代理全线一个词，谁也判不出来。三条证据必须进同一行用量日志：
 * ① 状态码——没收到响应就写 `none`，留空会被读成「没有这个字段」；
 * ② 传输错误归类——没响应时它是唯一能分超时 / DNS / 拒连 / TLS 的字段；
 * ③ 服务端原话片段——401 与 402 的正文完全不同，但**先脱敏再截断**，凭据不许进日志。
 *
 * 单开一个文件：`calendarEventInterpretationGenerator.test.ts` 已经 509 行（门禁 500），
 * 不再往它身上加。
 */
const now = '2026-11-13T14:00:00.000Z'

const facts = {
  eventKey: 'US.CPI.RELEASE.2026-M10', title: '美国 10 月 CPI 年率', country: 'US', importance: 'high' as const,
  periodKey: '2026-M10', scheduledDate: '2026-11-13', actual: '3.2%', previous: '3.0%', consensus: '3.1%', source: '[secret]'
}
const values = { actual: '3.2%', consensus: '3.1%', previous: '3.0%' }

function usageOf(invokeResult: unknown): Promise<Record<string, unknown>> {
  const database = new DatabaseSync(':memory:')
  migrateMacroCalendarSchema(database as never, (sql) => database.exec(sql))
  const usage: Array<Record<string, unknown>> = []
  const generator = createCalendarInterpretationGenerator({
    database, now: () => now,
    count: (line) => usage.push(line as unknown as Record<string, unknown>),
    invoke: async () => invokeResult as never
  })
  return generator.generate({
    eventKey: facts.eventKey, family: 'CPI', importance: 'high', locale: 'zh-CN', values,
    buildEnvelope: () => buildCalendarInterpretationEnvelope({ event: facts, history: [] }),
    trigger: 'request'
  }).then(() => {
    database.close()
    return usage.at(-1)!
  })
}

describe('失败现场：状态码 / 传输归类 / 服务端原话（脱敏截断）', () => {
  it('401：带 httpStatus 401 与服务端原话，原话里的 key 被抹掉', async () => {
    const line = await usageOf({
      ok: false, errorCode: 'provider-error', httpStatus: 401,
      responseBodyPreview: '{"error":{"message":"Incorrect API key provided: sk-proj-AAAABBBBCCCCDDDDEEEEFFFF"}}',
      trace: { taskId: 't', providerId: 'deepseek', modelId: 'deepseek-flash', durationMs: 1 }
    })
    expect(line).toMatchObject({
      state: 'failed', failureCode: 'provider-error', upstreamCode: 'provider-error',
      providerId: 'deepseek', modelId: 'deepseek-flash', httpStatus: 401
    })
    const preview = String(line.bodyPreview ?? '')
    expect(preview, '服务端原话要留下（401 与 402 的区别在这里）').toContain('Incorrect API key')
    expect(preview, '凭据不许进日志').not.toContain('sk-proj-AAAABBBBCCCCDDDDEEEEFFFF')
  })

  it('超时（没收到响应）：httpStatus 写 none，failureCode=timeout', async () => {
    const line = await usageOf({
      ok: false, errorCode: 'timeout', transportErrorKind: 'timeout',
      trace: { taskId: 't', providerId: 'deepseek', modelId: 'deepseek-flash', durationMs: 1 }
    })
    expect(line).toMatchObject({ state: 'failed', failureCode: 'timeout', httpStatus: 'none',
      transportErrorKind: 'timeout' })
  })

  it('连接层抛错：没响应也写 none，传输归类说明是 DNS / 拒连 / TLS 哪一档', async () => {
    const line = await usageOf({
      ok: false, errorCode: 'provider-error', transportErrorKind: 'dns',
      trace: { taskId: 't', providerId: 'deepseek', modelId: 'deepseek-flash', durationMs: 1 }
    })
    expect(line).toMatchObject({ state: 'failed', failureCode: 'provider-error',
      httpStatus: 'none', transportErrorKind: 'dns' })
    // 没有响应体时不出这个键（不是空串）：与「服务端什么都没说」区分得开。
    expect(line).not.toHaveProperty('bodyPreview')
  })
})
