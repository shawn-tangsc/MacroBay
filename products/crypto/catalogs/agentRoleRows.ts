/**
 * 角色行视图（纯数据）：只依赖生成的 `capabilityAgentRoles`，不含任何能力运行时入口。
 *
 * 渲染层（殿详情注册）与主进程（分析编排、通知署名）都要读这份角色行；两边共用本模块，
 * 渲染层才不会经 `agentRoleCatalog` 把能力包的 `node:*` 主进程入口拖进浏览器模块图。
 */
import type { CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
import { capabilityAgentRoles } from '@capabilities/generated/capabilityAgentRoles'

export type AgentRole = CapabilityAgentRoleRow

const allPackageRoles: readonly AgentRole[] = capabilityAgentRoles

const orderRoles = (roles: readonly AgentRole[]): readonly AgentRole[] => Object.freeze(
  [...roles].sort((left, right) => Number(left.order) - Number(right.order) || left.agentId.localeCompare(right.agentId))
)

/** 十二主代理人（lead），按旧表顺序。 */
export const agentRoles: readonly AgentRole[] = orderRoles(
  allPackageRoles.filter((role) => role.ownerAgentId === undefined)
)

/** 六个专职写手（we-media 小弟），顺序即 we-media 包内顺序。 */
const writerRoles: readonly AgentRole[] = Object.freeze(
  allPackageRoles.filter((role) => role.ownerAgentId === 'zodiac-snake')
)

const writerIds = new Set(writerRoles.map((role) => role.agentId))
/** 丑牛/申猴的四名小弟（不含已单列的写手）。 */
const deputyRoles: readonly AgentRole[] = orderRoles(
  allPackageRoles.filter((role) => role.ownerAgentId !== undefined && !writerIds.has(role.agentId))
)

export const allAgentRoles: readonly AgentRole[] = Object.freeze([...agentRoles, ...writerRoles, ...deputyRoles])
