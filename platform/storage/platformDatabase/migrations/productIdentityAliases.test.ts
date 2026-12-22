import { describe, expect, it } from 'vitest'

import { createPlatformDatabase } from '../createPlatformDatabase'
import { migratePlatformProductIdentityAliases } from './productIdentityAliases'

const aliases = new Map([['legacy-product', 'new-product']])

describe('platform product id migration', () => {
  it('moves tool bindings and traces from the legacy product id to the new one', () => {
    const database = createPlatformDatabase(':memory:')
    const { connection } = database
    connection.prepare(
      'insert into agent_product_tool_package_bindings (agent_id, product_id, permission_mode, updated_at) values (?, ?, ?, ?)'
    ).run('agent-1', 'legacy-product', 'allow', '2026-01-01T00:00:00.000Z')
    connection.prepare(`
      insert into agent_product_tool_call_traces (
        tool_call_id, product_id, tool_name, handler_id, schema_version, consumer_product_id,
        agent_id, agent_session_id, input_hash, started_at, status
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('call-1', 'legacy-product', 'tool-a', 'handler-a', 1, 'legacy-product',
      'agent-1', 'session-1', 'in', '2026-01-01T00:00:00.000Z', 'completed')

    migratePlatformProductIdentityAliases(connection, aliases)

    expect(connection.prepare('select product_id from agent_product_tool_package_bindings where agent_id = ?').get('agent-1'))
      .toEqual({ product_id: 'new-product' })
    expect(connection.prepare('select product_id, consumer_product_id from agent_product_tool_call_traces where tool_call_id = ?').get('call-1'))
      .toEqual({ product_id: 'new-product', consumer_product_id: 'new-product' })
  })

  it('keeps an existing new binding when both old and new rows exist, and removes the old row', () => {
    const database = createPlatformDatabase(':memory:')
    const { connection } = database
    const insert = connection.prepare(
      'insert into agent_product_tool_package_bindings (agent_id, product_id, permission_mode, updated_at) values (?, ?, ?, ?)'
    )
    insert.run('agent-1', 'new-product', 'deny', '2026-01-02T00:00:00.000Z')
    insert.run('agent-1', 'legacy-product', 'allow', '2026-01-01T00:00:00.000Z')

    migratePlatformProductIdentityAliases(connection, aliases)

    expect(connection.prepare('select product_id, permission_mode from agent_product_tool_package_bindings where agent_id = ?').all('agent-1'))
      .toEqual([{ product_id: 'new-product', permission_mode: 'deny' }])
  })
})
