/**
 * 能力包角色行 → 平台能力注册表 `CapabilityAgentDeclaration` 的唯一投影（C4-1）。
 *
 * 角色行是包内完整元数据（`agents/roles.ts`）；manifest 的 `agents[]` 是给平台注册表/壳/DSH
 * 生成读的声明投影：同一份数据，不手抄第二份。`tools` 显式来自行的 `toolIds`，不从 entrypoints 派生。
 */
import type { CapabilityAgentDeclaration } from '@platform/capability-registry/types'
import type { CapabilityAgentRoleRow } from './agentRoleRow'

const skillDirOf = (skillId: string): string => skillId.replace(/-skill-v\d+$/u, '')

export function agentDeclarationFromRole(
  row: CapabilityAgentRoleRow,
  options: Readonly<{ persona?: string }> = {}
): CapabilityAgentDeclaration {
  const lead = row.ownerAgentId === undefined
  return Object.freeze({
    id: row.agentId,
    role: lead ? 'lead' as const : 'deputy' as const,
    ...(row.ownerAgentId === undefined ? {} : { owner: row.ownerAgentId }),
    title: Object.freeze({ 'zh-CN': row.zh, 'en-US': row.en }),
    ...(row.moduleName === undefined ? {} : {
      roleTitle: Object.freeze({ 'zh-CN': row.moduleName, 'en-US': row.moduleNameEn ?? row.moduleName })
    }),
    displayTitle: row.title,
    ...(row.color === undefined ? {} : { color: row.color }),
    order: Number(row.order),
    ...(options.persona === undefined ? {} : { persona: options.persona }),
    ...(row.avatar === undefined ? {} : { avatar: row.avatar }),
    skills: Object.freeze(row.skillIds.map(skillDirOf)),
    tools: Object.freeze([...row.toolIds]),
    description: row.description,
    ...(row.personaLine === undefined ? {} : { personaLine: row.personaLine }),
    ...(row.category === undefined ? {} : { category: row.category }),
    ...(row.builtinTools === undefined ? {} : { builtinTools: Object.freeze([...row.builtinTools]) }),
    ...(row.previousNames === undefined ? {} : { previousNames: Object.freeze([...row.previousNames]) }),
    ...(row.seedOnStartup === undefined ? {} : { seedOnStartup: row.seedOnStartup }),
    ...(row.groupKind === undefined ? {} : { groupKind: row.groupKind })
  })
}
