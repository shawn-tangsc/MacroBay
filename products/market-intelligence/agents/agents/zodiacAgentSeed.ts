import type { AgentStoreSeed } from '@platform/ai/agent-platform/store/agentStore'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { BYPASS_DATA_GUARD } from '@platform/desktop/main/bypassEmbed/bypassEmbedPresets'

import { seededInstructionsHash } from '@platform/ai/agent-platform/store/agentSeedInstructions'

import { AGENT_ROLE_SEED_VERSION, agentRoleTableDigest, type AgentRole } from '../../contracts/agentRoles'
import { TONE_SCOPE_RULE, zodiacPersonaText } from './zodiacPersonas'
import { renderAnalystSharedWritingBlock } from '../../contracts/analystSharedWriting'
import { renderPublicationWritingBlock } from '../../contracts/publicationWriting'
import { buildAnalystAgentSeed, type AnalystAgentCopy, type AnalystAgentSpec } from './analystAgentSeed'

/**
 * 十二生肖智能体的种子生成器（**一个生成器，12 行照抄**，用户 2026-12-05）。
 *
 * 形状与四个分析助手同一条，`instructions` 三段、顺序固定：
 * ① 平台统一护栏句（`BYPASS_DATA_GUARD`，唯一来源，不手抄）；
 * ② 这个角色的一句话 + 指向它自己那份 `SKILL.md`（细节在 skill 里，这里不复述）；
 * ③ 共用写法（三档方向 / 动作三件套 / 缺口三态 / 不写内部话 / 六个小标题与顺序）
 *    —— 由 `buildAnalystAgentSeed` 用 `renderAnalystSharedWritingBlock()` 渲染，唯一来源。
 *
 * 这个文件不认识任何具体生肖：每个角色的差异只有 `contracts/agentRoles.ts` 那一行。
 */
/**
 * 这个角色的一句话人设（不含护栏、不含共用写法）：旁路预置的人设就是它。
 *
 * 导出是为了让**构建期脚本**渲染成文件给主进程读——平台不许 import 产品代码，但脚本可以。
 */
/** 是否挂了共用说话规则（用户 2026-12-14：说人话抽成一本，所有 AI 都读）。 */
function isSpeechSkillOn(role: AgentRole): boolean {
  return role.skillIds.includes('plain-speech-skill-v1')
}

/** 发帖这条路（挂了 publish-write）的角色：单人模式的一段顺序说明，不是「读那几本」这种泛话。 */
function isPublicationRole(role: AgentRole): boolean {
  return role.skillIds.includes('publish-write-skill-v1')
}

export function zodiacRolePersona(role: AgentRole, language: AppLanguage = 'zh-CN'): string {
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

function copyOf(role: AgentRole): Record<AppLanguage, AnalystAgentCopy> {
  return {
    'zh-CN': {
      name: role.title,
      description: role.description,
      instructions: [
        BYPASS_DATA_GUARD,
        zodiacRolePersona(role, 'zh-CN'),
        TONE_SCOPE_RULE
      ].join('\n\n')
    },
    'en-US': {
      name: `MacroBay · ${role.en}`,
      description: role.description,
      instructions: [
        BYPASS_DATA_GUARD,
        zodiacRolePersona(role, 'en-US'),
        TONE_SCOPE_RULE
      ].join('\n\n')
    }
  }
}

/**
 * 上一版（v3）写进 instructions 的**开头**：护栏 + 人设句 + 空行。
 *
 * 为什么只比开头：老记录没有指令指纹，整段逐字比会失败——库里那条是更早一版的写法段
 * （少了一句「不写对提问与流程的自指」），历史版本没法全部重算。所以只认**我们独有的开头**：
 * 与 v3 逐字相同 → 人设没被改过，认领升级；不同（读者改过开头）→ 不动。
 * 残留风险说清：读者只改后半段写法时仍会被覆盖——这几只角色是产品 seed 的，写法归我们，
 * 这里按「人设未被改」为判据。
 */
const LEGACY_V3_SKILL_IDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'zodiac-snake': ['publish-review-skill-v1']
})

function legacyPersona(role: AgentRole, language: AppLanguage): string {
  const skillIds = LEGACY_V3_SKILL_IDS[role.agentId] ?? role.skillIds
  const skillName = skillIds[0]!.replace(/-skill-v\d+$/u, '')
  return language === 'en-US'
    ? `You are "${role.en}" in MacroBay. Read the \`${skillName}\` SKILL.md for what you may query, how you judge, and what you must not do; it is not repeated here.`
    : `你是「${role.title}」。按任务读 \`${skillName}\` 那份 SKILL.md：能查什么、口径与不能做什么都写在那里，这里不复述。`
}

/** 老记录认领用的开头（zh / en 各一份）。 */
export function legacyZodiacPersonaPrefixes(role: AgentRole): readonly string[] {
  return (['zh-CN', 'en-US'] as const).map((language) => `${BYPASS_DATA_GUARD}\n\n${legacyPersona(role, language)}\n\n`)
}

/**
 * 旁路（嵌入端）那份预设的 persona：**与产品库同一份来源**，不许手写第二份。
 *
 * 2026-12-09 的坑：生成脚本只取了一句「按顺序读三本技能」，没拼 writingBlock，
 * 于是产品库有六条规则、嵌入端只有一句话——它当然照旧写分析报告。
 * 发帖角色在这里把同一份发帖写法整段带上；其余角色保持原样（它们用分析写法，由产品库的 instructions 带）。
 */
export function zodiacPresetPersona(role: AgentRole, language: AppLanguage = 'zh-CN'): string {
  const base = zodiacRolePersona(role, language)
  const withWriting = isPublicationRole(role) ? `${base}\n\n${renderPublicationWritingBlock()}` : base
  // 专职写手的写法差异只有这一句；产品侧与旁路侧共用它，不各写一份。
  return role.personaLine === undefined ? withWriting : `${withWriting}\n\n${role.personaLine}`
}

export function buildZodiacAgentSeed(
  role: AgentRole,
  providers: SafeModelProvider[] = [],
  language: AppLanguage | undefined = undefined
): AgentStoreSeed {
  const spec: AnalystAgentSpec = {
    id: role.agentId,
    copy: copyOf(role),
    avatar: role.emoji,
    orderKey: role.order,
    dataAccessProfileId: `${role.agentId}-v1`,
    configProfileId: `${role.agentId}-default-v1`,
    skillIds: [...role.skillIds],
    ...(isPublicationRole(role) ? { writingBlock: renderPublicationWritingBlock() } : {})
  }
  const seed = buildAnalystAgentSeed(spec, providers, language)
  /**
   * 把「这张表的版本 + 摘要」冻在记录里（用户 2026-12-05：能力随版本升级，老安装要对齐）。
   *
   * 启动时的对齐判据就看这两个字段：表版本更大 → 按新表对齐 instructions 与技能绑定；
   * 版本相同就一个字段都不动。摘要用于诊断「版本没变但表变了」这种漏 bump。
   * 它们住在 `configuration`（该字段允许扩展键），不新增 schema、不写迁移。
   */
  return {
    ...seed,
    agents: (seed.agents ?? []).map((agent) => {
      // 专职写手的写法差异只加一句人设（不另开技能）；指纹按**最终文本**算，否则升级时会认不出来。
      const instructions = role.personaLine === undefined
        ? agent.instructions
        : `${agent.instructions ?? ''}\n\n${role.personaLine}`
      return {
      ...agent,
      instructions,
      configuration: {
        ...agent.configuration,
        seededVersion: AGENT_ROLE_SEED_VERSION,
        seededSignature: agentRoleTableDigest(),
        // 我们这次写进去的 instructions 指纹：合并时靠它判断「读者有没有手改过」。
        seededInstructionsHash: seededInstructionsHash(instructions ?? ''),
        // 老记录（v3 及以前）没有指纹：给出上一版人设的开头，逐字对上才认领升级。
        seededLegacyPersonaPrefixes: [...legacyZodiacPersonaPrefixes(role)]
      }
      }
    })
  }
}
