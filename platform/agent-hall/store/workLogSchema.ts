import type { DatabaseSync } from 'node:sqlite'

import { createWorkLogActorPolicy } from '../contracts/actorRoster'
import { ensureCapabilityWorkLogActorDeclarations } from '../contracts/capabilityWorkLogActors'
import { capabilityRegistryAgentRoster } from '../contracts/capabilityRoster'
import { ensureWorkLogSchema } from './workLogStore'

/**
 * 建表与旧库迁移的统一入口（B3-3）：名册策略来自能力注册表的生成名册，平台不认识产品角色表。
 * 调用方只管「确保这张表在」，迁移/重建/对账只有这一份实现。
 */
export function createWorkLogSchema(database: DatabaseSync): void {
  ensureCapabilityWorkLogActorDeclarations()
  ensureWorkLogSchema(database, createWorkLogActorPolicy(capabilityRegistryAgentRoster))
}
