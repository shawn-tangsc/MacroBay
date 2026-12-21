/**
 * 产品侧角色视图（C8）：**不含第二份角色数据表**。
 *
 * 22 行角色的元数据由各能力包 `agents/roles.ts` 携带，经 `@capabilities/<pkg>` 公开入口导出；
 * 这里只按旧表的顺序聚合与派生查询，供产品装配、分析编排、通知署名与构建脚本使用。
 * 旧的产品 `contracts/agentRoles.ts` 已删除；新增/修改角色只改对应能力包。
 */
import type { CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
import { briefingAgentRoles } from '@capabilities/briefing/capability.manifest'
import { derivativesAgentRoles } from '@capabilities/derivatives/capability.manifest'
import { eventWatchAgentRoles } from '@capabilities/event-watch/capability.manifest'
import { fundsLedgerAgentRoles } from '@capabilities/funds-ledger/capability.manifest'
import { intelligenceAgentRoles } from '@capabilities/intelligence/capability.manifest'
import { macroResearchAgentRoles } from '@capabilities/macro-research/capability.manifest'
import { marketOpenAgentRoles } from '@capabilities/market-open/capability.manifest'
import { marketWatchAgentRoles } from '@capabilities/market-watch/capability.manifest'
import { retrospectAgentRoles } from '@capabilities/retrospect/capability.manifest'
import { sentimentAgentRoles } from '@capabilities/sentiment/capability.manifest'
import { tradingDeskAgentRoles } from '@capabilities/trading-desk/capability.manifest'
import { weMediaDeputyRoles, weMediaRoleRows } from '@capabilities/we-media/capability.manifest'
import { capabilityAnalysisRoleProjection } from '@capabilities/generated/capabilityAnalysisRoleProjection'
import { createAnalysisRoleResolver } from '@platform/ai/analysis-run/run/role'

export type AgentRole = CapabilityAgentRoleRow

const allPackageRoles: readonly AgentRole[] = Object.freeze([
  ...briefingAgentRoles,
  ...derivativesAgentRoles,
  ...eventWatchAgentRoles,
  ...fundsLedgerAgentRoles,
  ...intelligenceAgentRoles,
  ...macroResearchAgentRoles,
  ...marketOpenAgentRoles,
  ...marketWatchAgentRoles,
  ...retrospectAgentRoles,
  ...sentimentAgentRoles,
  ...tradingDeskAgentRoles,
  ...weMediaRoleRows
])

const orderRoles = (roles: readonly AgentRole[]): readonly AgentRole[] => Object.freeze(
  [...roles].sort((left, right) => Number(left.order) - Number(right.order) || left.agentId.localeCompare(right.agentId))
)

/** 十二主代理人（lead），按旧表顺序。 */
export const agentRoles: readonly AgentRole[] = orderRoles(
  allPackageRoles.filter((role) => role.ownerAgentId === undefined)
)

/** 六个专职写手（we-media 小弟），顺序即 we-media 包内顺序。 */
export const writerRoles: readonly AgentRole[] = weMediaDeputyRoles

const writerIds = new Set(writerRoles.map((role) => role.agentId))
/** 丑牛/申猴的四名小弟（不含已单列的写手）。 */
export const deputyRoles: readonly AgentRole[] = orderRoles(
  allPackageRoles.filter((role) => role.ownerAgentId !== undefined && !writerIds.has(role.agentId))
)

export const allAgentRoles: readonly AgentRole[] = Object.freeze([...agentRoles, ...writerRoles, ...deputyRoles])

/** 12 枚生肖的键（守卫用；顺序即侧栏顺序）。 */
export const agentRoleKeys: readonly string[] = Object.freeze(agentRoles.map((role) => role.zodiacKey))

/** 按 agentId 取那一行。取不到就抛——角色表里查不到这个 id 时立刻失败。 */
export function agentRoleOf(agentId: string): AgentRole {
  const role = allAgentRoles.find((entry) => entry.agentId === agentId)
  if (role === undefined) throw new Error(`agent-role-unknown: ${agentId}`)
  return role
}

/** 还没挂徽记键的三枚：角色已定，标里照建，徽记键等产生运行再挂。 */
export const RESERVED_ZODIAC_KEYS: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
  dailyReview: ['🐴', '午马'],
  marketTrading: ['🐷', '亥猪'],
  publishReview: ['🐍', '巳蛇']
})

/**
 * 整表版本（用户 2026-12-05：能力会随版本升级，老安装要对齐）。
 * 任何一次改动 `instructions`、`skillIds`、`tools`、标题或顺序，都要 +1。
 */
export const AGENT_ROLE_COPY_REVISION = 24

export const AGENT_ROLE_SEED_VERSION = 40

/** 表内容摘要：`agentId` 之外所有会影响读者所见能力的列都进摘要（顺序也算）。 */
export function agentRoleTableDigest(roles: readonly AgentRole[] = allAgentRoles): string {
  const material = [`copy:${AGENT_ROLE_COPY_REVISION}`, ...roles
    .map((role) => [role.agentId, role.zodiacKey, role.emoji, role.title, role.description, role.skillIds.join('+'), role.order, role.personaLine ?? '', ...role.tools, ...(role.builtinTools ?? [])].join('\u0001'))]
    .join('\u0002')
  let hash = 0x811c9dc5
  for (let index = 0; index < material.length; index += 1) {
    hash ^= material.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

export const AGENT_ROLE_SEAL = Object.freeze({
  version: AGENT_ROLE_SEED_VERSION,
  digest: '64eb0597',
  previous: Object.freeze({ version: 39, digest: 'a3c52a0c' })
})

/**
 * 分析运行的生肖作者解析：roles 表与能力触发投影的唯一注入处。
 * 机制在平台 `run/role`，产品角色目录只负责提供角色行与日历发布的旧排序规则。
 */
const analysisRoleResolver = createAnalysisRoleResolver({
  roles: agentRoles,
  projection: capabilityAnalysisRoleProjection,
  moduleBeforeSignal: ['macro-calendar']
})

export const analysisAuthorZodiacKeys = analysisRoleResolver.authorZodiacKeys
export const analysisModuleZodiac = analysisRoleResolver.moduleZodiac
export const analysisRoleForZodiacKey = analysisRoleResolver.roleForZodiacKey
export const analysisRoleForTrigger = analysisRoleResolver.roleForTrigger
export type { AnalysisAuthorRole } from '@platform/ai/analysis-run/run/role'
