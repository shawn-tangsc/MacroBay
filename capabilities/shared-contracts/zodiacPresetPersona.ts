/**
 * 旁路（DSH）角色 personae 渲染（C4-2：从产品契约搬到能力共享处，构建脚本可直接调用）。
 *
 * 输入是能力注册表里的声明投影（displayTitle/en/skills/personaLine）与 persona 正文；
 * 所有角色只给指向自己 SKILL.md 的一句（旧发帖路径随三棒切换退役，规则由本单交接全文给出）。
 */
export type DshPersonaRole = Readonly<{
  agentId: string
  displayTitle: string
  en: string
  skills: readonly string[]
  personaLine?: string
  personaText?: string
}>

function zodiacRolePersona(role: DshPersonaRole): string {
  const head = role.personaText ?? `你是「${role.displayTitle}」。`
  return `${head}\n\n${zodiacSkillPointer(role)}`
}

function zodiacSkillPointer(role: DshPersonaRole): string {
  const list = role.skills.map((name) => `\`${name}\``).join('、')
  return `按任务读 ${list} 这几份 SKILL.md：能查什么、判断规矩与不能做什么都写在那里，这里不复述。`
}

export function zodiacPresetPersona(role: DshPersonaRole): string {
  const base = zodiacRolePersona(role)
  return role.personaLine === undefined ? base : `${base}\n\n${role.personaLine}`
}
