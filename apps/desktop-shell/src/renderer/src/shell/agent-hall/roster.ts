/**
 * 壳层殿的名册派生（B2b）：投影里的 `roster` + `declarations` 是壳的唯一角色来源。
 *
 *  - 只画主代理人一格：名册 `role:'lead'`（`leadActorKeys` 的唯一口径来自平台 policy）；
 *  - 小弟/写手不占格：`leadOf(actorKey)` 归并到所属 lead（`createWorkLogActorPolicy`）；
 *  - 灰着的角色（声明 `enabled:false`）格子仍在但灰；
 *  - 行内写真实执行者：title/头像按真实 `actorKey` 取名册。
 */
import { createWorkLogActorPolicy, type AgentRosterPort, type RosterAgent } from '@platform/agent-hall/contracts/actorRoster'
import type {
  AgentHallActorDirectoryEntry,
  AgentHallDeclarationProjection,
  AgentHallFixedRoleProjection,
  AgentHallRosterEntry
} from '@platform/agent-hall/contracts/projection'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

export type HallRoster = readonly AgentHallRosterEntry[]
export type HallDeclarations = readonly AgentHallDeclarationProjection[]


/**
 * 记录取名/取色的名字表（不占岗位格）：把投影的 `directory` 里不在岗位名册里的角色
 * 追加成 `role:'fixed'` 的**仅取名条目**。`hallLeadActors` 只认 `lead`，所以不会长出新岗位格；
 * 岗位名册仍只由能力注册表的 lead/deputy + 固定角色组成。
 */
export function hallNameRosterOf(
  roster: HallRoster,
  directory: readonly AgentHallActorDirectoryEntry[] | undefined
): HallRoster {
  if (directory === undefined || directory.length === 0) return roster
  const known = new Set(roster.map((entry) => entry.agentId))
  const extra = directory
    .filter((entry) => !known.has(entry.agentId))
    .map((entry, index): AgentHallRosterEntry => ({
      agentId: entry.agentId,
      capabilityId: 'directory',
      role: 'fixed',
      ...(entry.ownerAgentId === undefined ? {} : { ownerAgentId: entry.ownerAgentId }),
      title: entry.title,
      ...(entry.roleTitle === undefined ? {} : { roleTitle: entry.roleTitle }),
      ...(entry.color === undefined ? {} : { color: entry.color }),
      order: 20000 + index
    }))
  return extra.length === 0 ? roster : [...roster, ...extra]
}

/**
 * 显示用名册：产品名册 + 平台固定角色（chief / channel-bot）的名字。
 * 固定角色不在产品名册里；不加进来，殿/抽屉会把它们显示成「未知角色」。
 * 它们以 `role: 'fixed'` 追加，不占 lead 格（`hallLeadActors` 只认 lead）。
 */
export function hallDisplayRosterOf(
  roster: HallRoster,
  fixedRoles: readonly AgentHallFixedRoleProjection[] | undefined
): HallRoster {
  if (fixedRoles === undefined || fixedRoles.length === 0) return roster
  const known = new Set(roster.map((entry) => entry.agentId))
  const extra = fixedRoles
    .filter((role) => !known.has(role.agentId))
    .map((role, index): AgentHallRosterEntry => ({
      agentId: role.agentId,
      capabilityId: 'platform',
      role: 'fixed',
      title: role.title,
      ...(role.color === undefined ? {} : { color: role.color }),
      order: 10000 + index
    }))
  return extra.length === 0 ? roster : [...roster, ...extra]
}

/** 从投影的 roster 数组造平台 policy（lead 清单 / 小弟归属 / 可写集合同一份）。 */
export function policyOf(roster: HallRoster): ReturnType<typeof createWorkLogActorPolicy> {
  const port: AgentRosterPort = {
    list: () =>
      roster.map(
        (entry): RosterAgent => ({
          agentId: entry.agentId,
          capabilityId: entry.capabilityId,
          role: entry.role,
          ...(entry.ownerAgentId === undefined ? {} : { ownerAgentId: entry.ownerAgentId }),
          title: entry.title,
          order: entry.order,
          ...(entry.color === undefined ? {} : { color: entry.color })
        })
      )
  }
  return createWorkLogActorPolicy(port)
}

export type HallActor = Readonly<{
  actorKey: string
  /** 所属能力 id（surfaces 按能力挂，按 lead 头像触发）。 */
  capabilityId: string
  title: string
  /** 干支名那一段（`title.split(' · ')[0]`）。 */
  shortTitle: string
  color?: string
  enabled: boolean
}>

/** 一格 = 名册里 `role:'lead'` 的角色（按名册 order），带声明 enabled 标记与标题。 */
export function hallLeadActors(roster: HallRoster, declarations: HallDeclarations, language: AppLanguage): readonly HallActor[] {
  const declared = new Map(declarations.map((entry) => [entry.actorKey, entry]))
  return roster
    .filter((entry) => entry.role === 'lead')
    .slice()
    .sort((left, right) => left.order - right.order)
    .map((entry) => {
      const title = entry.title[language] ?? entry.title['zh-CN'] ?? entry.agentId
      return Object.freeze({
        actorKey: entry.agentId,
        capabilityId: entry.capabilityId,
        title,
        shortTitle: (title.split(' · ')[0] ?? title).trim(),
        ...(entry.color === undefined ? {} : { color: entry.color }),
        enabled: declared.get(entry.agentId)?.enabled !== false
      })
    })
}

/** 任意 actorKey（主代理人/小弟/固定角色）的显示名：真实执行者用真实 actorKey 取名册。 */
export function actorTitleOf(roster: HallRoster, actorKey: string, language: AppLanguage): string {
  const entry = roster.find((candidate) => candidate.agentId === actorKey)
  if (entry === undefined) return ''
  return entry.title[language] ?? entry.title['zh-CN'] ?? actorKey
}

export function actorColorNameOf(roster: HallRoster, actorKey: string): string | undefined {
  return roster.find((candidate) => candidate.agentId === actorKey)?.color
}

/** 小弟 → 所属 lead；主代理人/固定角色/查不到返回 undefined（调用方退回原键）。 */
export function leadOfActor(policy: ReturnType<typeof createWorkLogActorPolicy>, actorKey: string): string | undefined {
  return policy.leadOf(actorKey)
}
