import type { AppLanguage } from '@platform/settings/schema/appSettings'

import type { AgentRole } from '../../contracts/agentRoles'
import { renderPublicationWritingBlock } from '../../contracts/publicationWriting'
import { zodiacPersonaText } from './zodiacPersonas'

/**
 * 旁路（嵌入端）十二生肖角色的人设渲染。
 *
 * 构建期脚本 `scripts/generate-bypass-embed-roles.mts` 从 `contracts/agentRoles.ts`
 * （唯一真源）渲染出 `build/bypass-embed-roles.json`；平台只读生成物，不在平台手写第二份。
 *
 * 发帖角色在这里把同一份发帖写法整段带上；其余角色的人设只给一句话 + 指向自己那几份
 * SKILL.md，判断规矩留在 skill 里。
 */

/** 发帖这条路（挂了 publish-write）的角色：单人模式的一段顺序说明，不是「读那几本」这种泛话。 */
function isPublicationRole(role: AgentRole): boolean {
  return role.skillIds.includes('publish-write-skill-v1')
}

/** 这个角色的一句话人设（不含护栏、不含共用写法）：旁路预置的人设就是它。 */
function zodiacRolePersona(role: AgentRole, language: AppLanguage): string {
  const head = zodiacPersonaText(role.agentId, language)
    ?? (language === 'en-US' ? `You are "${role.en}" in MacroBay.` : `你是「${role.title}」。`)
  return `${head}\n\n${zodiacSkillPointer(role, language)}`
}

/**
 * 一句指向这个角色自己那几份 `SKILL.md` 的话：只报**读哪几份**，判断规矩与不能做什么都在那边。
 *
 * 人设（`zodiacPersonas.ts`）只写「怎么说」；那句结构说明留在这一支里，是因为每只挂的 skill
 * 不同、这件事只能由角色表决定。这里不写段序（先…再…最后），只给一条指向路线。
 */
function zodiacSkillPointer(role: AgentRole, language: AppLanguage): string {
  // 共用说话规则那一本（用户 2026-12-14：说人话抽成一本、所有 AI 都用），每一支都要点到它。
  if (isPublicationRole(role)) {
    return language === 'en-US'
      ? `Work through \`publish-angle\` → \`publish-write\` → \`publish-review\`, speak by \`plain-speech\`, and follow \`publish-playbook\` for the exemplars and how each emotion is written; each SKILL.md holds what that step is for and what not to do. The analyst report headings never belong in a post.`
      : `按 \`publish-angle\` → \`publish-write\` → \`publish-review\` 走这条路，说话照 \`plain-speech\`，母本照 \`publish-playbook\`（正反例、每种情绪怎么写）；每一份 SKILL.md 都写着这一步该做什么、不该做什么。分析结论那套小标题不属于帖子。`
  }
  const skillNames = role.skillIds.map((id) => id.replace(/-skill-v\d+$/u, ''))
  const list = skillNames.map((name) => `\`${name}\``).join(language === 'en-US' ? ', ' : '、')
  return language === 'en-US'
    ? `Read these SKILL.md files — ${list} — for what you may query, how you judge, and what you must not do; none of that is repeated here.`
    : `按任务读 ${list} 这几份 SKILL.md：能查什么、判断规矩与不能做什么都写在那里，这里不复述。`
}

export function zodiacPresetPersona(role: AgentRole, language: AppLanguage = 'zh-CN'): string {
  const base = zodiacRolePersona(role, language)
  const withWriting = isPublicationRole(role) ? `${base}\n\n${renderPublicationWritingBlock()}` : base
  // 专职写手的写法差异只有这一句；产品侧与旁路侧共用它，不各写一份。
  return role.personaLine === undefined ? withWriting : `${withWriting}\n\n${role.personaLine}`
}
