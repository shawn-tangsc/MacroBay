import { describe, expect, it, vi } from 'vitest'

import type { AgentEntity } from '../schemas/agentSchemas'
import type { AgentChannelEntity } from '../schemas/channelSchemas'
import type { AgentSessionEntity, AgentSessionMessageEntity } from '../schemas/sessionSchemas'
import type { AgentWorkspaceEntity } from '../schemas/workspaceSchemas'
import { createAgentStoreState, type AgentStoreState } from '../store/agentStore'
import { createAgentPlatformServices, type AgentPlatformStateStore } from './agentServices'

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
  name: 'Default Agent',
  description: 'General helper',
  instructions: 'You are helpful.',
  model: 'provider:model-a',
  modelName: 'model-a',
  mcps: [],
  disabledTools: [],
  configuration: { avatar: 'A', soul_enabled: true },
  orderKey: 'agent-1',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

const session: AgentSessionEntity = {
  id: 'session-1',
  agentId: agent.id,
  name: 'First Session',
  workspaceId: workspace.id,
  workspace,
  orderKey: 'session-1',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

function createMemoryStateStore(initialState: AgentStoreState): AgentPlatformStateStore {
  let state = initialState
  return {
    getState: async () => state,
    update: async (updater) => {
      state = updater(state)
      return state
    },
    replace: async (nextState) => {
      state = nextState
      return state
    }
  }
}

function messageFixture(index: number): AgentSessionMessageEntity {
  const suffix = String(index).padStart(3, '0')
  const createdAt = new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString()
  return {
    id: `message-${suffix}`,
    sessionId: session.id,
    role: index % 2 === 0 ? 'assistant' : 'user',
    data: { parts: [{ type: 'text', text: `message ${suffix}` }] },
    searchableText: `message ${suffix}`,
    status: 'success',
    modelId: null,
    modelSnapshot: null,
    stats: null,
    runtimeResumeToken: null,
    createdAt,
    updatedAt: createdAt
  }
}

function channelFixture(): AgentChannelEntity {
  return {
    id: 'channel-1',
    type: 'telegram',
    name: 'Telegram',
    agentId: agent.id,
    workspace: { type: 'user', workspaceId: workspace.id },
    config: { bot_token: 'token' },
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

describe('agent platform services', () => {
  it('exposes agent CRUD through a store-backed service facade', async () => {
    const store = createMemoryStateStore(createAgentStoreState({ agents: [agent], workspaces: [workspace] }))
    const services = createAgentPlatformServices(store)

    const created = await services.agents.create({
      type: 'claude-code',
      name: 'Research Agent',
      description: 'Checks sources',
      instructions: 'Stay precise.',
      model: 'provider:model-b',
      configuration: { avatar: 'R' }
    })
    const updated = await services.agents.update(created.id, { name: 'Renamed Agent' })
    const listed = await services.agents.list({ search: 'renamed' })
    const searched = await services.agents.search({ q: 'renamed', limit: 10 })
    const selectedState = await services.agents.select(created.id)
    await services.agents.reorder([created.id, agent.id])
    const reordered = await services.agents.list()

    expect(updated.name).toBe('Renamed Agent')
    expect(listed.agents.map((item) => item.id)).toContain(created.id)
    expect(searched[0]).toMatchObject({
      type: 'agent',
      id: created.id,
      title: 'Renamed Agent',
      emoji: 'R'
    })
    expect(selectedState.activeAgentId).toBe(created.id)
    expect(reordered.agents.map((item) => item.id)).toEqual([created.id, agent.id])

    await services.agents.delete(created.id)
    expect(await services.agents.get(created.id)).toBeNull()
  })

  it('marks agent selection as a focused active-selection persistence update', async () => {
    const optionsSeen: unknown[] = []
    let state = createAgentStoreState({ agents: [agent], sessions: [session], workspaces: [workspace] })
    const store: AgentPlatformStateStore = {
      getState: async () => state,
      update: async (updater, options) => {
        optionsSeen.push(options)
        state = updater(state)
        return state
      },
      replace: async (nextState) => {
        state = nextState
        return state
      }
    }
    const services = createAgentPlatformServices(store)

    await services.agents.select(agent.id)

    expect(optionsSeen).toContainEqual({ activeSelectionRowOnly: true })
  })

  it('finds an automation session by its run key through the narrow adapter', async () => {
    let state: AgentStoreState = createAgentStoreState({ agents: [agent], workspaces: [workspace] })
    const store: AgentPlatformStateStore = {
      getState: async () => {
        throw new Error('the narrow adapter must answer without materialising the whole store')
      },
      update: async (updater) => {
        state = updater(state)
        return state
      },
      replace: async (nextState) => {
        state = nextState
        return state
      }
    }
    const found = { ...session, id: 'session-from-adapter', originRef: 'market-analysis-run:run-7' }
    const services = createAgentPlatformServices(store, {
      queries: {
        sessions: {
          listByCursor: () => ({ items: [] }),
          findByAutomationRef: (agentId, originRef) =>
            agentId === agent.id && originRef === found.originRef ? found : null
        }
      }
    })

    await expect(services.sessions.findByAutomationRef(agent.id, 'market-analysis-run:run-7')).resolves.toMatchObject({
      id: 'session-from-adapter'
    })
    await expect(services.sessions.findByAutomationRef(agent.id, 'missing')).resolves.toBeNull()
  })

  it('falls back to the store when no narrow adapter is wired', async () => {
    // 内存存储/测试桩没有窄查询；这时只能力所能及地扫一遍——组合根必须装上适配器，否则这条就是两千行的老路。
    const state: AgentStoreState = createAgentStoreState({
      agents: [agent],
      sessions: [{ ...session, originRef: 'market-analysis-run:run-8' }],
      workspaces: [workspace]
    })
    // 这条只读，不需要写回：给它一个不可变的状态源，写操作直接拒绝。
    const store: AgentPlatformStateStore = {
      getState: async () => state,
      update: async () => {
        throw new Error('not expected to write')
      },
      replace: async () => {
        throw new Error('not expected to write')
      }
    }
    const services = createAgentPlatformServices(store)

    await expect(services.sessions.findByAutomationRef(agent.id, 'market-analysis-run:run-8')).resolves.toMatchObject({
      id: session.id
    })
  })

  it('selects a session through the same focused write the IPC path uses', async () => {
    // 「按会话选中」只能有一个入口：IPC handler 与频道入口都调这一个方法。
    // 这条用例钉住两件事：选中真的落到 activeSessionId，且写口仍是「只写选中那一行」。
    const otherSession: AgentSessionEntity = {
      ...session,
      id: 'session-2',
      name: 'Second Session',
      orderKey: 'session-2'
    }
    const optionsSeen: unknown[] = []
    let state = createAgentStoreState({
      agents: [agent],
      sessions: [session, otherSession],
      workspaces: [workspace]
    })
    const store: AgentPlatformStateStore = {
      getState: async () => state,
      update: async (updater, options) => {
        optionsSeen.push(options)
        state = updater(state)
        return state
      },
      replace: async (nextState) => {
        state = nextState
        return state
      }
    }
    const services = createAgentPlatformServices(store)

    await services.sessions.select(otherSession.id)
    expect(state.activeSessionId).toBe(otherSession.id)
    expect(optionsSeen).toContainEqual({ activeSelectionRowOnly: true })

    // 未知 id 不抛错、状态原样（与 handler 的行为一致）。
    const before = state
    await services.sessions.select('session-missing')
    expect(state.activeSessionId).toBe(before.activeSessionId)
  })

  it('hydrates agent get/list/search from query adapters instead of scanning store order', async () => {
    const repoAgent: AgentEntity = {
      ...agent,
      id: 'agent-repo',
      name: 'Repo Agent',
      description: 'Repository-backed helper',
      configuration: { avatar: 'R' },
      orderKey: '0000',
      updatedAt: '2026-01-02T00:00:00.000Z'
    }
    const listCalls: Array<{
      search?: string
      limit?: number
      offset?: number
      sortBy?: string
      sortOrder?: string
    }> = []
    const getCalls: string[] = []
    const services = createAgentPlatformServices(
      createMemoryStateStore(createAgentStoreState({ agents: [agent], workspaces: [workspace] })),
      {
        queries: {
          agents: {
            get(id) {
              getCalls.push(id)
              return id === repoAgent.id ? repoAgent : null
            },
            list(options) {
              listCalls.push(options ?? {})
              return {
                agents: [repoAgent],
                total: 1
              }
            }
          }
        }
      }
    )

    const fetched = await services.agents.get(repoAgent.id)
    const page = await services.agents.list({
      search: 'repo',
      limit: 1,
      offset: 2,
      sortBy: 'updatedAt',
      sortOrder: 'desc'
    })
    const search = await services.agents.search({ q: 'repo', limit: 1, updatedAtFrom: Date.parse('2026-01-01T00:00:00.000Z') })

    expect(fetched?.id).toBe(repoAgent.id)
    expect(page.agents.map((item) => item.id)).toEqual([repoAgent.id])
    expect(page.total).toBe(1)
    expect(search).toEqual([
      {
        type: 'agent',
        id: repoAgent.id,
        title: 'Repo Agent',
        subtitle: 'Repository-backed helper',
        emoji: 'R',
        updatedAt: '2026-01-02T00:00:00.000Z',
        target: { agentId: repoAgent.id }
      }
    ])
    expect(getCalls).toEqual([repoAgent.id])
    expect(listCalls).toEqual([
      {
        search: 'repo',
        limit: 1,
        offset: 2,
        sortBy: 'updatedAt',
        sortOrder: 'desc'
      },
      {
        search: 'repo',
        sortBy: 'updatedAt',
        sortOrder: 'desc',
        limit: 1
      }
    ])
  })

  it('creates sessions, lists them by cursor, updates ownership, and cascades delete results', async () => {
    const store = createMemoryStateStore(createAgentStoreState({ agents: [agent], sessions: [session], workspaces: [workspace] }))
    const services = createAgentPlatformServices(store)

    const first = await services.sessions.create({
      agentId: agent.id,
      name: 'Newest',
      workspace: { type: 'system' }
    })
    const second = await services.sessions.create({
      agentId: agent.id,
      name: 'Newer',
      workspace: { type: 'user', workspaceId: workspace.id }
    })
    const pageOne = await services.sessions.listByCursor({ limit: 1 })
    const pageTwo = await services.sessions.listByCursor({ cursor: pageOne.nextCursor, limit: 10 })
    const updated = await services.sessions.update(second.id, { agentId: null, name: 'Detached' })
    const reboundWorkspace = await services.sessions.setWorkspace(second.id, { type: 'user', workspaceId: workspace.id })
    const pathWorkspace = await services.sessions.setWorkspaceByPath(second.id, '/tmp/next-workspace/')
    await services.sessions.togglePin(second.id)
    await services.sessions.reorderBatch([second.id, session.id, first.id])
    const deleted = await services.sessions.deleteByIds([first.id, 'missing'])
    const nextState = await services.state.getState()
    const pagedIds = [...pageOne.items, ...pageTwo.items].map((item) => item.id)

    expect(pageOne.items).toHaveLength(1)
    expect(pagedIds).toContain(first.id)
    expect(pagedIds).toContain(second.id)
    expect(updated.agentId).toBeNull()
    expect(reboundWorkspace.workspaceId).toBe(workspace.id)
    expect(pathWorkspace.workspace.path).toBe('/tmp/next-workspace')
    expect(nextState.sessionPins.map((item) => item.sessionId)).toEqual([second.id])
    expect(nextState.sessions.map((item) => item.id)).toEqual([second.id, session.id])
    expect(deleted.deletedIds).toEqual([first.id])
    expect(await services.sessions.exists(first.id)).toBe(false)
  })

  it('defaults a new session to the reader origin and keeps automation sessions out of that list', async () => {
    const store = createMemoryStateStore(createAgentStoreState({ agents: [agent], workspaces: [workspace] }))
    const services = createAgentPlatformServices(store)

    const mine = await services.sessions.create({ agentId: agent.id, name: 'Mine', workspace: { type: 'system' } })
    const automatic = await services.sessions.create({
      agentId: agent.id,
      name: '2026-11-06 19:00 · Market analysis',
      workspace: { type: 'system' },
      origin: 'automation',
      originGroup: 'market-analysis'
    })

    // 缺省落 reader（老行与新行同一个值），自动会话带自己的分组。
    expect(mine.origin).toBe('reader')
    expect(mine.originGroup).toBeUndefined()
    expect(automatic.origin).toBe('automation')
    expect(automatic.originGroup).toBe('market-analysis')

    // 默认列表（读者自己的）只有自己那条；「自动」视图反过来。
    const readerPage = await services.sessions.listByCursor({ origin: 'reader' })
    const automationPage = await services.sessions.listByCursor({ origin: 'automation' })
    expect(readerPage.items.map((item) => item.id)).toEqual([mine.id])
    expect(automationPage.items.map((item) => item.id)).toEqual([automatic.id])
    // 不传来源就不筛（调用方决定看哪一栏，平台不替它藏）。
    expect((await services.sessions.listByCursor({})).items).toHaveLength(2)
  })

  it('marks session pin toggle as a focused session-pin persistence update', async () => {
    const optionsSeen: unknown[] = []
    let state = createAgentStoreState({ agents: [agent], sessions: [session], workspaces: [workspace] })
    const store: AgentPlatformStateStore = {
      getState: async () => state,
      update: async (updater, options) => {
        optionsSeen.push(options)
        state = updater(state)
        return state
      },
      replace: async (nextState) => {
        state = nextState
        return state
      }
    }
    const services = createAgentPlatformServices(store)

    await services.sessions.togglePin(session.id)

    expect(optionsSeen).toContainEqual({ sessionPinRowsOnly: true })
  })

  it('upserts messages, paginates newest-first, stores resume tokens, and resolves stale pending rows', async () => {
    const state = createAgentStoreState({
      agents: [agent],
      sessions: [session],
      workspaces: [workspace],
      messagesBySessionId: {
        [session.id]: [messageFixture(1), messageFixture(2), messageFixture(3)]
      }
    })
    const services = createAgentPlatformServices(createMemoryStateStore(state))

    const saved = await services.messages.saveMessage({
      sessionId: session.id,
      runtimeResumeToken: 'resume-token',
      message: {
        id: 'message-new',
        role: 'assistant',
        data: { parts: [{ type: 'text', text: 'new answer' }] },
        status: 'pending'
      }
    })
    const pageOne = await services.messages.listSessionMessages(session.id, { limit: 2 })
    const pageTwo = await services.messages.listSessionMessages(session.id, { cursor: pageOne.nextCursor, limit: 10 })

    expect(saved.runtimeResumeToken).toBe('resume-token')
    expect(pageOne.items.map((item) => item.id)).toEqual(['message-new', 'message-003'])
    expect(pageTwo.items.map((item) => item.id)).toEqual(['message-002', 'message-001'])
    const savedPage = (await services.messages.listSessionMessages(session.id, { limit: 1 })).items[0]
    expect(savedPage.status).toBe('pending')

    await services.messages.deleteSessionMessage(session.id, saved.id)
    expect((await services.messages.listSessionMessages(session.id, { limit: 10 })).items.map((item) => item.id)).not.toContain(saved.id)

    await services.messages.clearSessionMessages(session.id)
    expect((await services.messages.listSessionMessages(session.id, { limit: 10 })).items).toEqual([])
  })

  it('hydrates session pages from query adapters instead of scanning store state order', async () => {
    const secondSession: AgentSessionEntity = {
      ...session,
      id: 'session-2',
      name: 'Second Session',
      orderKey: 'session-2',
      updatedAt: '2026-01-02T00:00:00.000Z'
    }
    const store = createMemoryStateStore(
      createAgentStoreState({
        agents: [agent],
        sessions: [session, secondSession],
        workspaces: [workspace]
      })
    )
    const calls: Array<{ limit?: number; cursor?: string }> = []
    const services = createAgentPlatformServices(store, {
      queries: {
        sessions: {
          listByCursor(query) {
            calls.push({ limit: query?.limit, cursor: query?.cursor })
            return {
              items: [{ id: secondSession.id }, { id: session.id }],
              nextCursor: 'repo-session-cursor'
            }
          }
        }
      }
    })

    const page = await services.sessions.listByCursor({ limit: 2, cursor: 'input-session-cursor' })

    expect(page.items.map((item) => item.id)).toEqual([secondSession.id, session.id])
    expect(page.nextCursor).toBe('repo-session-cursor')
    expect(calls).toEqual([{ limit: 2, cursor: 'input-session-cursor' }])
  })

  it('preserves pinned-first session order when hydrating repository-backed session pages', async () => {
    const secondSession: AgentSessionEntity = {
      ...session,
      id: 'session-2',
      name: 'Second Session',
      orderKey: 'session-2',
      updatedAt: '2026-01-02T00:00:00.000Z'
    }
    const thirdSession: AgentSessionEntity = {
      ...session,
      id: 'session-3',
      name: 'Third Session',
      orderKey: 'session-3',
      updatedAt: '2026-01-03T00:00:00.000Z'
    }
    const store = createMemoryStateStore(
      createAgentStoreState({
        agents: [agent],
        sessions: [session, secondSession, thirdSession],
        workspaces: [workspace],
        sessionPins: [{ id: 'pin-1', sessionId: thirdSession.id, createdAt: '2026-01-03T00:00:00.000Z' }]
      })
    )
    const services = createAgentPlatformServices(store, {
      queries: {
        sessions: {
          listByCursor() {
            return {
              items: [{ id: thirdSession.id }, { id: session.id }, { id: secondSession.id }]
            }
          }
        }
      }
    })

    const page = await services.sessions.listByCursor({ limit: 10 })

    expect(page.items.map((item) => item.id)).toEqual([thirdSession.id, session.id, secondSession.id])
  })

  it('hydrates message pages from query adapters instead of full state scans', async () => {
    const state = createAgentStoreState({
      agents: [agent],
      sessions: [session],
      workspaces: [workspace],
      messagesBySessionId: {
        [session.id]: [messageFixture(1), messageFixture(2), messageFixture(3)]
      }
    })
    const listCalls: Array<{ sessionId: string; limit?: number; cursor?: string }> = []
    const services = createAgentPlatformServices(createMemoryStateStore(state), {
      queries: {
        messages: {
          listByCursor(sessionId, query) {
            listCalls.push({ sessionId, limit: query?.limit, cursor: query?.cursor })
            return {
              items: [{ id: 'message-002' }, { id: 'message-001' }],
              nextCursor: 'repo-message-cursor'
            }
          }
        }
      }
    })

    const page = await services.messages.listSessionMessages(session.id, {
      limit: 2,
      cursor: 'input-message-cursor'
    })

    expect(page.items.map((item) => item.id)).toEqual(['message-002', 'message-001'])
    expect(page.nextCursor).toBe('repo-message-cursor')
    expect(listCalls).toEqual([{ sessionId: session.id, limit: 2, cursor: 'input-message-cursor' }])
  })

  it('keeps workspace find-or-create idempotent and cascades workspace deletion through sessions and messages', async () => {
    const state = createAgentStoreState({
      agents: [agent],
      sessions: [session],
      workspaces: [workspace],
      messagesBySessionId: { [session.id]: [messageFixture(1)] }
    })
    const services = createAgentPlatformServices(createMemoryStateStore(state))

    const result = await services.workspaces.findOrCreateByPathResult('/tmp/workspace/', { name: 'Renamed on create only' })
    const updated = await services.workspaces.update(workspace.id, { name: 'Renamed Workspace' })
    const listed = await services.workspaces.list()

    expect(result.created).toBe(false)
    expect(result.workspace.name).toBe('Workspace')
    expect(updated.name).toBe('Renamed Workspace')
    expect(listed.map((item) => item.id)).toContain(workspace.id)

    await services.workspaces.deleteCascade(workspace.id)
    const nextState = await services.state.getState()
    expect(nextState.sessions).toEqual([])
    expect(nextState.messagesBySessionId[session.id]).toBeUndefined()
  })

  it('hydrates workspace list/get/path lookup from query adapters when available', async () => {
    const repoWorkspace: AgentWorkspaceEntity = {
      ...workspace,
      id: 'workspace-repo',
      name: 'Repo Workspace',
      path: '/tmp/repo-workspace',
      orderKey: '0000'
    }
    const listCalls: Array<{ includeSystem?: boolean }> = []
    const getCalls: Array<{ id: string; includeSystem?: boolean }> = []
    const pathCalls: string[] = []
    const services = createAgentPlatformServices(
      createMemoryStateStore(createAgentStoreState({ agents: [agent], sessions: [session], workspaces: [workspace] })),
      {
        queries: {
          workspaces: {
            list(options) {
              listCalls.push(options ?? {})
              return [repoWorkspace]
            },
            getById(id, options) {
              getCalls.push({ id, includeSystem: options?.includeSystem })
              return id === repoWorkspace.id ? repoWorkspace : null
            },
            findByPath(path) {
              pathCalls.push(path)
              return path === repoWorkspace.path ? repoWorkspace : null
            }
          }
        }
      }
    )

    const listed = await services.workspaces.list({ includeSystem: true })
    const fetched = await services.workspaces.getById(repoWorkspace.id, { includeSystem: true })
    const result = await services.workspaces.findOrCreateByPathResult('/tmp/repo-workspace/')

    expect(listed.map((item) => item.id)).toEqual([repoWorkspace.id])
    expect(fetched.id).toBe(repoWorkspace.id)
    expect(result).toEqual({ workspace: repoWorkspace, created: false })
    expect(listCalls).toEqual([{ includeSystem: true }])
    expect(getCalls).toEqual([{ id: repoWorkspace.id, includeSystem: true }])
    expect(pathCalls).toEqual(['/tmp/repo-workspace'])
  })

  it('keeps the session service workspace cascade aligned with the store by deleting the workspace row too', async () => {
    const state = createAgentStoreState({
      agents: [agent],
      sessions: [session],
      workspaces: [workspace],
      messagesBySessionId: { [session.id]: [messageFixture(1)] }
    })
    const services = createAgentPlatformServices(createMemoryStateStore(state))

    await services.sessions.deleteWorkspaceCascade(workspace.id)

    const nextState = await services.state.getState()
    expect(nextState.workspaces.some((item) => item.id === workspace.id)).toBe(false)
    expect(nextState.sessions).toEqual([])
    expect(nextState.messagesBySessionId[session.id]).toBeUndefined()
  })

  it('hydrates channel queries from repository adapters instead of scanning store state', async () => {
    const state = createAgentStoreState({
      agents: [agent],
      sessions: [session],
      workspaces: [workspace],
      channels: [channelFixture()]
    })
    const repoChannel: AgentChannelEntity = {
      ...channelFixture(),
      id: 'channel-repo-1',
      name: 'Repo Channel',
      sessionId: 'session-1',
      activeChatIds: ['chat-1']
    }
    const listCalls: Array<{ agentId?: string; type?: AgentChannelEntity['type'] }> = []
    const sessionCalls: string[] = []
    const services = createAgentPlatformServices(createMemoryStateStore(state), {
      queries: {
        channels: {
          list(query) {
            listCalls.push({ agentId: query?.agentId, type: query?.type })
            return [repoChannel]
          },
          findBySessionId(sessionId) {
            sessionCalls.push(sessionId)
            return repoChannel
          }
        }
      }
    })

    await expect(services.channels.list({ agentId: agent.id })).resolves.toEqual([repoChannel])
    await expect(services.channels.findBySessionId('session-1')).resolves.toEqual(repoChannel)
    expect(listCalls).toEqual([{ agentId: agent.id, type: undefined }])
    expect(sessionCalls).toEqual(['session-1'])
  })

  it('rejects legacy Channel mutations even when repository adapters are available', async () => {
    const state = createAgentStoreState({
      agents: [agent],
      sessions: [session],
      workspaces: [workspace]
    })
    const upsertChannel = vi.fn()
    const deleteChannel = vi.fn()
    const services = createAgentPlatformServices(createMemoryStateStore(state), {
      queries: {
        channels: {
          list: () => [],
          findBySessionId: () => null,
          upsert: upsertChannel,
          delete: deleteChannel
        }
      }
    })
    const channel = channelFixture()

    await expect(services.channels.create(channel)).rejects.toThrow('channel-legacy-write-rejected')
    await expect(services.channels.update(channel.id, { activeChatIds: ['chat-1'] })).rejects.toThrow('channel-legacy-write-rejected')
    expect(upsertChannel).not.toHaveBeenCalled()
    expect(deleteChannel).not.toHaveBeenCalled()
  })

  it('rejects focused legacy Channel persistence mutations', async () => {
    const optionsSeen: unknown[] = []
    let state = createAgentStoreState({
      agents: [agent],
      sessions: [session],
      workspaces: [workspace]
    })
    const store: AgentPlatformStateStore = {
      getState: async () => state,
      update: async (updater, options) => {
        optionsSeen.push(options)
        state = updater(state)
        return state
      },
      replace: async (nextState) => {
        state = nextState
        return state
      }
    }
    const services = createAgentPlatformServices(store)
    await expect(services.channels.create(channelFixture())).rejects.toThrow('channel-legacy-write-rejected')
    await expect(services.channels.update('channel-1', { activeChatIds: ['chat-1'] })).rejects.toThrow('channel-legacy-write-rejected')
    expect(optionsSeen).toEqual([])
  })
})
