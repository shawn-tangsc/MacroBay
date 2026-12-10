/**
 * 把十二生肖角色渲染成旁路（DSH 侧）可读的文件。
 *
 * 为什么要过一道文件：平台不许 import 产品代码（分层规矩），而旁路的预置与名单需要那 12 行表。
 * 与 `generate-analyst-shared-writing` 同一条通道：构建期在这里渲染，主进程运行时只读文件。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { allAgentRoles } from '../products/market-intelligence/contracts/agentRoles'
import { zodiacPresetPersona } from '../products/market-intelligence/agents/agents/zodiacAgentSeed'

// 侧栏分组名：小弟/写手取**主人**的模块名（用户 2026-12-11），主人自己就是自己的 title。
// 只在这里派生一次，平台侧不再按名字猜。
const titleById = new Map(allAgentRoles.map((role) => [role.agentId, role.title]))
const sectionNameOf = (role: (typeof allAgentRoles)[number]): string => {
  if (role.ownerAgentId === undefined) return role.title
  const owner = titleById.get(role.ownerAgentId)
  if (owner === undefined) return role.title
  // 小弟自成一组：<主人短名> · 小弟（用户 2026-12-11 的写法：「丑牛 · 小弟」「申猴 · 小弟」）；
  // 主人 title 是「丑牛 · 日历播报」，取第一个「 · 」前的短名，不叠成三段。
  // 写手与主人同组，不加后缀。
  return role.groupKind === 'deputy' ? `${owner.split(' · ')[0]} · 小弟` : owner
}

const roles = allAgentRoles.map((role) => ({
  id: role.agentId,
  name: role.title,
  sectionName: sectionNameOf(role),
  description: role.description,
  order: Number(role.order),
  // 主目录保留旧字段（旁路按它认「审稿发帖」那一只）；多本技能另给一个数组。
  skillDir: role.skillIds[0]!.replace(/-skill-v\d+$/u, ''),
  skillDirs: role.skillIds.map((id) => id.replace(/-skill-v\d+$/u, '')),
  tools: [...role.toolIds],
  // 小弟的分类与「不常驻」一起进生成物（平台按 id 派单时不建常驻 bot）。
  ...(role.category === undefined ? {} : { category: role.category }),
  ...(role.groupKind === undefined ? {} : { groupKind: role.groupKind }),
  ...(role.builtinTools === undefined ? {} : { builtinTools: [...role.builtinTools] }),
  ...(role.seedOnStartup === undefined ? {} : { seedOnStartup: role.seedOnStartup }),
  persona: zodiacPresetPersona(role)
}))

const outDir = join(process.cwd(), 'build')
mkdirSync(outDir, { recursive: true })
const target = join(outDir, 'bypass-embed-roles.json')
writeFileSync(target, `${JSON.stringify({ roles }, null, 2)}\n`, 'utf8')
console.log(`generate-bypass-embed-roles: ${target} (${roles.length} 个角色)`)
