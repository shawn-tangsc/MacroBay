import { renderPublicationWritingBlock } from './publicationWriting'

/**
 * 旁路（DSH）角色 personae 渲染（C4-2：从产品契约搬到能力共享处，构建脚本可直接调用）。
 *
 * 输入是能力注册表里的声明投影（displayTitle/en/skills/personaLine）与 persona 正文；
 * 输出必须与旧实现逐字相等：发帖角色带整段发帖写法，其余角色只给指向自己 SKILL.md 的一句。
 */
export type DshPersonaRole = Readonly<{
  agentId: string
  displayTitle: string
  en: string
  skills: readonly string[]
  personaLine?: string
  personaText?: string
}>

function isPublicationRole(role: DshPersonaRole): boolean {
  return role.skills.includes('publish-write')
}

function zodiacRolePersona(role: DshPersonaRole): string {
  const head = role.personaText ?? `你是「${role.displayTitle}」。`
  return `${head}\n\n${zodiacSkillPointer(role)}`
}

function zodiacSkillPointer(role: DshPersonaRole): string {
  if (isPublicationRole(role)) {
    return '按 \`publish-angle\` → \`publish-write\` → \`publish-review\` 走这条路，说话照 \`plain-speech\`，母本照 \`publish-playbook\`（正反例、每种情绪怎么写）；每一份 SKILL.md 都写着这一步该做什么、不该做什么。分析结论那套小标题不属于帖子。'
  }
  const list = role.skills.map((name) => `\`${name}\``).join('、')
  return `按任务读 ${list} 这几份 SKILL.md：能查什么、判断规矩与不能做什么都写在那里，这里不复述。`
}

export function zodiacPresetPersona(role: DshPersonaRole): string {
  const base = zodiacRolePersona(role)
  const withWriting = isPublicationRole(role) ? `${base}\n\n${renderPublicationWritingBlock()}` : base
  return role.personaLine === undefined ? withWriting : `${withWriting}\n\n${role.personaLine}`
}
