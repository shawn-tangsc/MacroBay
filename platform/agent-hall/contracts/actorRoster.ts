/**
 * 名册端口：殿显示谁、谁能写工作记录，都由这份名册说了算，通用层不认识任何具体角色。
 *
 * 三条口径（架构师 2026-12-17 §11.1.1 ③）：
 *  - **可写 = 名册全部 + 固定角色**（`AGENT_HALL_FIXED_ROLES`）。副手写不进来正是今天的老毛病。
 *  - **殿的 12 格只认 `role: 'lead'`**：`leadActorKeys` 是「谁是主要执行者」的唯一口径，
 *    格数与主代理人统计也从它来，不再另写一份角色表。
 *  - **未注入名册不许编造**：只认固定角色、殿显示 0 格，并记 `agent-hall.roster-missing`。
 */
import type { LocalizedText } from '../../product-manifest'

/**
 * 固定角色：不是任何能力的主代理人，也不进 12 格。
 * `chief` 是应用内主理人，`channel-bot` 是对外频道应答者（2026-12-18：频道应答也走统一工作记录）。
 */
export const AGENT_HALL_FIXED_ROLES = ['chief', 'channel-bot'] as const

export type RosterAgentRole = 'lead' | 'deputy' | 'fixed'

export type RosterAgent = Readonly<{
  /** 工作记录里的 `actorKey`（同一个 id，两处不许各起一个名）。 */
  agentId: string
  /** 所属能力包 id（H 阶段先由产品给，C7 后由能力注册表给）。 */
  capabilityId: string
  role: RosterAgentRole
  /** 小弟（`deputy`）的主人：必须指向名册里存在的一个 `lead`。 */
  ownerAgentId?: string
  title: LocalizedText
  /** 岗位名（如「行情观察台」，两语都给）；首页角色卡副标题，缺省不画。 */
  roleTitle?: LocalizedText
  avatarUrl?: string
  /** DS Bot 调色板名（可选；壳只按名字取色 token）。 */
  color?: string
  order: number
}>

export type AgentRosterPort = Readonly<{ list: () => readonly RosterAgent[] }>

export type WorkLogActorPolicy = Readonly<{
  /** 这一行能不能写：名册全体 + 固定角色。 */
  isWritable: (actorKey: string) => boolean
  /** 可写角色全表（建表 CHECK 要用完整清单，不能只给一个判定函数）。 */
  writableActorKeys: readonly string[]
  /** 12 格与主代理人统计的唯一口径：名册里 `role === 'lead'` 的 id，按 `order` 排。 */
  leadActorKeys: readonly string[]
  /** 小弟 → 所属 lead；不是小弟或查不到就 `undefined`（不猜归属）。 */
  leadOf: (actorKey: string) => string | undefined
  /** 没注入名册时为 `true`：调用方据此记 `agent-hall.roster-missing`、殿显示 0 格。 */
  rosterMissing: boolean
}>

/** 诊断事件名（日志用；不进界面）。 */
export const AGENT_HALL_DIAGNOSTICS = Object.freeze({
  rosterMissing: 'agent-hall.roster-missing',
  actorDeclarationMissing: 'agent-hall.actor-declaration-missing',
  detailProjectionFailed: 'agent-hall.detail-projection-failed'
})

/**
 * 由名册派生写权限、lead 口径与归并关系。**纯函数**：同一份名册永远得到同一份策略。
 *
 * `roster` 传 `undefined`/`null` 表示「还没注入」——不抛错、不编名单，只认固定角色。
 */
export function createWorkLogActorPolicy(roster: AgentRosterPort | null | undefined): WorkLogActorPolicy {
  const agents = roster === null || roster === undefined ? [] : roster.list()
  const writable = new Set<string>([...AGENT_HALL_FIXED_ROLES, ...agents.map((agent) => agent.agentId)])
  const leads = [...agents]
    .filter((agent) => agent.role === 'lead')
    .sort((left, right) => left.order - right.order)
    .map((agent) => agent.agentId)
  const owners = new Map<string, string>()
  for (const agent of agents) {
    if (agent.role !== 'deputy') continue
    if (agent.ownerAgentId === undefined) continue
    // 主人必须真的是名册里的 lead：指错就不归并（见下方 `leadOf`），不猜。
    if (!leads.includes(agent.ownerAgentId)) continue
    owners.set(agent.agentId, agent.ownerAgentId)
  }
  const writableKeys = Object.freeze([...AGENT_HALL_FIXED_ROLES, ...agents.map((agent) => agent.agentId)])
  return Object.freeze({
    isWritable: (actorKey: string) => writable.has(actorKey),
    writableActorKeys: writableKeys,
    leadActorKeys: Object.freeze(leads),
    leadOf: (actorKey: string) => owners.get(actorKey),
    rosterMissing: agents.length === 0
  })
}
