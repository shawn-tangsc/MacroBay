/**
 * 把十二生肖角色渲染成旁路（DSH 侧）可读的文件。
 *
 * 为什么要过一道文件：平台不许 import 产品代码（分层规矩），而旁路的预置与名单需要那 12 行表。
 * 与 `generate-analyst-shared-writing` 同一条通道：构建期在这里渲染，主进程运行时只读文件。
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { allAgentRoles } from '../products/market-intelligence/contracts/agentRoleCatalog'
import { marketIntelligenceSkills } from '../products/market-intelligence/contracts/agentSkills'
import { sharedSkills } from '../capabilities/shared-skills/index'
import { agentAvatarAssets } from '../products/market-intelligence/contracts/agentAvatarAssets'
import { intelligenceAgentCapabilities } from '../products/market-intelligence/service/intelligence/agent-capabilities/capabilityCatalog'
import { zodiacPresetPersona } from '../products/market-intelligence/agents/agents/zodiacPresetPersona'

// 侧栏分组名：小弟/写手取**主人**的模块名（用户 2026-12-11），主人自己就是自己的 title。
// 只在这里派生一次，平台侧不再按名字猜。
const titleById = new Map(allAgentRoles.map((role) => [role.agentId, role.title]))
const sectionNameOf = (role: (typeof allAgentRoles)[number]): string => {
  if (role.ownerAgentId === undefined) return role.title
  const owner = titleById.get(role.ownerAgentId)
  if (owner === undefined) return role.title
  // 用户 2026-12-11（第三次强调）：**小弟和主人同一个分组**，没有「 · 小弟」这种组。
  // 写手与小弟都跟着主人走；主人自己没有主人，用自己的 title。
  return owner
}

const productSkillsRoot = join(process.cwd(), 'products', 'market-intelligence', 'agents', 'skills')
const sharedSkillsRoot = join(process.cwd(), 'capabilities', 'shared-skills')
/** 能力包技能根（架构师 2026-12-18）：`capabilities/<packId>/skills/<skillDir>/SKILL.md`。 */
const capabilitySkillsRoot = join(process.cwd(), 'capabilities')
const CAPABILITY_SKILL_MODULE = /^@capabilities\/([^/]+)\/skills\/(.+)$/u
const sharedSkillById = new Map<string, string>(sharedSkills.map((skill) => [skill.id, skill.dir]))
const skillDirById = new Map<string, string>()
/**
 * 技能 `module` → 目录名（挂载用的仍是不带前缀的 skill id 同名目录）。
 *
 * 两种写法：产品里的 `./agents/skills/<dir>`，能力包里的
 * `@capabilities/<packId>/skills/<dir>`。第二种的归属包只用于校验 SKILL.md 在哪，
 * 不改目录名——改名等于改 Bot 的技能名。
 */
function skillDirOf(skill: (typeof marketIntelligenceSkills)[number]): string | undefined {
  if (skill.module === undefined) return undefined
  if (skill.module.startsWith('./agents/skills/')) return skill.module.slice('./agents/skills/'.length)
  return CAPABILITY_SKILL_MODULE.exec(skill.module)?.[2]
}
for (const skill of marketIntelligenceSkills) {
  const dir = sharedSkillById.get(skill.id) ?? skillDirOf(skill)
  if (dir === undefined) throw new Error(`generate-dsh-roles: 技能 ${skill.id} 没有可解析的目录`)
  skillDirById.set(skill.id, dir)
}
for (const [id, dir] of sharedSkillById) {
  if (!skillDirById.has(id)) skillDirById.set(id, dir)
  if (!existsSync(join(sharedSkillsRoot, dir, 'SKILL.md'))) {
    throw new Error(`generate-dsh-roles: 共享技能 ${dir} 缺少 SKILL.md`)
  }
}
const capabilitySkillExists = (dir: string): boolean => {
  try {
    return readdirSync(capabilitySkillsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .some((entry) => existsSync(join(capabilitySkillsRoot, entry.name, 'skills', dir, 'SKILL.md')))
  } catch {
    return false
  }
}
for (const [id, dir] of skillDirById) {
  if (!existsSync(join(productSkillsRoot, dir, 'SKILL.md'))
    && !existsSync(join(sharedSkillsRoot, dir, 'SKILL.md'))
    && !capabilitySkillExists(dir)) {
    throw new Error(`generate-dsh-roles: 技能 ${id} 的目录 ${dir} 下没有 SKILL.md`)
  }
}
function resolveSkillDir(id: string): string {
  const dir = skillDirById.get(id)
  if (dir === undefined) throw new Error(`generate-dsh-roles: 角色引用了未注册的技能 ${id}`)
  return dir
}

const roles = allAgentRoles.map((role) => ({
  id: role.agentId,
  name: role.title,
  sectionName: sectionNameOf(role),
  description: role.description,
  order: Number(role.order),
  // 头像素材归产品角色包：产品契约里写明路径，平台按生成物读，不在平台手抄一份生肖头像表。
  ...(agentAvatarAssets[role.agentId] === undefined ? {} : { avatarAsset: agentAvatarAssets[role.agentId] }),
  // 主目录保留旧字段（旁路按它认「审稿发帖」那一只）；多本技能另给一个数组。
  skillDir: resolveSkillDir(role.skillIds[0]!),
  skillDirs: role.skillIds.map((id) => resolveSkillDir(id)),
  tools: [...role.toolIds],
  // 小弟的分类与「不常驻」一起进生成物（平台按 id 派单时不建常驻 bot）。
  ...(role.category === undefined ? {} : { category: role.category }),
  ...(role.groupKind === undefined ? {} : { groupKind: role.groupKind }),
  ...(role.builtinTools === undefined ? {} : { builtinTools: [...role.builtinTools] }),
  ...(role.previousNames === undefined ? {} : { previousNames: [...role.previousNames] }),
  ...(role.seedOnStartup === undefined ? {} : { seedOnStartup: role.seedOnStartup }),
  // 侧栏颜色也是角色表的一部分（用户 2026-12-11）：一处派生，平台不手写第二份。
  ...(role.color === undefined ? {} : { color: role.color }),
  persona: zodiacPresetPersona(role)
}))

/**
 * 只读能力的一份**旁路可读**副本（2026-12-11「数据常识」）：
 * 每个 bot 的 instructions 里要写「有什么数据、怎么取」，而平台不许 import 产品代码，
 * 所以清单从能力目录在这里渲染一次。**只搬事实**（id / 标题 / 必填参数 / 顶层返回字段），
 * 不在平台上手抄第二份；归属（谁最清楚）也不写死，运行时按角色表 toolIds 反查。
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
