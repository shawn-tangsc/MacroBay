import { describe, expect, it, vi } from 'vitest'

import { capabilityIds, capabilityRegistry } from '@capabilities/generated/capabilityRegistry'
import { createPlatformDatabase } from '../../storage/platformDatabase/createPlatformDatabase'
import { productKnownAgents, type ProductManifest } from '../../product-manifest'
import {
  ensureChannelAgentEntities,
  listChannelAgentModelIds,
  readChannelAgentName,
  syncChannelAgentNames
} from './channelAgentDirectory'

const manifest = {
  id: 'market-intelligence',
  agents: [
    { id: 'zodiac-rat', title: '子鼠 · 行情观察台', description: '行情观察' },
    { id: 'publish-writer-molin', title: '墨鳞 · 观点评论' }
  ]
} as unknown as ProductManifest

describe('channel agent directory', () => {
  it('inserts missing product agents without touching an existing row', () => {
    const database = createPlatformDatabase(':memory:')
    database.connection.prepare(
      "insert into agent_entities (id, type, name, mcps_json, disabled_tools_json, order_key, created_at, updated_at) values ('zodiac-rat', 'custom', '已存在的名字', '[]', '[]', '0000', '2026-01-01', '2026-01-01')"
    ).run()

    ensureChannelAgentEntities(database, [manifest])

    expect(readChannelAgentName(database, 'zodiac-rat')).toBe('已存在的名字')
    expect(readChannelAgentName(database, 'publish-writer-molin')).toBe('墨鳞 · 观点评论')
    database.connection.close()
  })

  it('syncs only product agent names and is idempotent', () => {
    const database = createPlatformDatabase(':memory:')
    ensureChannelAgentEntities(database, [manifest])
    const log = vi.fn()

    expect(syncChannelAgentNames({
      database,
      desired: [{ id: 'zodiac-rat', name: '子鼠 · 新名' }, { id: 'not-installed', name: 'x' }],
      log
    })).toBe(true)
    expect(readChannelAgentName(database, 'zodiac-rat')).toBe('子鼠 · 新名')
    expect(log).toHaveBeenCalledWith('product-agent-names-synced', { agents: 2 })
    expect(syncChannelAgentNames({
      database,
      desired: [{ id: 'zodiac-rat', name: '子鼠 · 新名' }]
    })).toBe(false)
    database.connection.close()
  })

  it('reads the model ids stored on legacy rows for the model patrol', () => {
    const database = createPlatformDatabase(':memory:')
    database.connection.prepare(
      "insert into agent_entities (id, type, name, model, model_name, plan_model, small_model, mcps_json, disabled_tools_json, order_key, created_at, updated_at) values ('legacy', 'custom', 'Legacy', 'provider:a', 'A', 'provider:b', null, '[]', '[]', '0000', '2026-01-01', '2026-01-01')"
    ).run()

    expect(listChannelAgentModelIds(database)).toEqual(['provider:a', 'provider:b'])
    database.connection.close()
  })
})

describe('统一名册接入通道目录（C3b-1）', () => {
  const capabilityAgentIds = capabilityRegistry.flatMap((entry) =>
    entry.declaration.agents.map((agent) => agent.id))

  it('生成的注册表带 22 个能力包 agent', () => {
    expect(capabilityAgentIds).toHaveLength(22)
  })

  it('按统一名册建兼容表并生成 desired 名单（含 22 个能力包 agent）', () => {
    const database = createPlatformDatabase(':memory:')
    const product = {
      id: 'demo-product',
      agents: [{ id: 'product-agent', title: '产品级' }],
      capabilities: [...capabilityIds]
    } as unknown as ProductManifest

    ensureChannelAgentEntities(database, [product], capabilityRegistry)

    expect(readChannelAgentName(database, 'product-agent')).toBe('产品级')
    for (const id of capabilityAgentIds) {
      expect(readChannelAgentName(database, id), id).toBeDefined()
    }

    const desired = productKnownAgents(product, capabilityRegistry)
      .map((agent) => ({ id: agent.id, name: agent.title }))
    expect(desired.map((entry) => entry.id)).toEqual(['product-agent', ...capabilityAgentIds])
    expect(desired.map((entry) => entry.name).every((name) => name.trim() !== '')).toBe(true)
    database.connection.close()
  })
})
