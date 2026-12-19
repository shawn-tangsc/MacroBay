import { productKnownAgents, type ProductCapabilityAgentSource, type ProductManifest } from '../../product-manifest'
import type { PlatformDatabase } from '../../storage/platformDatabase/createPlatformDatabase'

export type DesiredChannelAgentName = Readonly<{ id: string; name: string }>

/**
 * 旧助手运行时退役后，通道仍然按 `agent_entities` 表确认归属并为回复上下文取角色名。
 * 这里只保留这张兼容表所需的最小读写，不再构造旧 agent store 引擎。
 */
export function ensureChannelAgentEntities(
  database: PlatformDatabase,
  manifests: readonly ProductManifest[],
  capabilityRegistry: readonly ProductCapabilityAgentSource[] = []
): void {
  const insert = database.connection.prepare(
    `insert or ignore into agent_entities (
      id, type, name, description, instructions, model, model_name, plan_model, small_model,
      mcps_json, disabled_tools_json, configuration_json, order_key, created_at, updated_at
    ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  const now = new Date().toISOString()
  let order = 0
  database.transact(() => {
    for (const manifest of manifests) {
      for (const agent of productKnownAgents(manifest, capabilityRegistry)) {
        insert.run(
          agent.id,
          'claude-code',
          agent.title,
          agent.description ?? null,
          null,
          null,
          null,
          null,
          null,
          '[]',
          '[]',
          null,
          String(order).padStart(4, '0'),
          now,
          now
        )
        order += 1
      }
    }
  })
}

export function syncChannelAgentNames(input: Readonly<{
  database: PlatformDatabase
  desired: readonly DesiredChannelAgentName[]
  log?: (event: string, fields?: Record<string, unknown>) => void
}>): boolean {
  const wanted = new Map(input.desired
    .filter((entry) => entry.id.trim() !== '' && entry.name.trim() !== '')
    .map((entry) => [entry.id.trim(), entry.name.trim()]))
  if (wanted.size === 0) return false
  const update = input.database.connection.prepare(
    'update agent_entities set name = ? where id = ? and name <> ?'
  )
  let changed = false
  input.database.transact(() => {
    for (const [id, name] of wanted) {
      const result = update.run(name, id, name)
      if (Number(result.changes) > 0) changed = true
    }
  })
  if (changed) input.log?.('product-agent-names-synced', { agents: wanted.size })
  return changed
}

export function readChannelAgentName(database: PlatformDatabase, agentId: string): string | undefined {
  const row = database.connection.prepare('select name from agent_entities where id = ?').get(agentId) as
    { name?: unknown } | undefined
  return typeof row?.name === 'string' && row.name.trim() !== '' ? row.name : undefined
}

export function listChannelAgentModelIds(database: PlatformDatabase): string[] {
  const rows = database.connection.prepare(
    'select model, plan_model, small_model from agent_entities'
  ).all() as Array<{ model?: unknown; plan_model?: unknown; small_model?: unknown }>
  const ids: string[] = []
  for (const row of rows) {
    for (const value of [row.model, row.plan_model, row.small_model]) {
      if (typeof value === 'string' && value.length > 0) ids.push(value)
    }
  }
  return ids
}
