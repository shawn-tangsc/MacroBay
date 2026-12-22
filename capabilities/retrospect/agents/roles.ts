/**
 * 午马（持仓复盘台）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 *
 * R52 v2「持仓 + 复盘」：角色行由本包唯一声明，manifest 经 `agentDeclarationFromRole` 投影；
 * 技能 `holdings-review` + `plain-speech`。B0 仍不启用（`enabled: false`），
 * 读口工具随 B2/B3/B4 落地时再声明，不提前挂指向空实现的工具名。
 */
import type { CapabilityAgentDeclaration } from '@platform/capability-registry/types'
import { agentDeclarationFromRole, type CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type RetrospectAgentDeclaration = CapabilityAgentDeclaration

export const RETROSPECT_HORSE_AGENT_ID = 'zodiac-horse'

/** 显示元数据由本包角色行唯一声明：标题、岗位名、颜色、排序。 */
export const retrospectAgentRoles: readonly CapabilityAgentRoleRow[] = Object.freeze([
  Object.freeze({
    zodiacKey: "positionReview",
    emoji: "🐴",
    zh: "午马",
    en: "Horse",
    agentId: "zodiac-horse",
    color: "brown",
    title: "午马 · 持仓复盘台",
    beastAge: 2100,
    formAge: 38,
    heightCm: 195,
    moduleName: "持仓复盘",
    moduleNameEn: "Position review",
    enabled: false,
    description: "只读接入读者自己的币安、OKX 账户，看当前持仓与敞口、已平仓交易，并对单笔已平仓交易做复盘；不交易。",
    skillIds: ["holdings-review-skill-v1", "plain-speech-skill-v1"],
    tools: [],
    order: "0700"
  })
])

/** manifest 声明投影：由本包角色行派生（skills/tools/description 等同一份数据，不手抄第二份）。 */
export const retrospectAgentDeclarations: readonly RetrospectAgentDeclaration[] = Object.freeze(
  retrospectAgentRoles.map((row) => agentDeclarationFromRole(row, row.ownerAgentId === undefined ? { persona: './agents/persona.ts' } : {}))
)
