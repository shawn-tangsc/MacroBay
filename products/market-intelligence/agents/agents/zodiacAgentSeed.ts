import type { AgentStoreSeed } from '@platform/ai/agent-platform/store/agentStore'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { BYPASS_DATA_GUARD } from '@platform/desktop/main/bypassEmbed/bypassEmbedPresets'

import { seededInstructionsHash } from '@platform/ai/agent-platform/store/agentSeedInstructions'

import { AGENT_ROLE_SEED_VERSION, agentRoleTableDigest, type AgentRole } from '../../contracts/agentRoles'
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
export function zodiacRolePersona(role: AgentRole, language: AppLanguage = 'zh-CN'): string {
  const skillNames = role.skillIds.map((id) => id.replace(/-skill-v\d+$/u, ''))
  const list = skillNames.map((name) => `\`${name}\``).join(language === 'en-US' ? ', ' : '、')
  return language === 'en-US'
    ? `You are "${role.en}" in MacroBay. Read these SKILL.md files — ${list} — for what you may query, how you judge, and what you must not do; none of that is repeated here.`
    : `你是「${role.title}」。按任务读 ${list} 这几份 SKILL.md：能查什么、口径与不能做什么都写在那里，这里不复述。`
}

function copyOf(role: AgentRole): Record<AppLanguage, AnalystAgentCopy> {
  return {
    'zh-CN': {
      name: role.title,
      description: role.description,
      instructions: [
        BYPASS_DATA_GUARD,
        zodiacRolePersona(role, 'zh-CN')
      ].join('\n\n')
    },
    'en-US': {
      name: `MacroBay · ${role.en}`,
      description: role.description,
      instructions: [
        BYPASS_DATA_GUARD,
        zodiacRolePersona(role, 'en-US')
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
    skillIds: [...role.skillIds]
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
    agents: (seed.agents ?? []).map((agent) => ({
      ...agent,
      configuration: {
        ...agent.configuration,
        seededVersion: AGENT_ROLE_SEED_VERSION,
        seededSignature: agentRoleTableDigest(),
        // 我们这次写进去的 instructions 指纹：合并时靠它判断「读者有没有手改过」。
        seededInstructionsHash: seededInstructionsHash(agent.instructions ?? '')
      }
    }))
  }
}
