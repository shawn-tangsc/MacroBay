import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createAgentPlatformDatabase, type AgentPlatformDatabase } from '../db/createAgentPlatformDatabase'
import { AGENT_SESSION_EVENTS_VERSION_KEY } from '../db/migrations/agentSessionEventLedger'
import {
  AGENT_SESSION_EVENTS_SCHEMA_VERSION,
  AgentSessionEventRejectedError,
  AgentSessionEventsSchemaError,
  appendAgentSessionEvents,
  listAgentSessionEventsByEpoch,
  listAgentSessionEventsBySeqRange,
  readAgentSessionRuntimeIdentity,
  writeAgentSessionRuntimeIdentity,
  type NewAgentSessionEvent
} from './agentSessionEvents'

const NOW = '2026-12-02T10:00:00.000Z'

function withDatabase(run: (context: { path: string; database: AgentPlatformDatabase }) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'agent-session-events-'))
  const path = join(dir, 'agents.sqlite')
  let database: AgentPlatformDatabase | undefined
  try {
    database = createAgentPlatformDatabase(path)
    run({ path, database })
  } finally {
    // 用例里可能已经自己关过连接（模拟重启），关两次要当无事发生。
    try {
      database?.connection.close()
    } catch {
      // already closed by the test
    }
    rmSync(dir, { recursive: true, force: true })
  }
}

function seedSession(database: AgentPlatformDatabase, sessionId = 'session-1'): void {
  database.connection
    .prepare(
      `insert into agent_workspaces (id, name, path, type, order_key, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?)`
    )
    .run('workspace-1', 'Workspace', '/tmp/workspace', 'user', 'workspace-1', NOW, NOW)
  database.connection
    .prepare(
      `insert into agent_sessions (id, agent_id, name, workspace_id, order_key, created_at, updated_at)
       values (?, null, ?, ?, ?, ?, ?)`
    )
    .run(sessionId, 'Session', 'workspace-1', sessionId, NOW, NOW)
}

function event(overrides: Partial<NewAgentSessionEvent> = {}): NewAgentSessionEvent {
  return {
    sessionId: 'session-1',
    runtimeEpoch: 'epoch-1',
    seq: 1,
    kind: 'tool-call',
    turnId: 'turn-1',
    payload: { tool: 'web_search' },
    createdAt: NOW,
    ...overrides
  }
}

describe('过程事件账本：写入 → 重启 → 读回', () => {
  it('把事件落到库里，关掉再打开仍在，并按 seq 而不是到达时间排', () => {
    withDatabase(({ path, database }) => {
      seedSession(database)
      // 三件事按到达顺序写：seq 2 先到、seq 1 后到、seq 3 最后到。
      // created_at 故意与 seq 相反：按到达时间读就得 [2,1,3]，按 seq 读才是 [1,2,3]。
      appendAgentSessionEvents(database, [
        event({ seq: 2, createdAt: '2026-12-02T10:00:03.000Z', payload: { step: 2 } }),
        event({ seq: 1, createdAt: '2026-12-02T10:00:09.000Z', payload: { step: 1 } }),
        event({ seq: 3, createdAt: '2026-12-02T10:00:05.000Z', payload: { step: 3 } })
      ])
      database.connection.close()

      const reopened = createAgentPlatformDatabase(path)
      try {
        const rows = listAgentSessionEventsByEpoch(reopened, {
          sessionId: 'session-1',
          runtimeEpoch: 'epoch-1'
        })
        expect(rows.map((row) => row.seq)).toEqual([1, 2, 3])
        expect(rows.map((row) => row.payload)).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }])
        expect(rows[0]).toMatchObject({
          sessionId: 'session-1',
          runtimeEpoch: 'epoch-1',
          kind: 'tool-call',
          turnId: 'turn-1'
        })
      } finally {
        reopened.connection.close()
      }
    })
  })
})

describe('过程事件账本：重放幂等', () => {
  it('同一批事件写两遍，行数不变，第二遍明确报「跳过」而不是再写一份', () => {
    withDatabase(({ database }) => {
      seedSession(database)
      const batch = [event({ seq: 1 }), event({ seq: 2, kind: 'tool-result' })]

      expect(appendAgentSessionEvents(database, batch)).toEqual({ inserted: 2, skipped: 0 })
      expect(appendAgentSessionEvents(database, batch)).toEqual({ inserted: 0, skipped: 2 })

      const rows = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      expect(rows.map((row) => row.seq)).toEqual([1, 2])
    })
  })

  it('同一个键、不同内容不被静默盖掉：整批拒绝并点名冲突的键', () => {
    withDatabase(({ database }) => {
      seedSession(database)
      appendAgentSessionEvents(database, [event({ seq: 1, payload: { step: 'first' } })])

      expect(() =>
        appendAgentSessionEvents(database, [
          event({ seq: 2 }),
          event({ seq: 1, payload: { step: 'second' } })
        ])
      ).toThrowError(AgentSessionEventRejectedError)

      // 整批原子：冲突那次一条都不写（seq 2 也不该落）。
      const rows = listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      expect(rows.map((row) => row.seq)).toEqual([1])
      expect(rows[0]?.payload).toEqual({ step: 'first' })
    })
  })
})

describe('过程事件账本：旧库升级', () => {
  it('没有新表、没有两列的旧库打开后，原有会话与消息一条不少，新表与两列补上', () => {
    withDatabase(({ path, database }) => {
      seedSession(database)
      database.connection
        .prepare(
          `insert into agent_session_messages
             (id, session_id, role, data_json, searchable_text, status, created_at, updated_at)
           values (?, ?, 'user', '{"parts":[]}', ?, 'success', ?, ?)`
        )
        .run('message-1', 'session-1', 'kept text', NOW, NOW)

      // 造出升级前的形状：新表不存在、两列不存在、这条迁移未记录。
      database.connection.exec('drop table agent_session_events;')
      const columnNames = new Set(
        (database.connection.prepare('pragma table_info(agent_sessions)').all() as Array<{ name: string }>).map(
          (column) => column.name
        )
      )
      for (const column of ['runtime_version', 'runtime_id']) {
        if (columnNames.has(column)) database.connection.exec(`alter table agent_sessions drop column ${column};`)
      }
      database.connection
        .prepare('delete from agent_platform_migrations where id = ?')
        .run('0054_agent_session_event_ledger')
      database.connection.prepare('delete from agent_platform_state_entries where key = ?').run(AGENT_SESSION_EVENTS_VERSION_KEY)
      database.connection.close()

      const upgraded = createAgentPlatformDatabase(path)
      try {
        const tables = upgraded.connection
          .prepare("select name from sqlite_master where type = 'table' and name = 'agent_session_events'")
          .all() as Array<{ name: string }>
        expect(tables).toEqual([{ name: 'agent_session_events' }])

        const sessionColumns = (
          upgraded.connection.prepare('pragma table_info(agent_sessions)').all() as Array<{ name: string }>
        ).map((column) => column.name)
        expect(sessionColumns).toContain('runtime_id')
        expect(sessionColumns).toContain('runtime_version')

        const sessions = upgraded.connection.prepare('select id, name from agent_sessions').all()
        expect(sessions).toEqual([{ id: 'session-1', name: 'Session' }])
        const messages = upgraded.connection.prepare('select id, searchable_text from agent_session_messages').all()
        expect(messages).toEqual([{ id: 'message-1', searchable_text: 'kept text' }])

        const versionRow = upgraded.connection
          .prepare('select value_json from agent_platform_state_entries where key = ?')
          .get(AGENT_SESSION_EVENTS_VERSION_KEY) as { value_json: string }
        expect(JSON.parse(versionRow.value_json)).toEqual({ version: AGENT_SESSION_EVENTS_SCHEMA_VERSION })

        // 升级后的库照常写读。
        expect(appendAgentSessionEvents(upgraded, [event()])).toEqual({ inserted: 1, skipped: 0 })
        expect(readAgentSessionRuntimeIdentity(upgraded, 'session-1')).toEqual({
          runtimeId: null,
          runtimeVersion: null
        })
      } finally {
        upgraded.connection.close()
      }
    })
  })
})

describe('过程事件账本：按 seq 范围读', () => {
  it('范围两端都含，且只取本 epoch 的行', () => {
    withDatabase(({ database }) => {
      seedSession(database)
      appendAgentSessionEvents(database, [
        ...[1, 2, 3, 4, 5].map((seq) => event({ seq })),
        ...[1, 2].map((seq) => event({ runtimeEpoch: 'epoch-2', seq }))
      ])

      const rows = listAgentSessionEventsBySeqRange(database, {
        sessionId: 'session-1',
        runtimeEpoch: 'epoch-1',
        fromSeq: 2,
        toSeq: 4
      })
      expect(rows.map((row) => row.seq)).toEqual([2, 3, 4])
      expect(rows.every((row) => row.runtimeEpoch === 'epoch-1')).toBe(true)
    })
  })
})

describe('过程事件账本：未来版本拒绝读', () => {
  it('库的账本版本比这个 build 新时拒绝读，而不是当成自己的形状读出来', () => {
    withDatabase(({ database }) => {
      seedSession(database)
      appendAgentSessionEvents(database, [event()])
      database.connection
        .prepare('update agent_platform_state_entries set value_json = ? where key = ?')
        .run(JSON.stringify({ version: AGENT_SESSION_EVENTS_SCHEMA_VERSION + 1 }), AGENT_SESSION_EVENTS_VERSION_KEY)

      expect(() =>
        listAgentSessionEventsByEpoch(database, { sessionId: 'session-1', runtimeEpoch: 'epoch-1' })
      ).toThrowError(
        expect.objectContaining({ code: 'future-schema' })
      )
      expect(() => appendAgentSessionEvents(database, [event({ seq: 9 })])).toThrowError(
        expect.objectContaining({ code: 'future-schema' })
      )
      // 拒绝读的同时不许写进新行。
      const count = database.connection.prepare('select count(*) as count from agent_session_events').get() as {
        count: number
      }
      expect(count.count).toBe(1)
      expect(new AgentSessionEventsSchemaError('future-schema', { found: 2, supported: 1 }).code).toBe('future-schema')
    })
  })
})

describe('过程事件账本：写入的闭集校验', () => {
  it('不在闭集里的事件种类不许落库', () => {
    withDatabase(({ database }) => {
      seedSession(database)
      expect(() =>
        appendAgentSessionEvents(database, [event({ kind: 'invented-kind' as never })])
      ).toThrowError(expect.objectContaining({ code: 'unknown-kind' }))
      const count = database.connection.prepare('select count(*) as count from agent_session_events').get() as {
        count: number
      }
      expect(count.count).toBe(0)
    })
  })
})

describe('会话的运行时身份两列', () => {
  it('写在会话行上、读得回来；不存在的会话不静默新建', () => {
    withDatabase(({ database }) => {
      seedSession(database)
      expect(writeAgentSessionRuntimeIdentity(database, 'session-1', { runtimeId: 'acp', runtimeVersion: '1.2.3' })).toBe(
        true
      )
      expect(readAgentSessionRuntimeIdentity(database, 'session-1')).toEqual({
        runtimeId: 'acp',
        runtimeVersion: '1.2.3'
      })

      expect(writeAgentSessionRuntimeIdentity(database, 'missing-session', { runtimeId: 'acp', runtimeVersion: null })).toBe(
        false
      )
      expect(readAgentSessionRuntimeIdentity(database, 'missing-session')).toBeUndefined()
    })
  })
})
