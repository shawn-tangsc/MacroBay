import type { DatabaseSync } from 'node:sqlite'

import { productIdentityAliases } from '@platform/product-identity/productIdentityAliases'

import type { PlatformMigration } from '../createPlatformDatabase'

/**
 * 把平台库里按 product_id 存的行从旧产品 id 迁到新 id。
 *
 * - `agent_product_tool_package_bindings` 以 (agent_id, product_id) 为主键：先插入新键（冲突时保留已有新行），
 *   再删除旧键，避免旧行直接 update 撞主键；
 * - `agent_product_tool_call_traces` 的 product_id 与 consumer_product_id 直接按旧值更新。
 */
export function migratePlatformProductIdentityAliases(
  connection: DatabaseSync,
  aliases: ReadonlyMap<string, string>
): void {
  for (const [from, to] of aliases) {
    if (from === to || from.trim() === '' || to.trim() === '') continue
    connection.prepare(`
      insert or ignore into agent_product_tool_package_bindings (agent_id, product_id, permission_mode, updated_at)
      select agent_id, ?, permission_mode, updated_at
      from agent_product_tool_package_bindings
      where product_id = ?
    `).run(to, from)
    connection.prepare('delete from agent_product_tool_package_bindings where product_id = ?').run(from)
    connection.prepare('update agent_product_tool_call_traces set product_id = ? where product_id = ?').run(to, from)
    connection.prepare('update agent_product_tool_call_traces set consumer_product_id = ? where consumer_product_id = ?').run(to, from)
  }
}

export const productIdentityAliasMigrations: PlatformMigration[] = [
  {
    id: '0057_product_identity_aliases',
    up: (connection) => migratePlatformProductIdentityAliases(connection, productIdentityAliases())
  }
]
