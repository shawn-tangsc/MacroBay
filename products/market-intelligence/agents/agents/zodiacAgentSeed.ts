import type { AgentStoreSeed } from '@platform/ai/agent-platform/store/agentStore'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { BYPASS_DATA_GUARD } from '@platform/desktop/main/bypassEmbed/bypassEmbedPresets'

import type { AgentRole } from '../../contracts/agentRoles'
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
function copyOf(role: AgentRole): Record<AppLanguage, AnalystAgentCopy> {
  const skillName = role.skillId.replace(/-skill-v\d+$/u, '')
  return {
    'zh-CN': {
      name: role.title,
      description: role.description,
      instructions: [
        BYPASS_DATA_GUARD,
        `你是「${role.title}」。按任务读 \`${skillName}\` 那份 SKILL.md：能查什么、口径与不能做什么都写在那里，这里不复述。`
      ].join('\n\n')
    },
    'en-US': {
      name: `MacroBay · ${role.en}`,
      description: role.description,
      instructions: [
        BYPASS_DATA_GUARD,
        `You are "${role.en}" in MacroBay. Read the \`${skillName}\` SKILL.md for what you may query, how you judge, and what you must not do; it is not repeated here.`
      ].join('\n\n')
    }
  }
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
    skillIds: [role.skillId]
  }
  return buildAnalystAgentSeed(spec, providers, language)
}
