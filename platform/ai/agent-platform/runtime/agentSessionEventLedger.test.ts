import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createAgentPlatformDatabase, type AgentPlatformDatabase } from '../db/createAgentPlatformDatabase'
import {
  appendAgentSessionEvents,
  listAgentSessionEventsByEpoch,
  type AgentSessionEventRecord
} from '../repositories/agentSessionEvents'
import type { AgentEntity } from '../schemas/agentSchemas'
import type { AgentSessionEntity } from '../schemas/sessionSchemas'
import type { AgentWorkspaceEntity } from '../schemas/workspaceSchemas'
import { createAgentStoreState, type AgentStoreState } from '../store/agentStore'
import { AgentSessionRuntimeService } from './AgentSessionRuntimeService'
import { AgentSessionEventRecorder } from './agentSessionEventRecorder'
import type { AgentChatRuntimeRequest, AgentChatRuntimeResult } from './agentChatRuntime'
import { markChannelSession, resetChannelSessions } from './channelToolApproval'
import { ToolApprovalRegistry } from './policy'
import { RuntimeDriverRegistry } from './RuntimeDriverRegistry'
import type { AgentRuntimeDriver } from './runtimeTypes'

const NOW = '2026-12-02T10:00:00.000Z'
const createdAt = '2026-01-01T00:00:00.000Z'

const workspace: AgentWorkspaceEntity = {
  id: 'workspace-1',
  name: 'Workspace',
  path: '/tmp/workspace',
  type: 'user',
  orderKey: '0001',
  createdAt,
  updatedAt: createdAt
}

const agent: AgentEntity = {
  id: 'agent-1',
  type: 'claude-code',
  name: 'Code Assistant',
  instructions: 'Answer as a concise code assistant.',
  model: 'provider-1:chat-model',
  modelName: 'Chat Model',
  configuration: { permission_mode: 'default' },
  createdAt,
  updatedAt: createdAt,
  orderKey: '0001'
}

const session: AgentSessionEntity = {
  id: 'session-1',
  agentId: 'agent-1',
  name: 'Session',
  workspaceId: workspace.id,
  workspace,
  orderKey: '0001',
  createdAt,
  updatedAt: createdAt
}

function createState(): AgentStoreState {
  return createAgentStoreState({
    agents: [agent],
    sessions: [session],
    workspaces: [workspace],
    messagesBySessionId: { 'session-1': [] },
    activeAgentId: 'agent-1',
    activeSessionId: 'session-1'
  })
}

function createResult(
  request: AgentChatRuntimeRequest,
  status: 'success' | 'paused' | 'error' = 'success',
  text = 'The answer is 42.'
): AgentChatRuntimeResult {
  const userMessage = {
    id: `user-${request.runId ?? 'default'}`,
    sessionId: request.sessionId,
    role: 'user' as const,
    data: { parts: [{ type: 'text' as const, text: request.text }] },
    searchableText: request.text,
    status: 'success' as const,
    modelId: null,
    modelSnapshot: null,
    stats: null,
    runtimeResumeToken: null,
    createdAt,
    updatedAt: createdAt
  }
  const assistantMessage = {
    id: `assistant-${request.runId ?? 'default'}`,
    sessionId: request.sessionId,
    role: 'assistant' as const,
    data: { parts: [{ type: 'text' as const, text }] },
    searchableText: text,
    status,
    modelId: agent.model,
    modelSnapshot: { id: 'chat-model', name: 'Chat Model', provider: 'provider-1' },
    stats: { totalTokens: 120, promptTokens: 80, completionTokens: 40 },
    runtimeResumeToken: `resume:${request.runId ?? 'default'}`,
    createdAt,
    updatedAt: createdAt
  }
  return {
    state: createState(),
    userMessage,
    assistantMessage
  }
}

function withDatabase(run: (context: { path: string; database: AgentPlatformDatabase }) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'agent-session-events-wiring-'))
  const path = join(dir, 'agents.sqlite')
  let database: AgentPlatformDatabase | undefined
  return (async () => {
    try {
      database = createAgentPlatformDatabase(path)
      await run({ path, database })
    } finally {
      try {
        database?.connection.close()
      } catch {
        // 用例可能自己关过（模拟重启）。
      }
      rmSync(dir, { recursive: true, force: true })
    }
  })()
}

/** 驱动：发两个块（一次工具调用 + 一次工具结果）后正常返回。 */
function createChunkDriver(runtimeRef: { current: AgentSessionRuntimeService | null }): AgentRuntimeDriver {
  return {
    sendMessage: async (request) => {
      runtimeRef.current?.emitChunk({
        type: 'tool-input-available',
        sessionId: request.sessionId,
        toolCallId: 'call-1',
        toolName: 'web_search',
        input: { query: 'macro' }
      })
      runtimeRef.current?.emitChunk({
        type: 'tool-output-available',
        sessionId: request.sessionId,
        toolCallId: 'call-1',
        output: { rows: 3 }
      })
      return createResult(request, 'success')
    },
    cancelMessage: () => true,
    cancelSession: () => true
  }
}

function createService(input: {
  driver: AgentRuntimeDriver
  ledger?: AgentSessionEventRecorder
  toolApprovalRegistry?: ToolApprovalRegistry
}): AgentSessionRuntimeService {
  const registry = new RuntimeDriverRegistry()
  registry.register('claude-code', input.driver)
  return new AgentSessionRuntimeService({
    getAgentState: async () => createState(),
    driverRegistry: registry,
    ...(input.ledger === undefined ? {} : { eventLedger: input.ledger }),
    ...(input.toolApprovalRegistry === undefined ? {} : { toolApprovalRegistry: input.toolApprovalRegistry }),
    now: () => NOW
  })
}

function kindsOf(rows: readonly AgentSessionEventRecord[]): string[] {
  return rows.map((row) => row.kind)
}

afterEach(() => {
  resetChannelSessions()
  vi.useRealTimers()
})

describe('过程账本接线：一轮完整过程 + 重启读回', () => {
  it('轮次开始 → 工具调用 → 工具结果 → 文本 → 轮次结束，关掉库再打开顺序与内容不变', async () => {
    await withDatabase(async ({ path, database }) => {
      const runtimeRef: { current: AgentSessionRuntimeService | null } = { current: null }
      const recorder = new AgentSessionEventRecorder({
        append: (events) => appendAgentSessionEvents(database, events),
        now: () => NOW,
        createEpoch: () => 'epoch-1'
      })
      const runtime = createService({ driver: createChunkDriver(runtimeRef), ledger: recorder })
      runtimeRef.current = runtime

      await runtime.sendMessage({
        agentId: 'agent-1',
        sessionId: 'session-1',
        text: 'Look up macro.',
        runId: 'run-1'
      })

      const rows = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      expect(kindsOf(rows)).toEqual(['turn-start', 'tool-call', 'tool-result', 'assistant-text', 'turn-end'])
      // 顺序只看 seq，不看时间。
      expect(rows.map((row) => row.seq)).toEqual([0, 1, 2, 3, 4])
      expect(rows.every((row) => row.turnId === 'run-1')).toBe(true)
      expect(rows[0]?.payload).toMatchObject({ turnId: 'run-1', runId: 'run-1', cause: 'reader' })
      expect(rows[1]?.payload).toMatchObject({ source: 'runtime', toolName: 'web_search' })
      expect(rows[2]?.payload).toMatchObject({ status: 'ok', toolCallId: 'call-1' })
      expect(rows[3]?.payload).toMatchObject({ text: 'The answer is 42.', modelId: agent.model })
      expect(rows[4]?.payload).toMatchObject({ outcome: 'success', stopReasonKind: null })

      // 关掉再打开：那轮过程还在，仍按 seq 读回。
      database.connection.close()
      const reopened = createAgentPlatformDatabase(path)
      try {
        const afterRestart = listAgentSessionEventsByEpoch(reopened, {
          sessionId: 'session-1',
          runtimeEpoch: 'epoch-1'
        })
        expect(kindsOf(afterRestart)).toEqual(kindsOf(rows))
        expect(afterRestart.map((row) => row.payload)).toEqual(rows.map((row) => row.payload))
      } finally {
        reopened.connection.close()
      }
    })
  })

  it('新进程是新的 epoch：序号从 0 重来，旧 epoch 一行不动', async () => {
    await withDatabase(async ({ database }) => {
      const first = new AgentSessionEventRecorder({
        append: (events) => appendAgentSessionEvents(database, events),
        now: () => NOW,
        createEpoch: () => 'epoch-1'
      })
      first.recordTurnStart({ sessionId: 'session-1', turnId: 'run-1', runId: 'run-1', cause: 'reader' })
      first.recordTurnEnd({ sessionId: 'session-1', turnId: 'run-1', outcome: 'success' })

      const second = new AgentSessionEventRecorder({
        append: (events) => appendAgentSessionEvents(database, events),
        now: () => NOW,
        createEpoch: () => 'epoch-2'
      })
      second.recordTurnStart({ sessionId: 'session-1', turnId: 'run-2', runId: 'run-2', cause: 'reader' })
      second.recordTurnEnd({ sessionId: 'session-1', turnId: 'run-2', outcome: 'success' })

      const epochOne = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      const epochTwo = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-2' })
      expect(epochOne.map((row) => row.seq)).toEqual([0, 1])
      expect(epochTwo.map((row) => row.seq)).toEqual([0, 1])
      expect(epochOne.every((row) => row.turnId === 'run-1')).toBe(true)
      expect(epochTwo.every((row) => row.turnId === 'run-2')).toBe(true)
    })
  })
})

describe('过程账本接线：失败两条路都要接', () => {
  it('驱动直接抛错：轮次结束时 outcome=error 并带上那句错误', async () => {
    await withDatabase(async ({ database }) => {
      const recorder = new AgentSessionEventRecorder({
        append: (events) => appendAgentSessionEvents(database, events),
        now: () => NOW,
        createEpoch: () => 'epoch-1'
      })
      const throwingDriver: AgentRuntimeDriver = {
        sendMessage: async () => {
          throw new Error('provider connection refused')
        },
        cancelMessage: () => true,
        cancelSession: () => true
      }
      const runtime = createService({ driver: throwingDriver, ledger: recorder })

      await expect(
        runtime.sendMessage({ agentId: 'agent-1', sessionId: 'session-1', text: 'hi', runId: 'run-1' })
      ).rejects.toThrow('provider connection refused')

      const rows = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      expect(kindsOf(rows)).toEqual(['turn-start', 'turn-end'])
      expect(rows[1]?.payload).toMatchObject({ outcome: 'error', stopReasonKind: null })
      expect(JSON.stringify(rows[1]?.payload)).toContain('provider connection refused')
    })
  })

  it('正常返回但结果是失败状态：同样落成 outcome=error，不许漏掉这一类失败', async () => {
    await withDatabase(async ({ database }) => {
      const recorder = new AgentSessionEventRecorder({
        append: (events) => appendAgentSessionEvents(database, events),
        now: () => NOW,
        createEpoch: () => 'epoch-1'
      })
      const failingDriver: AgentRuntimeDriver = {
        sendMessage: async (request) => createResult(request, 'error', '模型调用失败：额度不足'),
        cancelMessage: () => true,
        cancelSession: () => true
      }
      const runtime = createService({ driver: failingDriver, ledger: recorder })

      await runtime.sendMessage({ agentId: 'agent-1', sessionId: 'session-1', text: 'hi', runId: 'run-1' })

      const rows = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      expect(kindsOf(rows)).toEqual(['turn-start', 'assistant-text', 'turn-end'])
      expect(rows[2]?.payload).toMatchObject({ outcome: 'error' })
      // 说明文字在 assistant-text 那行，不在 turn-end 里另编一句。
      expect(rows[1]?.payload).toMatchObject({ text: '模型调用失败：额度不足' })
    })
  })

  it('暂停的一轮带停止原因；成功的一轮不许带', async () => {
    await withDatabase(async ({ database }) => {
      const recorder = new AgentSessionEventRecorder({
        append: (events) => appendAgentSessionEvents(database, events),
        now: () => NOW,
        createEpoch: () => 'epoch-1'
      })
      const pausedDriver: AgentRuntimeDriver = {
        sendMessage: async () => {
          throw new DOMException('Aborted', 'AbortError')
        },
        cancelMessage: () => true,
        cancelSession: () => true
      }
      const runtime = createService({ driver: pausedDriver, ledger: recorder })
      await expect(
        runtime.sendMessage({ agentId: 'agent-1', sessionId: 'session-1', text: 'hi', runId: 'run-1' })
      ).rejects.toThrow()
      const rows = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      // 中止是「已中断」，不许记成成功，也不许记成普通失败。
      expect(rows.at(-1)?.payload).toMatchObject({ outcome: 'paused' })
      // 没人给出停止原因时不许编一个：这一格的 null 就是事实。
      expect(rows.at(-1)?.payload.stopReasonKind).toBeNull()
    })
  })
})

describe('过程账本接线：一头一尾不许落单', () => {
  it('排着的一轮碰上运行时被释放：轮次开始与结束仍然成对，不许只剩一个尾巴', async () => {
    await withDatabase(async ({ database }) => {
      const recorder = new AgentSessionEventRecorder({
        append: (events) => appendAgentSessionEvents(database, events),
        now: () => NOW,
        createEpoch: () => 'epoch-1'
      })
      let releaseFirstTurn!: () => void
      const gate = new Promise<void>((resolve) => {
        releaseFirstTurn = resolve
      })
      const blockingDriver: AgentRuntimeDriver = {
        sendMessage: async (request) => {
          await gate
          return createResult(request, 'success')
        },
        cancelMessage: () => true,
        cancelSession: () => true
      }
      const runtime = createService({ driver: blockingDriver, ledger: recorder })

      // 第一轮占着执行链、第二轮排在它后面。两边的拒绝都当场挂住，避免未处理拒绝。
      const first = runtime
        .sendMessage({ agentId: 'agent-1', sessionId: 'session-1', text: 'first', runId: 'run-1' })
        .catch((error: unknown) => error)
      const second = runtime
        .sendMessage({ agentId: 'agent-1', sessionId: 'session-1', text: 'second', runId: 'run-2' })
        .catch((error: unknown) => error)

      // 释放发生在两轮都跑完之前：第二轮一定看见 disposed。
      await runtime.dispose()
      releaseFirstTurn()
      await Promise.all([first, second])

      const rows = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      const starts = rows.filter((row) => row.kind === 'turn-start').map((row) => row.turnId)
      const ends = rows.filter((row) => row.kind === 'turn-end').map((row) => row.turnId)
      expect(starts.sort()).toEqual(['run-1', 'run-2'])
      // 每一轮都有结束行：不许出现「有开始没结束」或「只有尾巴」。
      expect(ends.sort()).toEqual(starts.sort())
    })
  })
})

describe('过程账本接线：不造假的种类一行都不写', () => {
  it('逐字文本只落一行 assistant-text；compaction / reader-input / upstream-request / session-state 都没有生产者', async () => {
    await withDatabase(async ({ database }) => {
      const runtimeRef: { current: AgentSessionRuntimeService | null } = { current: null }
      const streamingDriver: AgentRuntimeDriver = {
        sendMessage: async (request) => {
          for (const text of ['The ', 'The answer ', 'The answer is 42.']) {
            runtimeRef.current?.emitChunk({
              type: 'assistant-text-update',
              sessionId: request.sessionId,
              runId: request.runId ?? 'run-1',
              text,
              textDelta: text,
              mode: 'replace'
            })
          }
          return createResult(request, 'success')
        },
        cancelMessage: () => true,
        cancelSession: () => true
      }
      const recorder = new AgentSessionEventRecorder({
        append: (events) => appendAgentSessionEvents(database, events),
        now: () => NOW,
        createEpoch: () => 'epoch-1'
      })
      const runtime = createService({ driver: streamingDriver, ledger: recorder })
      runtimeRef.current = runtime

      await runtime.sendMessage({ agentId: 'agent-1', sessionId: 'session-1', text: 'hi', runId: 'run-1' })

      const rows = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      expect(rows.filter((row) => row.kind === 'assistant-text')).toHaveLength(1)
      for (const forbidden of ['compaction', 'reader-input', 'upstream-request', 'session-state'] as const) {
        expect(rows.some((row) => row.kind === forbidden)).toBe(false)
      }
    })
  })
})

describe('过程账本接线：审批只有一个记录点', () => {
  it('请求与裁决各落一行，裁决者是读者时写 user、是手机通道时写 channel', async () => {
    await withDatabase(async ({ database }) => {
      const recorder = new AgentSessionEventRecorder({
        append: (events) => appendAgentSessionEvents(database, events),
        now: () => NOW,
        createEpoch: () => 'epoch-1'
      })
      const toolApprovalRegistry = new ToolApprovalRegistry({ now: () => NOW })
      const runtime = createService({
        driver: {
          sendMessage: async (request) => createResult(request, 'success'),
          cancelMessage: () => true,
          cancelSession: () => true
        },
        ledger: recorder,
        toolApprovalRegistry
      })

      const pending = runtime.requestToolApproval({
        sessionId: 'session-1',
        toolCallId: 'call-9',
        toolName: 'write_file'
      })
      let rows = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      expect(kindsOf(rows)).toEqual(['approval'])
      expect(rows[0]?.payload).toMatchObject({ phase: 'request', toolCallId: 'call-9', toolName: 'write_file' })

      runtime.resolveToolApproval(
        (runtime.listToolApprovals()[0]!.approvalId),
        { behavior: 'deny', message: 'not this time' }
      )
      await pending

      rows = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      expect(kindsOf(rows)).toEqual(['approval', 'approval'])
      expect(rows[1]?.payload).toMatchObject({
        phase: 'decision',
        decision: 'deny',
        decidedBy: 'user',
        message: 'not this time'
      })
    })
  })

  it('手机通道按策略当场拒绝：账本写 decidedBy=channel，不许写成读者批准或读者拒绝', async () => {
    await withDatabase(async ({ database }) => {
      const recorder = new AgentSessionEventRecorder({
        append: (events) => appendAgentSessionEvents(database, events),
        now: () => NOW,
        createEpoch: () => 'epoch-1'
      })
      const runtime = createService({
        driver: {
          sendMessage: async (request) => createResult(request, 'success'),
          cancelMessage: () => true,
          cancelSession: () => true
        },
        ledger: recorder,
        toolApprovalRegistry: new ToolApprovalRegistry({ now: () => NOW })
      })

      markChannelSession('session-1')
      const decision = await runtime.requestToolApproval({
        sessionId: 'session-1',
        toolCallId: 'call-ch',
        toolName: 'bash'
      })
      expect(decision.behavior).toBe('deny')

      const rows = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      expect(kindsOf(rows)).toEqual(['approval', 'approval'])
      expect(rows[1]?.payload).toMatchObject({ phase: 'decision', decision: 'deny', decidedBy: 'channel' })
    })
  })
})

describe('过程账本写不进去：不许打断这一轮，但必须留痕', () => {
  it('写入一直失败时这一轮照常结束，失败次数与原因留在 status 里', async () => {
    const onFailure = vi.fn()
    const recorder = new AgentSessionEventRecorder({
      append: () => {
        throw new Error('database is locked')
      },
      now: () => NOW,
      createEpoch: () => 'epoch-1',
      onFailure
    })
    const runtime = createService({
      driver: {
        sendMessage: async (request) => createResult(request, 'success'),
        cancelMessage: () => true,
        cancelSession: () => true
      },
      ledger: recorder
    })

    const result = await runtime.sendMessage({
      agentId: 'agent-1',
      sessionId: 'session-1',
      text: 'hi',
      runId: 'run-1'
    })
    expect(result.assistantMessage.status).toBe('success')
    expect(onFailure).toHaveBeenCalled()
    const status = recorder.getStatus()
    expect(status.failures).toBeGreaterThan(0)
    expect(status.lastFailure).toContain('database is locked')
    // 队列保住而不是丢掉：库恢复后还能补写。
    expect(status.queued).toBeGreaterThan(0)
  })
})

describe('过程账本重试：序号在入队时定死，重试不换号', () => {
  it('前两次写失败、第三次成功：库里是 0,1,2，没有空号也没有重复', async () => {
    await withDatabase(async ({ database }) => {
      let remainingFailures = 2
      const recorder = new AgentSessionEventRecorder({
        append: (events) => {
          if (remainingFailures > 0) {
            remainingFailures -= 1
            throw new Error('database is locked')
          }
          return appendAgentSessionEvents(database, events)
        },
        now: () => NOW,
        createEpoch: () => 'epoch-1'
      })

      recorder.recordChunk({
        type: 'tool-input-available',
        sessionId: 'session-1',
        toolCallId: 'c1',
        toolName: 'a',
        input: {}
      }, 'turn-1')
      recorder.recordChunk({
        type: 'tool-input-available',
        sessionId: 'session-1',
        toolCallId: 'c2',
        toolName: 'b',
        input: {}
      }, 'turn-1')
      expect(recorder.getStatus().queued).toBe(2)

      recorder.recordChunk({
        type: 'tool-input-available',
        sessionId: 'session-1',
        toolCallId: 'c3',
        toolName: 'c',
        input: {}
      }, 'turn-1')

      const rows = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      expect(rows.map((row) => row.seq)).toEqual([0, 1, 2])
      expect(rows.map((row) => row.payload.toolCallId)).toEqual(['c1', 'c2', 'c3'])
      expect(recorder.getStatus()).toMatchObject({ queued: 0, failures: 2 })
    })
  })
})
