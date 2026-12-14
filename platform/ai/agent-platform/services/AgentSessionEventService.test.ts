import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createAgentPlatformDatabase, type AgentPlatformDatabase } from '../db/createAgentPlatformDatabase'
import {
  appendAgentSessionEvents,
  listAgentSessionEventEpochs,
  listAgentSessionEventsByEpoch,
  listAgentSessionEventsBySeqRange,
  readAgentSessionEventLedgerSince,
  type NewAgentSessionEvent
} from '../repositories/agentSessionEvents'
import type { AgentEntity } from '../schemas/agentSchemas'
import type { AgentSessionEntity } from '../schemas/sessionSchemas'
import type { AgentWorkspaceEntity } from '../schemas/workspaceSchemas'
import { createAgentStoreState, type AgentStoreState } from '../store/agentStore'
import { createAgentIpcHandlers } from '../../../desktop/main/agentIpcHandlers'
import { AgentSessionEventService } from './AgentSessionEventService'
import { createAgentPlatformServices } from './agentServices'
import type { AgentPlatformStateStore } from './agentServiceTypes'

const NOW = '2026-12-03T09:00:00.000Z'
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

function agent(id = 'agent-1'): AgentEntity {
  return {
    id,
    type: 'claude-code',
    name: 'Code Assistant',
    instructions: '',
    model: 'provider-1:chat-model',
    modelName: 'Chat Model',
    configuration: { permission_mode: 'default' },
    createdAt,
    updatedAt: createdAt,
    orderKey: '0001'
  }
}

function session(id: string, agentId = 'agent-1'): AgentSessionEntity {
  return {
    id,
    agentId,
    name: id,
    workspaceId: workspace.id,
    workspace,
    orderKey: id,
    createdAt,
    updatedAt: createdAt
  }
}

function storeOf(sessions: AgentSessionEntity[]): AgentPlatformStateStore {
  const state = createAgentStoreState({
    agents: [agent()],
    sessions,
    workspaces: [workspace],
    messagesBySessionId: Object.fromEntries(sessions.map((item) => [item.id, []]))
  })
  return {
    getState: async () => state,
    update: async () => state,
    replace: async () => state
  }
}

function withDatabase(run: (context: { path: string; database: AgentPlatformDatabase }) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'agent-session-event-service-'))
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
        // 用例可能自己关过
      }
      rmSync(dir, { recursive: true, force: true })
    }
  })()
}

function event(overrides: Partial<NewAgentSessionEvent> = {}): NewAgentSessionEvent {
  return {
    sessionId: 'session-1',
    runtimeEpoch: 'epoch-1',
    seq: 0,
    kind: 'turn-start',
    turnId: 'run-1',
    payload: { marker: 'x' },
    createdAt: NOW,
    ...overrides
  }
}

function serviceFor(database: AgentPlatformDatabase, sessions = [session('session-1')]): AgentSessionEventService {
  return new AgentSessionEventService(storeOf(sessions), {
    sessionEvents: {
      listByEpoch: (input) => listAgentSessionEventsByEpoch(database, input),
      listBySeqRange: (input) => listAgentSessionEventsBySeqRange(database, input),
      listEpochs: (input) => listAgentSessionEventEpochs(database, input),
      // 与生产接线同一份（`composition/repositories.ts`）：界面靠这个基准把「早于过程记录上线」
      // 和「从没记过」分开，测试适配器不给它，就等于替生产值了一个 null。
      ledgerSince: () => readAgentSessionEventLedgerSince(database)
    }
  })
}

describe('过程账本只读面：一段与区间', () => {
  it('两段 epoch 各自按 seq 有序，epoch 清单两段都在、最近一段在前', async () => {
    await withDatabase(async ({ database }) => {
      appendAgentSessionEvents(database, [
        event({ runtimeEpoch: 'epoch-1', seq: 1, createdAt: '2026-12-03T08:00:05.000Z' }),
        event({ runtimeEpoch: 'epoch-1', seq: 0, createdAt: '2026-12-03T08:00:01.000Z' }),
        event({ runtimeEpoch: 'epoch-1', seq: 2, createdAt: '2026-12-03T08:00:09.000Z' }),
        event({ runtimeEpoch: 'epoch-2', seq: 0, createdAt: '2026-12-03T09:10:00.000Z' }),
        event({ runtimeEpoch: 'epoch-2', seq: 1, createdAt: '2026-12-03T09:10:04.000Z' })
      ])
      const service = serviceFor(database)

      const first = await service.listByEpoch({ sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      expect(first.ok).toBe(true)
      if (first.ok) expect(first.events.map((row) => row.seq)).toEqual([0, 1, 2])

      const second = await service.listByEpoch({ sessionId: 'session-1', runtimeEpoch: 'epoch-2' })
      expect(second.ok).toBe(true)
      if (second.ok) expect(second.events.map((row) => row.seq)).toEqual([0, 1])

      const epochs = await service.listEpochs({ sessionId: 'session-1' })
      expect(epochs.ok).toBe(true)
      if (epochs.ok) {
        expect(epochs.epochs.map((row) => row.runtimeEpoch)).toEqual(['epoch-2', 'epoch-1'])
        expect(epochs.epochs.map((row) => row.eventCount)).toEqual([2, 3])
        expect(epochs.epochs[1]).toMatchObject({ firstSeq: 0, lastSeq: 2 })
      }
    })
  })

  it('seq 区间两端都含（折起的一段展开就是这个调用）', async () => {
    await withDatabase(async ({ database }) => {
      appendAgentSessionEvents(
        database,
        [0, 1, 2, 3, 4].map((seq) => event({ seq }))
      )
      const service = serviceFor(database)

      const range = await service.listBySeqRange({
        sessionId: 'session-1',
        runtimeEpoch: 'epoch-1',
        fromSeq: 1,
        toSeq: 3
      })
      expect(range.ok).toBe(true)
      if (range.ok) expect(range.events.map((row) => row.seq)).toEqual([1, 2, 3])
    })
  })

  it('跨会话读不到别人的事件：同一个 epoch 名也只回自己那一段', async () => {
    await withDatabase(async ({ database }) => {
      appendAgentSessionEvents(database, [
        event({ sessionId: 'session-1', seq: 0, payload: { owner: 'one' } }),
        event({ sessionId: 'session-2', seq: 0, payload: { owner: 'two' } })
      ])
      const service = serviceFor(database, [session('session-1'), session('session-2')])

      const one = await service.listByEpoch({ sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      expect(one.ok).toBe(true)
      if (one.ok) {
        expect(one.events).toHaveLength(1)
        expect(one.events[0]?.payload).toEqual({ owner: 'one' })
      }
    })
  })
})

describe('过程账本只读面：空与读不到必须分开', () => {
  it('会话在、这一段确实没有事件 → ok:true 且空数组（不是错误）', async () => {
    await withDatabase(async ({ database }) => {
      const service = serviceFor(database)
      const result = await service.listByEpoch({ sessionId: 'session-1', runtimeEpoch: 'epoch-never-used' })
      expect(result).toEqual({ ok: true, events: [] })
      const epochs = await service.listEpochs({ sessionId: 'session-1' })
      // 整份结果照新契约比对：空清单之外还必须带上「过程记录从什么时候开始」这个基准。
      // 它不是可选装饰——界面靠它把「早于过程记录上线」和「从没记过」分开说；
      // 这里要求非空，是为了让这条用例真的能红：基准被丢掉（回落成 null）时它会立刻失败。
      const ledgerSince = readAgentSessionEventLedgerSince(database)
      expect(ledgerSince).not.toBeNull()
      expect(epochs).toEqual({ ok: true, epochs: [], ledgerSince })
    })
  })

  it('会话不在 → session-not-found，不是空数组', async () => {
    await withDatabase(async ({ database }) => {
      const service = serviceFor(database)
      const result = await service.listByEpoch({ sessionId: 'session-missing', runtimeEpoch: 'epoch-1' })
      expect(result).toEqual({ ok: false, reason: 'session-not-found' })
      expect(await service.listEpochs({ sessionId: 'session-missing' })).toEqual({
        ok: false,
        reason: 'session-not-found'
      })
    })
  })

  it('账本表不在 → ledger-unavailable（库没跑过建表迁移）', async () => {
    await withDatabase(async ({ database }) => {
      database.connection.exec('drop table agent_session_events')
      const service = serviceFor(database)
      const result = await service.listByEpoch({ sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      expect(result).toEqual({ ok: false, reason: 'ledger-unavailable' })
    })
  })

  it('账本版本比这个 build 新 → ledger-schema-future，不按自己的列形状硬读', async () => {
    await withDatabase(async ({ database }) => {
      database.connection
        .prepare('update agent_platform_state_entries set value_json = ? where key = ?')
        .run('{"version":99}', 'agent_session_event_ledger')
      const service = serviceFor(database)
      expect(await service.listByEpoch({ sessionId: 'session-1', runtimeEpoch: 'epoch-1' })).toEqual({
        ok: false,
        reason: 'ledger-schema-future'
      })
      expect(await service.listEpochs({ sessionId: 'session-1' })).toEqual({
        ok: false,
        reason: 'ledger-schema-future'
      })
    })
  })

  it('账本版本那一行读不出 → ledger-version-unreadable，不猜', async () => {
    await withDatabase(async ({ database }) => {
      database.connection
        .prepare('update agent_platform_state_entries set value_json = ? where key = ?')
        .run('not-json', 'agent_session_event_ledger')
      const service = serviceFor(database)
      expect(await service.listByEpoch({ sessionId: 'session-1', runtimeEpoch: 'epoch-1' })).toEqual({
        ok: false,
        reason: 'ledger-version-unreadable'
      })
    })
  })

  it('参数不成形 → invalid-input，不当事「没有这一段」', async () => {
    await withDatabase(async ({ database }) => {
      const service = serviceFor(database)
      expect(await service.listByEpoch({ sessionId: 'session-1', runtimeEpoch: '  ' })).toEqual({
        ok: false,
        reason: 'invalid-input',
        detail: 'runtime-epoch'
      })
      expect(
        await service.listBySeqRange({ sessionId: 'session-1', runtimeEpoch: 'epoch-1', fromSeq: 5, toSeq: 2 })
      ).toEqual({ ok: false, reason: 'invalid-input', detail: 'seq-range' })
    })
  })

  it('没有注入读侧适配器 → ledger-unavailable（不静默当空）', async () => {
    const service = new AgentSessionEventService(storeOf([session('session-1')]), {})
    expect(await service.listByEpoch({ sessionId: 'session-1', runtimeEpoch: 'epoch-1' })).toEqual({
      ok: false,
      reason: 'ledger-unavailable'
    })
  })
})

describe('过程账本只读面：走到 handler 那一层（主进程入口）', () => {
  it('两段 epoch 都能经 handler 读到，各自按 seq 有序；区间读两端都含', async () => {
    await withDatabase(async ({ database }) => {
      appendAgentSessionEvents(database, [
        event({ runtimeEpoch: 'epoch-1', seq: 0, createdAt: '2026-12-03T08:00:00.000Z' }),
        event({ runtimeEpoch: 'epoch-1', seq: 1, createdAt: '2026-12-03T08:00:02.000Z' }),
        event({ runtimeEpoch: 'epoch-2', seq: 0, createdAt: '2026-12-03T09:10:00.000Z' })
      ])
      const store = storeOf([session('session-1')])
      const services = createAgentPlatformServices(store, {
        queries: {
          sessionEvents: {
            listByEpoch: (input) => listAgentSessionEventsByEpoch(database, input),
            listBySeqRange: (input) => listAgentSessionEventsBySeqRange(database, input),
            listEpochs: (input) => listAgentSessionEventEpochs(database, input)
          }
        }
      })
      const handlers = createAgentIpcHandlers(services)

      const epochs = await handlers.listSessionEventEpochs('session-1')
      expect(epochs.ok).toBe(true)
      if (epochs.ok) expect(epochs.epochs.map((row) => row.runtimeEpoch)).toEqual(['epoch-2', 'epoch-1'])

      const first = await handlers.listSessionEvents('session-1', { runtimeEpoch: 'epoch-1' })
      expect(first.ok).toBe(true)
      if (first.ok) expect(first.events.map((row) => row.seq)).toEqual([0, 1])

      const second = await handlers.listSessionEvents('session-1', { runtimeEpoch: 'epoch-2' })
      expect(second.ok).toBe(true)
      if (second.ok) expect(second.events.map((row) => row.seq)).toEqual([0])

      const range = await handlers.listSessionEventsBySeqRange('session-1', {
        runtimeEpoch: 'epoch-1',
        fromSeq: 0,
        toSeq: 1
      })
      expect(range.ok).toBe(true)
      if (range.ok) expect(range.events.map((row) => row.seq)).toEqual([0, 1])
    })
  })

  it('handler 把读不到的原因原样交出去，不吞成空数组', async () => {
    await withDatabase(async ({ database }) => {
      const store = storeOf([session('session-1')])
      const services = createAgentPlatformServices(store, {
        queries: {
          sessionEvents: {
            listByEpoch: (input) => listAgentSessionEventsByEpoch(database, input),
            listBySeqRange: (input) => listAgentSessionEventsBySeqRange(database, input),
            listEpochs: (input) => listAgentSessionEventEpochs(database, input)
          }
        }
      })
      const handlers = createAgentIpcHandlers(services)

      expect(await handlers.listSessionEvents('session-1', {})).toEqual({
        ok: false,
        reason: 'invalid-input',
        detail: 'runtime-epoch'
      })
      expect(await handlers.listSessionEventEpochs('session-other')).toEqual({
        ok: false,
        reason: 'session-not-found'
      })
    })
  })
})
