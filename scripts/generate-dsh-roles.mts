/**
 * 把十二生肖角色渲染成旁路（DSH 侧）可读的文件。
 *
 * 为什么要过一道文件：平台不许 import 产品代码（分层规矩），而旁路的预置与名单需要那 22 行角色。
 * C4-2：角色输入改从 `capabilities/generated/capabilityRegistry` 读取（不再读产品的派生角色视图）；
 * 生成物 `build/dsh-roles.json` 的形状与字段与旧版逐字段相等。
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { CapabilityManifest } from '../platform/capability-registry/types'

import { capabilityRegistry } from '../capabilities/generated/capabilityRegistry'
import { agentPersona as briefingAgentPersona } from '../capabilities/briefing/agents/persona'
import { agentPersona as derivativesAgentPersona } from '../capabilities/derivatives/agents/persona'
import { agentPersona as eventWatchAgentPersona } from '../capabilities/event-watch/agents/persona'
import { agentPersona as fundsLedgerAgentPersona } from '../capabilities/funds-ledger/agents/persona'
import { agentPersona as intelligenceAgentPersona } from '../capabilities/intelligence/agents/persona'
import { agentPersona as macroResearchAgentPersona } from '../capabilities/macro-research/agents/persona'
import { agentPersona as marketOpenAgentPersona } from '../capabilities/market-open/agents/persona'
import { agentPersona as marketWatchAgentPersona } from '../capabilities/market-watch/agents/persona'
import { agentPersona as retrospectAgentPersona } from '../capabilities/retrospect/agents/persona'
import { agentPersona as sentimentAgentPersona } from '../capabilities/sentiment/agents/persona'
import { agentPersona as tradingDeskAgentPersona } from '../capabilities/trading-desk/agents/persona'
import { agentPersona as weMediaAgentPersona } from '../capabilities/we-media/agents/persona'
import { sharedSkills } from '../capabilities/shared-skills/index'
import { zodiacPresetPersona } from '../capabilities/shared-contracts/zodiacPresetPersona'
import { intelligenceAgentCapabilities } from '../products/market-intelligence/service/intelligence/agent-capabilities/capabilityCatalog'
import { agentAvatarAssets } from './dshRoleAvatarAssets.mts'

const PERSONA_BY_ID = new Map([
  briefingAgentPersona,
  derivativesAgentPersona,
  eventWatchAgentPersona,
  fundsLedgerAgentPersona,
  intelligenceAgentPersona,
  macroResearchAgentPersona,
  marketOpenAgentPersona,
  marketWatchAgentPersona,
  retrospectAgentPersona,
  sentimentAgentPersona,
  tradingDeskAgentPersona,
  weMediaAgentPersona
].map((persona) => [persona.agentId, persona]))

const declarations = capabilityRegistry.map((entry) => ({
  capabilityId: entry.id,
  declaration: entry.declaration as CapabilityManifest
}))
type AgentEntry = { capabilityId: string; agent: CapabilityManifest['agents'][number] }
const agents: AgentEntry[] = declarations.flatMap((entry) =>
  (entry.declaration.agents ?? []).map((agent) => ({ capabilityId: entry.capabilityId, agent })))

/** 顺序与旧 `allAgentRoles` 相同：12 主代理人（按 order）→ 写手（groupKind owner）→ 小弟（groupKind deputy）。 */
const groupOrderOf = (agent: CapabilityManifest['agents'][number]): number =>
  agent.role === 'lead' ? 0 : agent.groupKind === 'deputy' ? 2 : 1
agents.sort((left, right) =>
  groupOrderOf(left.agent) - groupOrderOf(right.agent)
  || (left.agent.order ?? 0) - (right.agent.order ?? 0)
  || left.agent.id.localeCompare(right.agent.id))

const titleOf = (agent: CapabilityManifest['agents'][number]): string =>
  agent.displayTitle ?? `${agent.title?.['zh-CN'] ?? agent.id}${agent.roleTitle === undefined ? '' : ` · ${agent.roleTitle['zh-CN']}`}`

// 侧栏分组名：小弟/写手取**主人**的显示名（用户 2026-12-11），主人自己就是自己的显示名。
const titleById = new Map(agents.map(({ agent }) => [agent.id, titleOf(agent)]))
const sectionNameOf = (agent: CapabilityManifest['agents'][number]): string => {
  if (agent.owner === undefined) return titleOf(agent)
  return titleById.get(agent.owner) ?? titleOf(agent)
}

const productSkillsRoot = join(process.cwd(), 'products', 'market-intelligence', 'skills')
const sharedSkillsRoot = join(process.cwd(), 'capabilities', 'shared-skills')
const capabilitySkillsRoot = join(process.cwd(), 'capabilities')
const capabilitySkillExists = (dir: string): boolean => {
  try {
    return readdirSync(capabilitySkillsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .some((entry) => existsSync(join(capabilitySkillsRoot, entry.name, 'skills', dir, 'SKILL.md')))
  } catch {
    return false
  }
}
for (const skill of sharedSkills) {
  if (!existsSync(join(sharedSkillsRoot, skill.dir, 'SKILL.md'))) {
    throw new Error(`generate-dsh-roles: 共享技能 ${skill.dir} 缺少 SKILL.md`)
  }
}
for (const { agent } of agents) {
  for (const dir of agent.skills ?? []) {
    if (!existsSync(join(productSkillsRoot, dir, 'SKILL.md'))
      && !existsSync(join(sharedSkillsRoot, dir, 'SKILL.md'))
      && !capabilitySkillExists(dir)) {
      throw new Error(`generate-dsh-roles: 角色 ${agent.id} 的技能目录 ${dir} 下没有 SKILL.md`)
    }
  }
}

const roles = agents.map(({ agent }) => {
  const persona = PERSONA_BY_ID.get(agent.id)
  return {
    id: agent.id,
    name: titleOf(agent),
    sectionName: sectionNameOf(agent),
    description: agent.description,
    order: agent.order,
    ...(agent.avatar === undefined && agentAvatarAssets[agent.id] === undefined ? {} : {
      avatarAsset: agent.avatar ?? agentAvatarAssets[agent.id]
    }),
    // 主目录保留旧字段（旁路按它认「审稿发帖」那一只）；多本技能另给一个数组。
    skillDir: (agent.skills ?? [])[0],
    skillDirs: [...(agent.skills ?? [])],
    tools: [...(agent.tools ?? [])],
    ...(agent.category === undefined ? {} : { category: agent.category }),
    ...(agent.groupKind === undefined ? {} : { groupKind: agent.groupKind }),
    ...(agent.builtinTools === undefined ? {} : { builtinTools: [...agent.builtinTools] }),
    ...(agent.previousNames === undefined ? {} : { previousNames: [...agent.previousNames] }),
    ...(agent.seedOnStartup === undefined ? {} : { seedOnStartup: agent.seedOnStartup }),
    ...(agent.color === undefined ? {} : { color: agent.color }),
    persona: zodiacPresetPersona({
      agentId: agent.id,
      displayTitle: titleOf(agent),
      en: agent.title?.['en-US'] ?? titleOf(agent),
      skills: agent.skills ?? [],
      ...(agent.personaLine === undefined ? {} : { personaLine: agent.personaLine }),
      ...(persona === undefined ? {} : { personaText: persona.zh })
    })
  }
})

/**
 * 只读能力的一份**旁路可读**副本（2026-12-11「数据常识」）：
 * 每个 bot 的 instructions 里要写「有什么数据、怎么取」，而平台不许 import 产品代码，
 * 所以清单从能力目录在这里渲染一次。**只搬事实**（id / 标题 / 必填参数 / 顶层返回字段），
 * 不在平台上手抄第二份；归属（谁最清楚）也不写死，运行时按角色表 tools 反查。
 * C4-2 暂留产品能力目录（待 handler 迁包后改读注册表；脚本已不再读产品角色表）。
 */
const propertyKeys = (schema: unknown): string[] => {
  const properties = (schema as { properties?: Record<string, unknown> } | undefined)?.properties
  return properties === undefined ? [] : Object.keys(properties)
}
const requiredKeys = (schema: unknown): string[] => {
  const required = (schema as { required?: unknown } | undefined)?.required
  return Array.isArray(required) ? required.filter((value): value is string => typeof value === 'string') : []
}
const capabilities = intelligenceAgentCapabilities
  .filter((capability) => capability.kind === 'read')
  .map((capability) => ({
    id: capability.id,
    title: capability.title,
    required: requiredKeys(capability.inputSchema),
    outputs: propertyKeys(capability.outputSchema)
  }))

const outDir = join(process.cwd(), 'build')
mkdirSync(outDir, { recursive: true })
const target = join(outDir, 'dsh-roles.json')
writeFileSync(target, `${JSON.stringify({ roles, capabilities }, null, 2)}\n`, 'utf8')
console.log(`generate-dsh-roles: ${target} (${roles.length} 个角色, ${capabilities.length} 条只读能力)`)
