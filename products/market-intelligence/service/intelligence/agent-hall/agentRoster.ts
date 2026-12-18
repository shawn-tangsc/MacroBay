/**
 * 产品侧的名册实现（H 阶段，C3 显示侧切换后仍作**写校验**名册）：
 * 把现有角色表投影成通用层要的 `AgentRosterPort`。殿显示已改由
 * `@platform/agent-hall/contracts/capabilityRoster` 从能力注册表构建，这里只服务
 * `createWorkLogActorPolicy`（`recordWork` 写入校验与 `workLogReader` 归并），
 * 让其余 10 只尚未迁入能力层的角色仍可写可读，等 C3/C6 收口时再切。
 *
 * 口径：
 *  - `agentRoles`（12 只）是**主代理人**：只有它们进殿的 12 格；
 *  - 写手与小弟（`writerRoles` / `deputyRoles`）是 `deputy`，`ownerAgentId` 指向主人；
 *  - 固定角色（`chief`）由通用层自己认，不在这里出现。
 *
 * 这里只做投影，不新增任何角色表：名单的唯一真源仍是 `contracts/agentRoles.ts`。
 */
import type { AgentRosterPort, RosterAgent } from '@platform/agent-hall/contracts/actorRoster'

import { agentRoles, allAgentRoles, type AgentRole } from '../../../contracts/agentRoles'

const LEAD_IDS: ReadonlySet<string> = new Set(agentRoles.map((role) => role.agentId))

/** 岗位名的英文（首页角色卡副标题；中文用 `moduleName` 原文，两语都给）。 */
const MODULE_TITLE_EN: Readonly<Record<string, string>> = Object.freeze({
  行情观察台: 'Market watch',
  事件监听台: 'Event desk',
  情绪交易所: 'Sentiment exchange',
  日报社: 'Daily newsroom',
  宏观研究所: 'Macro research',
  新闻编辑部: 'Newsroom',
  复盘台: 'Review desk',
  资金账房: 'Funds ledger',
  情报黑市: 'Intel bazaar',
  开盘钟楼: 'Market bell',
  合约赌坊: 'Derivatives pit',
  交易厅: 'Trading floor'
})

function roleTitleOf(role: AgentRole): RosterAgent['roleTitle'] {
  if (role.moduleName === undefined || role.moduleName.trim() === '') return undefined
  return Object.freeze({
    'zh-CN': role.moduleName,
    'en-US': MODULE_TITLE_EN[role.moduleName] ?? role.moduleName
  })
}

function toRosterAgent(role: AgentRole): RosterAgent {
  const lead = LEAD_IDS.has(role.agentId)
  const roleTitle = roleTitleOf(role)
  return Object.freeze({
    agentId: role.agentId,
    // H 阶段还没有能力包，先统一挂在产品名下；C7 换成能力 id。
    capabilityId: role.moduleName ?? 'market-intelligence',
    role: lead ? 'lead' : 'deputy',
    ...(role.ownerAgentId === undefined ? {} : { ownerAgentId: role.ownerAgentId }),
    title: Object.freeze({ 'zh-CN': role.zh, 'en-US': role.en }),
    ...(roleTitle === undefined ? {} : { roleTitle }),
    ...(role.color === undefined ? {} : { color: role.color }),
    order: Number(role.order)
  })
}

/** 进程内唯一的一份名册投影（纯数据，不含状态）。 */
export const marketIntelligenceAgentRoster: AgentRosterPort = Object.freeze({
  list: () => allAgentRoles.map(toRosterAgent)
})
