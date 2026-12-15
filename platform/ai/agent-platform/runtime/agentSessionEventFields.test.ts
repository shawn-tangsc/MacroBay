import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createAgentPlatformDatabase, type AgentPlatformDatabase } from '../db/createAgentPlatformDatabase'
import {
  appendAgentSessionEvents,
  listAgentSessionEventsByEpoch,
  type AgentSessionEventRecord,
  type NewAgentSessionEvent
} from '../repositories/agentSessionEvents'
import { AgentSessionEventRecorder } from './agentSessionEventRecorder'

const NOW = '2026-12-03T09:00:00.000Z'

function withDatabase(run: (database: AgentPlatformDatabase) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'agent-session-event-fields-'))
  const database = createAgentPlatformDatabase(join(dir, 'agents.sqlite'))
  try {
    run(database)
  } finally {
    try {
      database.connection.close()
    } catch {
      // 用例可能自己关过
    }
    rmSync(dir, { recursive: true, force: true })
  }
}

function rowsOf(database: AgentPlatformDatabase, sessionId = 'session-1'): AgentSessionEventRecord[] {
  return listAgentSessionEventsByEpoch(database, { sessionId, runtimeEpoch: 'epoch-1' })
}

function recorderOn(
  database: AgentPlatformDatabase,
  options: {
    monotonic?: () => number
    append?: (events: readonly NewAgentSessionEvent[]) => { inserted: number; skipped: number }
    maxQueuedEvents?: number
  } = {}
): AgentSessionEventRecorder {
  return new AgentSessionEventRecorder({
    append: options.append ?? ((events) => appendAgentSessionEvents(database, events)),
    now: () => NOW,
    createEpoch: () => 'epoch-1',
    ...(options.monotonic === undefined ? {} : { monotonicNow: options.monotonic }),
    ...(options.maxQueuedEvents === undefined ? {} : { maxQueuedEvents: options.maxQueuedEvents })
  })
}

describe('§3.7 ②：每一步花了多久', () => {
  it('从看到这次调用到看到它的结果，取单调时钟差', () => {
    withDatabase((database) => {
      let clock = 1000
      const recorder = recorderOn(database, { monotonic: () => clock })

      recorder.recordChunk(
        { type: 'tool-input-start', sessionId: 'session-1', toolCallId: 'call-1', toolName: 'web_search' },
        'run-1'
      )
      clock = 1735
      recorder.recordChunk(
        { type: 'tool-input-available', sessionId: 'session-1', toolCallId: 'call-1', toolName: 'web_search', input: { q: 'x' } },
        'run-1'
      )
      clock = 2680
      recorder.recordChunk(
        { type: 'tool-output-available', sessionId: 'session-1', toolCallId: 'call-1', output: { ok: true } },
        'run-1'
      )

      const result = rowsOf(database).find((row) => row.kind === 'tool-result')
      // 起点是第一次看到这个 toolCallId（input-start，1000），不是 input-available（1735）。
      expect(result?.payload.durationMs).toBe(1680)
    })
  })

  it('不许拿 created_at 相减：本条用例里所有事件的 created_at 都相同', () => {
    withDatabase((database) => {
      let clock = 0
      const recorder = recorderOn(database, { monotonic: () => clock })
      recorder.recordChunk(
        { type: 'tool-input-available', sessionId: 'session-1', toolCallId: 'call-1', toolName: 't', input: {} },
        'run-1'
      )
      clock = 42
      recorder.recordChunk(
        { type: 'tool-output-available', sessionId: 'session-1', toolCallId: 'call-1', output: {} },
        'run-1'
      )
      const rows = rowsOf(database)
      // 同一毫秒落库（created_at 全等），但耗时仍然是 42 —— 证明它取的不是时间戳之差。
      expect(new Set(rows.map((row) => row.createdAt)).size).toBe(1)
      expect(rows.find((row) => row.kind === 'tool-result')?.payload.durationMs).toBe(42)
    })
  })

  it('只看到结果、没看到开始（重连后接手）→ 不给这个数，宁缺不许错', () => {
    withDatabase((database) => {
      const recorder = recorderOn(database, { monotonic: () => 10 })
      recorder.recordChunk(
        { type: 'tool-output-available', sessionId: 'session-1', toolCallId: 'call-orphan', output: {} },
        'run-1'
      )
      const row = rowsOf(database).find((item) => item.kind === 'tool-result')
      expect(row).toBeDefined()
      expect('durationMs' in (row?.payload ?? {})).toBe(false)
    })
  })

  it('产品工具自带 durationMs 时不被记录器覆盖（它量的是真耗时）', () => {
    withDatabase((database) => {
      let clock = 0
      const recorder = recorderOn(database, { monotonic: () => clock })
      recorder.recordChunk(
        { type: 'product-tool-call-start', sessionId: 'session-1', toolCallId: 'p-1', productId: 'prod', toolName: 't' },
        'run-1'
      )
      clock = 999
      recorder.recordChunk(
        {
          type: 'product-tool-call-finish',
          sessionId: 'session-1',
          toolCallId: 'p-1',
          productId: 'prod',
          toolName: 't',
          status: 'completed',
          durationMs: 120
        },
        'run-1'
      )
      expect(rowsOf(database).find((row) => row.kind === 'tool-result')?.payload.durationMs).toBe(120)
    })
  })
})

describe('§3.7 ③：落库被跳过就写缺口诊断', () => {
  it('队列上限丢批后，补一条 seq-gap 说明缺了哪一段（两端都含）', () => {
    withDatabase((database) => {
      let failing = true
      const recorder = recorderOn(database, {
        maxQueuedEvents: 1,
        append: (events) => {
          if (failing) throw new Error('database is locked')
          return appendAgentSessionEvents(database, events)
        }
      })

      // 两次失败：第二条进队后触发上限，最旧的 seq 0 被丢掉。
      recorder.recordChunk({ type: 'tool-input-available', sessionId: 'session-1', toolCallId: 'a', toolName: 't', input: {} }, 'run-1')
      recorder.recordChunk({ type: 'tool-input-available', sessionId: 'session-1', toolCallId: 'b', toolName: 't', input: {} }, 'run-1')
      expect(recorder.getStatus().dropped).toBeGreaterThan(0)

      failing = false
      recorder.recordChunk({ type: 'tool-input-available', sessionId: 'session-1', toolCallId: 'c', toolName: 't', input: {} }, 'run-1')
      recorder.flushNow()

      const gap = rowsOf(database).find(
        (row) => row.kind === 'runtime-diagnostic' && row.payload.subtype === 'seq-gap'
      )
      expect(gap).toBeDefined()
      expect(gap?.payload).toMatchObject({ fromSeq: 0, toSeq: 0 })
    })
  })

  it('没有丢批就不许凭空写缺口', () => {
    withDatabase((database) => {
      const recorder = recorderOn(database)
      recorder.recordChunk({ type: 'tool-input-available', sessionId: 'session-1', toolCallId: 'a', toolName: 't', input: {} }, 'run-1')
      recorder.recordTurnEnd({ sessionId: 'session-1', turnId: 'run-1', outcome: 'success' })
      const gaps = rowsOf(database).filter(
        (row) => row.kind === 'runtime-diagnostic' && row.payload.subtype === 'seq-gap'
      )
      expect(gaps).toHaveLength(0)
    })
  })
})

describe('§3.7 ①：引用只收本轮已落库的 seq', () => {
  function seedTurn(recorder: AgentSessionEventRecorder): void {
    recorder.recordTurnStart({ sessionId: 'session-1', turnId: 'run-1', runId: 'run-1', cause: 'reader' })
    recorder.recordChunk(
      { type: 'tool-input-available', sessionId: 'session-1', toolCallId: 'call-1', toolName: 'web_search', input: {} },
      'run-1'
    )
  }

  it('stepSeq 落在本轮 seq 里 → 写进 assistant-text，值归一到数字/单位', () => {
    withDatabase((database) => {
      const recorder = recorderOn(database)
      seedTurn(recorder)
      recorder.recordTurnEnd({
        sessionId: 'session-1',
        turnId: 'run-1',
        outcome: 'success',
        assistantText: '结论：27.8%',
        modelId: 'p:m',
        citations: [{ stepSeq: 1, value: 27.8, unit: '%' }]
      })

      const text = rowsOf(database).find((row) => row.kind === 'assistant-text')
      expect(text?.payload).toMatchObject({ text: '结论：27.8%', citations: [{ stepSeq: 1, value: 27.8, unit: '%' }] })
    })
  })

  it('stepSeq 不在本轮 → 丢掉那条、记一条诊断，assistant-text 不带 citations', () => {
    withDatabase((database) => {
      const recorder = recorderOn(database)
      seedTurn(recorder)
      recorder.recordTurnEnd({
        sessionId: 'session-1',
        turnId: 'run-1',
        outcome: 'success',
        assistantText: '结论：27.8%',
        citations: [{ stepSeq: 99, value: 27.8 }]
      })

      const rows = rowsOf(database)
      const dropped = rows.find(
        (row) => row.kind === 'runtime-diagnostic' && row.payload.subtype === 'citations-dropped'
      )
      expect(dropped?.payload).toMatchObject({ rejectedStepSeqs: [99] })
      const text = rows.find((row) => row.kind === 'assistant-text')
      // 不写空数组：那样等于替模型声明「它说没用任何步」。
      expect(text?.payload).not.toHaveProperty('citations')
      // 诊断排在文本之前，读者在过程流里先看到「有几条没对上」。
      expect(rows.indexOf(dropped!)).toBeLessThan(rows.indexOf(text!))
    })
  })

  it('没有声明 → 一个字段都不写（不是空数组，也不猜）', () => {
    withDatabase((database) => {
      const recorder = recorderOn(database)
      seedTurn(recorder)
      recorder.recordTurnEnd({
        sessionId: 'session-1',
        turnId: 'run-1',
        outcome: 'success',
        assistantText: '结论'
      })
      expect(rowsOf(database).find((row) => row.kind === 'assistant-text')?.payload).not.toHaveProperty('citations')
    })
  })

  it('value 不是有限数、unit 是空白 → 那两项去掉，stepSeq 仍然有效', () => {
    withDatabase((database) => {
      const recorder = recorderOn(database)
      seedTurn(recorder)
      recorder.recordTurnEnd({
        sessionId: 'session-1',
        turnId: 'run-1',
        outcome: 'success',
        assistantText: '结论',
        citations: [{ stepSeq: 1, value: Number.NaN, unit: '   ' }]
      })
      expect(rowsOf(database).find((row) => row.kind === 'assistant-text')?.payload.citations).toEqual([
        { stepSeq: 1 }
      ])
    })
  })

  it('上一轮的 seq 不能拿来引用（只用本轮的 seq 校验）', () => {
    withDatabase((database) => {
      const recorder = recorderOn(database)
      // 第一轮占掉 seq 0、1
      seedTurn(recorder)
      recorder.recordTurnEnd({ sessionId: 'session-1', turnId: 'run-1', outcome: 'success', assistantText: 'A' })
      // 第二轮只有 seq 2、3
      recorder.recordTurnStart({ sessionId: 'session-1', turnId: 'run-2', runId: 'run-2', cause: 'reader' })
      recorder.recordChunk(
        { type: 'tool-input-available', sessionId: 'session-1', toolCallId: 'call-2', toolName: 't', input: {} },
        'run-2'
      )
      recorder.recordTurnEnd({
        sessionId: 'session-1',
        turnId: 'run-2',
        outcome: 'success',
        assistantText: 'B',
        citations: [{ stepSeq: 1 }]
      })

      const rows = rowsOf(database).filter((row) => row.kind === 'assistant-text')
      const second = rows[1]
      expect(second?.payload).not.toHaveProperty('citations')
      expect(
        rowsOf(database).some(
          (row) => row.payload.subtype === 'citations-dropped'
        )
      ).toBe(true)
    })
  })
})
