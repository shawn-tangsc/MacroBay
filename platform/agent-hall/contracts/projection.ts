/**
 * 殿的只读投影（B1，架构师 2026-12-17 定形）：
 *
 *   `agentHall.projection → { roster, declarations, duty }`
 *
 *  - `roster`：显示名单（`agentId / capabilityId / role / ownerAgentId? / title / color? / order`）。
 *    **不放头像 URL**——主进程产不出渲染层能加载的地址；头像走渲染层 `avatarUrls` 表（按 agentId 取，
 *    缺就退化色环，不编图）。
 *  - `declarations`：产品装配期注册的 actor 声明（字段、标签键、值键、版本、启用态），壳据此画字段标签。
 *  - `duty`：值班条（`today / lastAt / failed`）；平台表 `channel_dispatch_runs` 归平台，由平台注入
 *    的 duty 端口给；没注册＝`null`（界面不画那一条，不编数）。
 *
 * 壳源码零产品词、零 products import：这里给的全是平台自己认识的数据形状。
 */
import { allActorDeclarations } from './actorDeclarations'
import type { WorkLogActorDeclaration } from './workLog'
import { currentAgentRoster } from './rosterRegistry'
import type { AgentRosterPort as RosterPort, RosterAgentRole } from './actorRoster'
import { currentAgentDirectory } from './actorDirectory'
import { PLATFORM_ROLES, type PlatformRoleId } from '../../ai/agent/roles/platformRoles'

export type AgentHallDutyProjection = Readonly<{ today: number; lastAt: string | null; failed: number }> | null

export type AgentHallDutyPort = Readonly<{ read: () => AgentHallDutyProjection }>

export type AgentHallRosterEntry = Readonly<{
  agentId: string
  capabilityId: string
  role: RosterAgentRole
  ownerAgentId?: string
  title: Readonly<{ 'zh-CN': string; 'en-US': string }>
  /** 岗位名（双语，可选）；首页角色卡副标题。 */
  roleTitle?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  /** DS Bot 调色板名（可选）；壳只按名字取色 token，不认识角色。 */
  color?: string
  order: number
}>

/** 固定席位：中枢（coordinator）与对外频道（external），由平台从 PLATFORM_ROLES 生成，壳不猜。 */
export type AgentHallFixedRoleSeat = 'coordinator' | 'external'

export type AgentHallFixedRoleProjection = Readonly<{
  agentId: string
  seat: AgentHallFixedRoleSeat
  title: Readonly<{ 'zh-CN': string; 'en-US': string }>
  color?: string
}>

const FIXED_ROLE_SEATS: readonly Readonly<{ roleId: PlatformRoleId; seat: AgentHallFixedRoleSeat }>[] = Object.freeze([
  Object.freeze({ roleId: 'chief' as const, seat: 'coordinator' as const }),
  Object.freeze({ roleId: 'channel-bot' as const, seat: 'external' as const })
])

export type AgentHallDeclarationProjection = Readonly<{
  actorKey: string
  enabled: boolean
  payloadSchemaVersion: number
  eventKinds: WorkLogActorDeclaration['eventKinds']
  titleKeys: WorkLogActorDeclaration['titleKeys']
  detailRef: WorkLogActorDeclaration['detailRef']
  payload: Readonly<{
    fields: readonly Readonly<{
      name: string
      visible?: boolean
      labelKeys?: readonly string[]
      valueKeys?: Readonly<Record<string, string>>
    }>[]
  }>
}>

/** 记录取名/取色的名字表（不占岗位格；由产品装配期注册）。 */
export type AgentHallActorDirectoryEntry = Readonly<{
  agentId: string
  title: Readonly<{ 'zh-CN': string; 'en-US': string }>
  roleTitle?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  color?: string
  ownerAgentId?: string
}>

export type AgentHallProjection = Readonly<{
  roster: readonly AgentHallRosterEntry[]
  /** 记录/活动/详情取名与取色的名字表（不参与岗位格；缺省＝回退到 roster/fixedRoles）。 */
  directory?: readonly AgentHallActorDirectoryEntry[]
  fixedRoles: readonly AgentHallFixedRoleProjection[]
  declarations: readonly AgentHallDeclarationProjection[]
  duty: AgentHallDutyProjection
}>

let dutyPort: AgentHallDutyPort | undefined

export function registerAgentHallDutyPort(port: AgentHallDutyPort): void {
  if (dutyPort !== undefined) throw new Error('agent-hall: duty port already registered')
  dutyPort = port
}

export function resetAgentHallDutyPortForTests(): void {
  dutyPort = undefined
}

function rosterOf(port: RosterPort | undefined): readonly AgentHallRosterEntry[] {
  if (port === undefined) return []
  return Object.freeze(
    port.list().map((agent) =>
      Object.freeze({
        agentId: agent.agentId,
        capabilityId: agent.capabilityId,
        role: agent.role,
        ...(agent.ownerAgentId === undefined ? {} : { ownerAgentId: agent.ownerAgentId }),
        title: Object.freeze({ 'zh-CN': agent.title['zh-CN'], 'en-US': agent.title['en-US'] }),
        ...(agent.roleTitle === undefined
          ? {}
          : { roleTitle: Object.freeze({ 'zh-CN': agent.roleTitle['zh-CN'], 'en-US': agent.roleTitle['en-US'] }) }),
        ...(agent.color === undefined ? {} : { color: agent.color }),
        order: agent.order
      })
    )
  )
}

function fixedRolesOf(): readonly AgentHallFixedRoleProjection[] {
  return Object.freeze(
    FIXED_ROLE_SEATS.flatMap(({ roleId, seat }) => {
      const role = PLATFORM_ROLES[roleId]
      if (role === undefined) return []
      return [
        Object.freeze({
          agentId: role.id,
          seat,
          title: Object.freeze({ 'zh-CN': role.homeTitle['zh-CN'], 'en-US': role.homeTitle['en-US'] }),
          color: role.color
        })
      ]
    })
  )
}

function directoryOf(): readonly AgentHallActorDirectoryEntry[] {
  const port = currentAgentDirectory()
  if (port === undefined) return []
  return Object.freeze(port.list().map((entry) => Object.freeze({
    agentId: entry.agentId,
    title: Object.freeze({ 'zh-CN': entry.title['zh-CN'], 'en-US': entry.title['en-US'] }),
    ...(entry.roleTitle === undefined
      ? {}
      : { roleTitle: Object.freeze({ 'zh-CN': entry.roleTitle['zh-CN'], 'en-US': entry.roleTitle['en-US'] }) }),
    ...(entry.color === undefined ? {} : { color: entry.color }),
    ...(entry.ownerAgentId === undefined ? {} : { ownerAgentId: entry.ownerAgentId })
  })))
}

function declarationsOf(): readonly AgentHallDeclarationProjection[] {
  return Object.freeze(
    allActorDeclarations().map((declaration) =>
      Object.freeze({
        actorKey: declaration.actorKey,
        enabled: declaration.enabled,
        payloadSchemaVersion: declaration.payloadSchemaVersion,
        eventKinds: declaration.eventKinds,
        titleKeys: declaration.titleKeys,
        detailRef: declaration.detailRef,
        payload: Object.freeze({
          fields: Object.freeze(
            declaration.payload.fields.map((field) =>
              Object.freeze({
                name: field.name,
                ...(field.visible === undefined ? {} : { visible: field.visible }),
                ...(field.labelKeys === undefined ? {} : { labelKeys: field.labelKeys }),
                ...(field.valueKeys === undefined ? {} : { valueKeys: field.valueKeys })
              })
            )
          )
        })
      })
    )
  )
}

/** 只读投影的构造器：roster / declarations 来自已注册的那一份，duty 来自平台端口（缺省 null）。 */
export function buildAgentHallProjection(): AgentHallProjection {
  return Object.freeze({
    roster: rosterOf(currentAgentRoster()),
    directory: directoryOf(),
    fixedRoles: fixedRolesOf(),
    declarations: declarationsOf(),
    duty: dutyPort?.read() ?? null
  })
}
