import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import type { AgentStoreSeed } from './agentStore'
import type { McpRuntimeStatus, McpServerEntity } from '../schemas/mcpServerSchemas'
import type { InstalledSkill } from '../schemas/skillSchemas'
import type { McpToolsByServerId } from '../tools/agentToolCatalog'
import { createPlatformDatabase } from '../../../storage/platformDatabase/createPlatformDatabase'
import { createAgentPlatformRepositories } from '../repositories/createAgentPlatformRepositories'
import { createDefaultAgentPersistentState } from './agentPersistentStore'
import { createAgentSqliteStore, createAgentSqliteStoreWithOptions } from './agentSqliteStore'
import { createAgentPlatformServices } from '../services'

const createdAt = '2026-01-01T00:00:00.000Z'

function createDefaultSeedlessState() {
  return createDefaultAgentPersistentState()
}

function seed(): AgentStoreSeed {
  return {
    agents: [
      {
        id: 'agent-1',
        type: 'claude-code',
        name: 'SQLite Agent',
        model: 'provider:model-a',
        modelName: 'Model A',
        orderKey: '0001',
        createdAt,
        updatedAt: createdAt,
        configuration: { avatar: 'A' }
      }
    ],
    workspaces: [
      {
        id: 'workspace-1',
        name: 'Workspace',
        path: '/tmp/workspace',
        type: 'user',
        orderKey: '0001',
        createdAt,
        updatedAt: createdAt
      }
    ],
    sessions: [
      {
        id: 'session-1',
        agentId: 'agent-1',
        name: 'Seed Session',
        workspaceId: 'workspace-1',
        workspace: {
          id: 'workspace-1',
          name: 'Workspace',
          path: '/tmp/workspace',
          type: 'user',
          orderKey: '0001',
          createdAt,
          updatedAt: createdAt
        },
        orderKey: '0001',
        createdAt,
        updatedAt: createdAt
      }
    ],
    sessionPins: [{ id: 'pin-1', sessionId: 'session-1', createdAt }],
    messagesBySessionId: {
      'session-1': [
        {
          id: 'message-1',
          sessionId: 'session-1',
          role: 'assistant',
          data: { parts: [{ type: 'text', text: 'Persist me' }] },
          searchableText: 'Persist me',
          status: 'success',
          modelId: null,
          modelSnapshot: null,
          stats: null,
          runtimeResumeToken: null,
          createdAt,
          updatedAt: createdAt
        }
      ]
    },
    channels: [
      {
        id: 'channel-1',
        type: 'telegram',
        name: 'Telegram',
        agentId: 'agent-1',
        workspace: { type: 'user', workspaceId: 'workspace-1' },
        config: { bot_token: 'token' },
        isActive: true,
        createdAt,
        updatedAt: createdAt
      }
    ],
    activeAgentId: 'agent-1',
    activeSessionId: 'session-1'
  }
}

describe('agent sqlite store', () => {

  it('does not hydrate legacy state-entry channels without the C03 migration reconciler', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-legacy-channel-migration-'))
    const path = join(directory, 'agents.sqlite')
    try {
      const database = createPlatformDatabase(path)
      const repos = createAgentPlatformRepositories(database)
      const legacyChannel = {
        id: 'legacy-channel', type: 'telegram' as const, name: 'Legacy Channel', agentId: 'agent-1',
        workspace: { type: 'system' as const }, config: { bot_token: 'legacy' }, isActive: true, createdAt, updatedAt: createdAt
      }
      repos.stateEntries.set('channels', [
        legacyChannel,
        { ...legacyChannel, id: 'row-shadow', name: 'Stale Legacy Shadow', config: { bot_token: 'stale' } }
      ])
      repos.stateEntries.set('tasks', [{
        id: 'legacy-channel-task', agentId: 'agent-1', name: 'Completed legacy task', prompt: 'Run',
        trigger: { kind: 'once' as const, at: Date.parse('2026-01-01T00:00:00.000Z') }, timeoutMinutes: 2,
        workspace: { type: 'system' as const }, channelIds: ['legacy-channel'], enabled: false, status: 'completed' as const,
        revision: 1, provenance: { createdBy: 'legacy' as const }, createdAt, updatedAt: createdAt
      }])
      repos.stateEntries.set('channelTaskSubscriptions', [{ channelId: 'legacy-channel', taskId: 'legacy-channel-task' }])

      const store = createAgentSqliteStore(database, seed())
      const loaded = await store.getState()
      expect(loaded.channels).toEqual([])
      expect(repos.stateEntries.get('channels')).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'legacy-channel' })]))
      expect(repos.stateEntries.get('tasks')).toBeNull()
      expect(repos.stateEntries.get('channelTaskSubscriptions')).toBeNull()
      expect(repos.channels.listAll()).toEqual([])
      expect(repos.tasks.get('legacy-channel-task')).toMatchObject({ status: 'completed', enabled: false, channelIds: ['legacy-channel'], revision: 1 })
      expect(repos.channelTaskSubscriptions.listByTaskId('legacy-channel-task')).toEqual([
        { channelId: 'legacy-channel', taskId: 'legacy-channel-task' }
      ])

      const reloaded = await createAgentSqliteStore(createPlatformDatabase(path), seed()).getState()
      expect(reloaded.channels).toEqual([])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('leaves state-entry Channel migration to the C03 reconciler', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-legacy-channel-migration-failure-'))
    const path = join(directory, 'agents.sqlite')
    try {
      const database = createPlatformDatabase(path)
      const repos = createAgentPlatformRepositories(database)
      const legacyChannel = {
        id: 'legacy-channel-failure', type: 'telegram' as const, name: 'Legacy Channel', agentId: 'agent-1',
        workspace: { type: 'system' as const }, config: { bot_token: 'legacy' }, isActive: true, createdAt, updatedAt: createdAt
      }
      repos.stateEntries.set('channels', [legacyChannel])
      const state = await createAgentSqliteStore(database, seed()).getState()
      expect(state.channels).toEqual([])
      expect(repos.channels.listAll()).toEqual([])
      expect(repos.stateEntries.get('channels')).toEqual([legacyChannel])
      expect(createAgentPlatformRepositories(createPlatformDatabase(path)).stateEntries.get('channels')).toEqual([legacyChannel])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('does not make legacy state-entry channels available to generic Channel deletion', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-legacy-channel-cleanup-failure-'))
    const path = join(directory, 'agents.sqlite')
    try {
      const database = createPlatformDatabase(path)
      const repos = createAgentPlatformRepositories(database)
      const legacyChannel = {
        id: 'legacy-channel-cleanup', type: 'telegram' as const, name: 'Legacy Channel', agentId: 'agent-1',
        workspace: { type: 'system' as const }, config: { bot_token: 'legacy' }, isActive: true, createdAt, updatedAt: createdAt
      }
      repos.stateEntries.set('channels', [legacyChannel])
      repos.stateEntries.set('tasks', [{
        id: 'legacy-cleanup-task', agentId: 'agent-1', name: 'Legacy task', prompt: 'Run',
        trigger: { kind: 'interval' as const, ms: 5 * 60_000 }, timeoutMinutes: 2, workspace: { type: 'system' as const },
        channelIds: ['legacy-channel-cleanup'], enabled: false, status: 'paused' as const, revision: 1,
        provenance: { createdBy: 'legacy' as const }, createdAt, updatedAt: createdAt
      }])
      repos.stateEntries.set('channelTaskSubscriptions', [{ channelId: 'legacy-channel-cleanup', taskId: 'legacy-cleanup-task' }])

      const store = createAgentSqliteStore(database, seed())
      expect((await store.getState()).channels).toEqual([])
      await expect(createAgentPlatformServices(store).channels.delete('legacy-channel-cleanup')).resolves.toBe(false)
      expect(repos.tasks.get('legacy-cleanup-task')).toMatchObject({ channelIds: ['legacy-channel-cleanup'], revision: 1, status: 'paused' })
      expect(repos.channelTaskSubscriptions.listByTaskId('legacy-cleanup-task')).toEqual([
        { channelId: 'legacy-channel-cleanup', taskId: 'legacy-cleanup-task' }
      ])
      expect(repos.taskMutationAudits.listByTask('legacy-cleanup-task', { limit: 10, offset: 0 }).total).toBe(0)

      const reloaded = await createAgentSqliteStore(createPlatformDatabase(path), seed()).getState()
      expect(reloaded.channels).toEqual([])
      expect(reloaded.tasks).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'legacy-cleanup-task', channelIds: ['legacy-channel-cleanup'], revision: 1 })
      ]))
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('archives non-empty legacy state after one-time sqlite migration', async () => {
    const database = createPlatformDatabase(':memory:')
    const archiveLegacyState = vi.fn(async () => undefined)
    const store = createAgentSqliteStoreWithOptions(database, createDefaultSeedlessState(), {
      legacyStateLoader: async () => seed(),
      legacyStateArchiver: archiveLegacyState
    })

    const migrated = await store.getState()
    const reloaded = await createAgentSqliteStore(database).getState()

    expect(migrated.agents.map((agent) => agent.id)).toEqual(['agent-1'])
    expect(reloaded.agents.map((agent) => agent.id)).toEqual(['agent-1'])
    expect(archiveLegacyState).toHaveBeenCalledTimes(1)
    expect(archiveLegacyState).toHaveBeenCalledWith(expect.objectContaining({ agents: expect.arrayContaining([expect.objectContaining({ id: 'agent-1' })]) }))
  })

  it('does not archive empty legacy state or legacy state ignored because sqlite already has rows', async () => {
    const emptyArchive = vi.fn(async () => undefined)
    await createAgentSqliteStoreWithOptions(createPlatformDatabase(':memory:'), createDefaultSeedlessState(), {
      legacyStateLoader: async () => createDefaultSeedlessState(),
      legacyStateArchiver: emptyArchive
    }).getState()
    expect(emptyArchive).not.toHaveBeenCalled()

    const database = createPlatformDatabase(':memory:')
    const existingStore = createAgentSqliteStore(database, seed())
    await existingStore.getState()
    const ignoredArchive = vi.fn(async () => undefined)
    await createAgentSqliteStoreWithOptions(database, createDefaultSeedlessState(), {
      legacyStateLoader: async () => ({
        ...seed(),
        agents: [{ ...seed().agents![0]!, id: 'legacy-agent' }]
      }),
      legacyStateArchiver: ignoredArchive
    }).getState()

    expect(ignoredArchive).not.toHaveBeenCalled()
  })

  it('hydrates seed into an empty sqlite database and reloads persisted updates from entity tables', async () => {
    const database = createPlatformDatabase(':memory:')
    const store = createAgentSqliteStore(database, seed())

    const initial = await store.getState()
    expect(initial.agents.map((agent) => agent.id)).toEqual(['agent-1'])
    expect(initial.sessions.map((session) => session.id)).toEqual(['session-1'])
    expect(initial.messagesBySessionId['session-1']?.map((message) => message.id)).toEqual(['message-1'])
    expect(initial.sessionPins.map((pin) => pin.sessionId)).toEqual(['session-1'])

    await store.update((current) => ({
      ...current,
      agents: current.agents.map((agent) => (agent.id === 'agent-1' ? { ...agent, name: 'Renamed Agent' } : agent)),
      messagesBySessionId: {
        ...current.messagesBySessionId,
        'session-1': [
          ...(current.messagesBySessionId['session-1'] ?? []),
          {
            id: 'message-2',
            sessionId: 'session-1',
            role: 'user',
            data: { parts: [{ type: 'text', text: 'Second message' }] },
            searchableText: 'Second message',
            status: 'success',
            modelId: null,
            modelSnapshot: null,
            stats: null,
            runtimeResumeToken: null,
            createdAt: '2026-01-01T00:00:01.000Z',
            updatedAt: '2026-01-01T00:00:01.000Z'
          }
        ]
      }
    }))

    const reloaded = createAgentSqliteStore(database)
    const next = await reloaded.getState()

    expect(next.agents.find((agent) => agent.id === 'agent-1')?.name).toBe('Renamed Agent')
    expect(next.sessions.find((session) => session.id === 'session-1')?.workspace.name).toBe('Workspace')
    expect(next.messagesBySessionId['session-1']?.map((message) => message.id)).toEqual(['message-1', 'message-2'])
    expect(next.channels).toEqual([])
    expect(next.activeAgentId).toBe('agent-1')
    expect(next.activeSessionId).toBe('session-1')
  })

  it('prefers the row-level active selection table while keeping legacy state entry fallback', async () => {
    const legacyDatabase = createPlatformDatabase(':memory:')
    const legacyRepos = createAgentPlatformRepositories(legacyDatabase)
    legacyRepos.agents.upsert({
      id: 'legacy-agent',
      type: 'claude-code',
      name: 'Legacy Agent',
      model: 'provider:model-a',
      modelName: 'Model A',
      orderKey: '0001',
      createdAt,
      updatedAt: createdAt
    })
    legacyRepos.workspaces.upsert({
      id: 'legacy-workspace',
      name: 'Legacy Workspace',
      path: '/tmp/legacy-workspace',
      type: 'user',
      orderKey: '0001',
      createdAt,
      updatedAt: createdAt
    })
    legacyRepos.sessions.upsert({
      id: 'legacy-session',
      agentId: 'legacy-agent',
      name: 'Legacy Session',
      workspaceId: 'legacy-workspace',
      workspace: {
        id: 'legacy-workspace',
        name: 'Legacy Workspace',
        path: '/tmp/legacy-workspace',
        type: 'user',
        orderKey: '0001',
        createdAt,
        updatedAt: createdAt
      },
      orderKey: '0001',
      createdAt,
      updatedAt: createdAt
    })
    legacyRepos.stateEntries.set('activeSelection', {
      activeAgentId: 'legacy-agent',
      activeSessionId: 'legacy-session'
    })

    const legacyStore = createAgentSqliteStore(legacyDatabase)
    const legacyState = await legacyStore.getState()

    expect(legacyState.activeAgentId).toBe('legacy-agent')
    expect(legacyState.activeSessionId).toBe('legacy-session')

    const database = createPlatformDatabase(':memory:')
    const store = createAgentSqliteStore(database, seed())
    await store.update((current) => ({
      ...current,
      activeAgentId: null,
      activeSessionId: null
    }))

    const repos = createAgentPlatformRepositories(database)

    expect(repos.activeSelection.get()).toEqual({
      activeAgentId: null,
      activeSessionId: null
    })
  })

  it('loads MCP runtime state from row-level sqlite tables while keeping legacy state entry fallback', async () => {
    const legacyDatabase = createPlatformDatabase(':memory:')
    const legacyRepos = createAgentPlatformRepositories(legacyDatabase)
    const legacyServers: McpServerEntity[] = [
      {
        id: 'mcp-legacy',
        name: 'Legacy MCP',
        isActive: true,
        createdAt,
        updatedAt: createdAt
      }
    ]
    const legacyTools: McpToolsByServerId = {
      'mcp-legacy': [{ id: 'legacy-read', name: 'legacy-read', description: 'Legacy read' }]
    }
    const legacyStatuses: Record<string, McpRuntimeStatus> = {
      'mcp-legacy': { state: 'connected', lastCheckedAt: 1 }
    }
    legacyRepos.stateEntries.set('mcpServers', legacyServers)
    legacyRepos.stateEntries.set('mcpToolsByServerId', legacyTools)
    legacyRepos.stateEntries.set('mcpRuntimeStatusByServerId', legacyStatuses)

    const legacyState = await createAgentSqliteStore(legacyDatabase).getState()

    expect(legacyState.mcpServers).toEqual(legacyServers)
    expect(legacyState.mcpToolsByServerId).toEqual(legacyTools)
    expect(legacyState.mcpRuntimeStatusByServerId).toEqual(legacyStatuses)

    const database = createPlatformDatabase(':memory:')
    const rowRepos = createAgentPlatformRepositories(database)
    rowRepos.stateEntries.set('mcpServers', legacyServers)
    rowRepos.stateEntries.set('mcpToolsByServerId', legacyTools)
    rowRepos.stateEntries.set('mcpRuntimeStatusByServerId', legacyStatuses)
    rowRepos.mcpServers.upsert({
      id: 'mcp-row',
      name: 'Row MCP',
      isActive: true,
      sortOrder: 1,
      createdAt,
      updatedAt: createdAt
    })
    rowRepos.mcpTools.replaceForServer('mcp-row', [{ id: 'row-search', name: 'row-search' }])
    rowRepos.mcpRuntimeStatus.set('mcp-row', { state: 'error', message: 'row error', lastCheckedAt: 2 })

    const rowState = await createAgentSqliteStore(database).getState()

    expect(rowState.mcpServers.map((server) => server.id)).toEqual(['mcp-row'])
    expect(rowState.mcpToolsByServerId).toEqual({ 'mcp-row': [{ id: 'row-search', name: 'row-search' }] })
    expect(rowState.mcpRuntimeStatusByServerId).toEqual({
      'mcp-row': { state: 'error', message: 'row error', lastCheckedAt: 2 }
    })
  })

  it('loads skills from row-level sqlite tables while keeping legacy fallback grouped by migrated skill state', async () => {
    const legacyDatabase = createPlatformDatabase(':memory:')
    const legacyRepos = createAgentPlatformRepositories(legacyDatabase)
    const legacySkills: InstalledSkill[] = [
      {
        id: 'skill-legacy',
        name: 'Legacy Skill',
        description: null,
        folderName: 'legacy-skill',
        source: 'builtin',
        sourceUrl: null,
        namespace: null,
        author: null,
        sourceTags: ['legacy'],
        contentHash: 'hash-legacy',
        isEnabled: true,
        createdAt,
        updatedAt: createdAt
      }
    ]
    const legacyBindings = [{ agentId: 'agent-legacy', skillId: 'skill-legacy', isEnabled: true }]
    legacyRepos.stateEntries.set('skills', legacySkills)
    legacyRepos.stateEntries.set('agentSkills', legacyBindings)

    const legacyState = await createAgentSqliteStore(legacyDatabase).getState()

    expect(legacyState.skills).toEqual(legacySkills)
    expect(legacyState.agentSkills).toEqual(legacyBindings)

    const database = createPlatformDatabase(':memory:')
    const rowRepos = createAgentPlatformRepositories(database)
    rowRepos.stateEntries.set('skills', legacySkills)
    rowRepos.stateEntries.set('agentSkills', legacyBindings)
    rowRepos.skills.replaceAll([
      {
        id: 'skill-row',
        name: 'Row Skill',
        description: 'Row-level skill',
        folderName: 'row-skill',
        source: 'local',
        sourceUrl: 'file:///tmp/row-skill',
        namespace: 'platform',
        author: 'OpenAI',
        sourceTags: ['row'],
        contentHash: 'hash-row',
        isEnabled: false,
        createdAt,
        updatedAt: createdAt
      }
    ])

    const rowState = await createAgentSqliteStore(database).getState()

    expect(rowState.skills.map((skill) => skill.id)).toEqual(['skill-row'])
    expect(rowState.agentSkills).toEqual([])
  })

  it('can skip skill row mirroring during replace when focused writers already persisted skill rows', async () => {
    const database = createPlatformDatabase(':memory:')
    const repos = createAgentPlatformRepositories(database)
    const store = createAgentSqliteStore(database, seed())
    const initial = await store.getState()
    const focusedSkill: InstalledSkill = {
      id: 'skill-focused',
      name: 'Focused Skill',
      description: null,
      folderName: 'focused-skill',
      source: 'local',
      sourceUrl: null,
      namespace: null,
      author: null,
      sourceTags: ['focused'],
      contentHash: 'hash-focused',
      isEnabled: true,
      createdAt,
      updatedAt: createdAt
    }
    const snapshotSkill: InstalledSkill = {
      ...focusedSkill,
      name: 'Snapshot Skill',
      sourceTags: ['snapshot'],
      contentHash: 'hash-snapshot'
    }
    repos.skills.replaceAll([focusedSkill])
    repos.agentSkills.replaceAll([{ agentId: 'agent-1', skillId: focusedSkill.id, isEnabled: true }])

    await store.replace(
      {
        ...initial,
        skills: [snapshotSkill],
        agentSkills: [{ agentId: 'agent-1', skillId: snapshotSkill.id, isEnabled: false }]
      },
      { skipSkillRowMirror: true }
    )

    expect(repos.skills.listAll()).toEqual([focusedSkill])
    expect(repos.agentSkills.listAll()).toEqual([{ agentId: 'agent-1', skillId: focusedSkill.id, isEnabled: true }])
    expect(repos.stateEntries.get('skills')).toBeNull()
    expect(repos.stateEntries.get('agentSkills')).toBeNull()
    expect(repos.stateEntries.get('activeSelection')).toEqual({
      activeAgentId: initial.activeAgentId,
      activeSessionId: initial.activeSessionId
    })
  })

  it('can persist active selection as a focused row-only update without rebuilding other row tables', async () => {
    const database = createPlatformDatabase(':memory:')
    const repos = createAgentPlatformRepositories(database)
    const store = createAgentSqliteStore(database, seed())
    await store.getState()

    await store.update(
      (current) => ({
        ...current,
        activeAgentId: null,
        activeSessionId: null
      }),
      { activeSelectionRowOnly: true }
    )

    expect(repos.activeSelection.get()).toEqual({ activeAgentId: null, activeSessionId: null })
    expect(repos.stateEntries.get('activeSelection')).toEqual({ activeAgentId: null, activeSessionId: null })
    expect(listPersistedSessionIds(repos)).toContain('session-1')
  })

  it('can persist session pins as a focused row-only update without rebuilding parent session rows', async () => {
    const database = createPlatformDatabase(':memory:')
    const repos = createAgentPlatformRepositories(database)
    const store = createAgentSqliteStore(database, seed())
    await store.getState()

    await store.update(
      (current) => ({
        ...current,
        sessionPins: [{ id: 'pin-focused', sessionId: 'session-1', createdAt: '2026-01-02T00:00:00.000Z' }]
      }),
      { sessionPinRowsOnly: true }
    )

    expect(repos.sessionPins.list()).toEqual([
      { id: 'pin-focused', sessionId: 'session-1', createdAt: '2026-01-02T00:00:00.000Z' }
    ])
    expect(listPersistedSessionIds(repos)).toContain('session-1')
  })

})

function listPersistedSessionIds(repos: ReturnType<typeof createAgentPlatformRepositories>): string[] {
  const workspacesById = new Map(repos.workspaces.listAll().map((workspace) => [workspace.id, workspace]))
  return repos.sessions.listAll(workspacesById).map((session) => session.id)
}

function seedRuntimeReadyChannel(
  database: ReturnType<typeof createPlatformDatabase>,
  id: string,
  agentId = 'agent-1'
): void {
  database.connection.prepare(
    `insert into agent_channels (
      id, adapter_key, name, agent_id, public_config_json, requested_enabled, lifecycle_state,
      credential_health, created_at, updated_at
    ) values (?, 'telegram', 'Runtime channel', ?, '{}', 1, 'enabled', 'configured', ?, ?)`
  ).run(id, agentId, createdAt, createdAt)
}
