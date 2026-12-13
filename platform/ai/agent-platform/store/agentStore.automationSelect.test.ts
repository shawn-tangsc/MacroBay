import { describe, expect, it } from 'vitest'

import type { AgentEntity } from '../schemas/agentSchemas'
import type { AgentSessionEntity } from '../schemas/sessionSchemas'
import type { AgentWorkspaceEntity } from '../schemas/workspaceSchemas'
import { createAgentStoreState, listAgentSessions, selectAgentSession } from './agentStore'

/**
 * 「建了却看不见」这条的**平台侧前提**（2026-12-13，用户报 AI 面板里找不到那次运行）。
 *
 * 平台的分工：
 *  - `listAgentSessions` 按来源分开取（读者列表 / 自动块），这事本身有既有用例；
 *  - `selectAgentSession` **不看来源**——自动会话和读者会话一样能被选中，选中后
 *    `activeAgentId` 与 `activeSessionId` 一起指过去。
 *
 * 这两条一起才允许「从殿行点进那一次运行的会话」：殿只拿 `sessionId` 调 `select`，
 * 平台不许在这里按 origin 拦。这里钉住它，谁将来给 `select` 加上来源过滤，这条就红。
 */
const workspace: AgentWorkspaceEntity = {
  id: 'workspace-1',
  name: 'Workspace',
  path: '/tmp/workspace',
  type: 'user',
  orderKey: 'workspace-1',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

const agent: AgentEntity = {
  id: 'agent-1',
  type: 'claude-code',
  name: '丑牛 · 事件监听台',
  model: 'provider:model-a',
  modelName: 'Model A',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  orderKey: 'a',
  configuration: { avatar: 'A' }
}

const readerSession: AgentSessionEntity = {
  id: 'session-reader',
  agentId: agent.id,
  name: '读者自己的会话',
  workspaceId: workspace.id,
  workspace,
  orderKey: 'reader',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

/** 真库形状：一次任务一个 part，身份在 `originRef`（`manual-interpretation:<事件键>@<时刻>`）。 */
const automationSession: AgentSessionEntity = {
  id: 'session-auto',
  agentId: agent.id,
  name: '日历解读',
  workspaceId: workspace.id,
  workspace,
  orderKey: 'auto',
  origin: 'automation',
  originRef: 'manual-interpretation:62190927-83a3-4516-a6e7-79813a6c6407@2026-12-13T05:06:27.259Z',
  originGroup: 'market-calendar-evidence',
  originState: 'current',
  createdAt: '2026-01-01T00:01:00.000Z',
  updatedAt: '2026-01-01T00:01:00.000Z'
}

function stateOf(): ReturnType<typeof createAgentStoreState> {
  return createAgentStoreState({ agents: [agent], sessions: [readerSession, automationSession], workspaces: [workspace] })
}

describe('自动会话的平台侧前提：可选、可读，来源只决定进哪个列表', () => {
  it('自动会话能被选中：activeAgentId 与 activeSessionId 一起指过去（殿行点进去靠这一条）', () => {
    // 先把选中挪到读者会话，再点自动会话——否则「本来就选中它」会让空实现也通过。
    const before = selectAgentSession(stateOf(), readerSession.id)
    expect(before.activeSessionId).toBe(readerSession.id)
    const next = selectAgentSession(before, automationSession.id)
    expect(next.activeAgentId).toBe(agent.id)
    expect(next.activeSessionId).toBe(automationSession.id)
  })

  it('来源只决定进哪个列表：读者列表不含它，自动块按 origin=automation 取到它', () => {
    const state = stateOf()
    expect(listAgentSessions(state, { origin: 'reader' }).items.map((session) => session.id)).toEqual([readerSession.id])
    expect(listAgentSessions(state, { origin: 'automation' }).items.map((session) => session.id))
      .toEqual([automationSession.id])
  })

  it('选中它之后仍能按 id 取回那条会话（内容与「本任务结束」消息照常读）', () => {
    const next = selectAgentSession(selectAgentSession(stateOf(), readerSession.id), automationSession.id)
    expect(next.sessions.find((session) => session.id === next.activeSessionId)?.originRef)
      .toBe(automationSession.originRef)
  })
})
