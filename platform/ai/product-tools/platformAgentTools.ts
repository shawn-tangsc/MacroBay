import type { AppLanguage } from '../../settings/schema/appSettings'
import { handleGetAgentRoster, type AgentRosterCatalogEntry, type AgentRosterRole } from '../../agent-hall'
import type { ProductManifest } from '../../product-manifest'
import type { ProductAgentToolRegistry } from './ProductAgentToolRegistry'
import { rosterCapabilities } from './rosterCapability'
import { toManifestRegistrations } from './toManifestRegistrations'
import { capabilityAgentRoles } from '@capabilities/generated/capabilityAgentRoles'
import { buildPlatformCapabilityCatalog } from './capabilityCatalog'

/**
 * 平台级 agent 工具注册入口（不归属任何能力包）。
 *
 * 目前只有名册工具 `get_agent_roster`：元数据在本目录 `rosterCapability.ts`，handler 在
 * `platform/agent-hall/read/agentRosterTool.ts`。角色表与工具目录仍是产品/能力数据，
 * 由装配处在启动时经 `setPlatformAgentRosterSources` 注入；平台本文件不 import 产品。
 */
export type PlatformAgentRosterSources = Readonly<{
  roles?: readonly AgentRosterRole[]
  catalog?: readonly AgentRosterCatalogEntry[]
}>

let rosterSources: PlatformAgentRosterSources | undefined

/** 产品/能力装配注入角色表与工具目录；传 `undefined` 供用例清理。 */
export function setPlatformAgentRosterSources(sources: PlatformAgentRosterSources | undefined): void {
  rosterSources = sources
}

export function registerPlatformAgentTools(
  registry: ProductAgentToolRegistry,
  productManifests: readonly ProductManifest[],
  deps: Readonly<{ getAppLanguage: () => Promise<AppLanguage> }>
): void {
  for (const manifest of productManifests) {
    const registered = new Set(registry.listToolsForProduct(manifest.id).map((tool) => tool.toolName))
    for (const capability of rosterCapabilities) {
      // 过渡期：旧产品目录仍可能登记同名工具；已有则让旧路径先跑，等旧目录删除后由本入口接管。
      if (registered.has(capability.id)) continue
      const registration = toManifestRegistrations([capability], manifest.id)[0]!
      const handlerId = capability.handlerId.startsWith(`${manifest.id}.`)
        ? capability.handlerId
        : `${manifest.id}.${capability.handlerId}`
      registry.registerToolMetadata({ ...registration, handlerId })
      registry.registerHandler({
        productId: manifest.id,
        handlerId,
        handle: async (input) => {
          const roles = rosterSources?.roles ?? capabilityAgentRoles
          const catalog = rosterSources?.catalog ?? buildPlatformCapabilityCatalog({ productId: manifest.id })
          return handleGetAgentRoster(input, {
            getAppLanguage: deps.getAppLanguage,
            roles,
            catalog
          })
        }
      })
    }
  }
}
