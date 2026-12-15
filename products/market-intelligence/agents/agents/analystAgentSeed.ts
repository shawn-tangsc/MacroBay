import type { AgentEntity } from '@platform/ai/agent-platform/schemas/agentSchemas'
import { isAgentCompatibleModel } from '@platform/ai/agent-platform/agents/agentModelCompatibility'
import type { AgentStoreSeed } from '@platform/ai/agent-platform/store/agentStore'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { renderAnalystSharedWritingBlock } from '../../contracts/analystSharedWriting'

/**
 * 内置分析助手的种子构造器（唯一一份）。
 *
 * 三个分析助手（市场解读、宏观事件、重点舆情）**形状完全相同**：一个 id、一段双语文案、
 * 一套默认模型解析、一份技能清单。把它们各写一遍的代价不是重复几行，而是「默认模型怎么挑」
 * 会长出三份——某天加一个 provider 兼容规则，只有一份被改，另外两个助手静默地挑到不可用的模型，
 * 而没有任何用例会红。
 *
 * 差异全部收进参数：文案、头像、配置档、技能清单。**instructions 只放一句指向 skill 的话**，
 * 长文本住在 `agents/skills/<name>/SKILL.md` 里——两处都写就是两份规则，改一处另一处不会报错。
 */
export const ANALYST_AGENT_CREATED_AT = '2026-01-01T00:00:00.000Z'

export type AnalystAgentCopy = Readonly<{
  name: string
  description: string
  instructions: string
}>

export type AnalystAgentSpec = Readonly<{
  id: string
  copy: Readonly<Record<AppLanguage, AnalystAgentCopy>>
  avatar: string
  /** 助手在侧栏里的排序键；同一个产品里不重号。 */
  orderKey: string
  dataAccessProfileId: string
  configProfileId: string
  /** 挂在这个助手名下的技能 id（与 `contracts/agentSkills.ts` 的声明一一对应）。 */
  skillIds: readonly string[]
  /**
   * 追加到 instructions 末尾的写法段。缺省是分析写法（六块标题那一套）；
   * 发帖角色传 `renderPublicationWritingBlock()`——它们**不许**套分析报告的骨架。
   */
  writingBlock?: string
}>

const unconfiguredModelName: Record<AppLanguage, string> = {
  'zh-CN': '未选择模型',
  'en-US': 'No model selected'
}

export function resolveAnalystLanguage(language: AppLanguage | undefined): AppLanguage {
  return language === 'en-US' ? 'en-US' : 'zh-CN'
}

export function resolveAnalystDefaultModel(
  providers: SafeModelProvider[],
  language: AppLanguage
): { id: string; name: string } {
  const unconfigured = { id: 'unconfigured:default-chat-model', name: unconfiguredModelName[language] }
  const provider = providers.find((candidate) => candidate.enabled && candidate.models.some((model) => isAgentCompatibleModel(candidate, model, 'claude-code', { requireReadyProvider: true })))
  if (!provider) return unconfigured
  const compatible = (candidate: SafeModelProvider['models'][number]) => isAgentCompatibleModel(provider, candidate, 'claude-code', { requireReadyProvider: true })
  const model = provider.models.find((candidate) => candidate.id === provider.defaultChatModelId && compatible(candidate))
    ?? provider.models.find(compatible)
  return model ? { id: `${provider.id}:${model.id}`, name: `${provider.name} / ${model.name}` } : unconfigured
}

export function buildAnalystAgentSeed(
  spec: AnalystAgentSpec,
  providers: SafeModelProvider[] = [],
  language: AppLanguage | undefined = undefined
): AgentStoreSeed {
  const resolvedLanguage = resolveAnalystLanguage(language)
  const copy = spec.copy[resolvedLanguage]
  const model = resolveAnalystDefaultModel(providers, resolvedLanguage)
  const agent: AgentEntity = {
    id: spec.id,
    type: 'claude-code',
    name: copy.name,
    description: copy.description,
    // 一句指向 skill + 一段共用写规则（唯一一份，来自 `contracts/analystSharedWriting`）。
    // 长文本住 skill 里；共用写法住代码里——两处都不复制。
    instructions: `${copy.instructions}\n\n${spec.writingBlock ?? renderAnalystSharedWritingBlock()}`,
    model: model.id,
    modelName: model.name,
    mcps: [],
    disabledTools: [],
    configuration: {
      avatar: spec.avatar,
      permission_mode: 'plan',
      max_turns: 80,
      heartbeat_enabled: false,
      productId: 'market-intelligence',
      dataAccessProfileId: spec.dataAccessProfileId,
      configProfileId: spec.configProfileId
    },
    createdAt: ANALYST_AGENT_CREATED_AT,
    updatedAt: ANALYST_AGENT_CREATED_AT,
    orderKey: spec.orderKey
  }
  return {
    agents: [agent],
    sessions: [],
    messagesBySessionId: {},
    workspaces: [],
    agentSkills: spec.skillIds.map((skillId) => ({ agentId: spec.id, skillId, isEnabled: true })),
    agentProductToolPackages: [
      {
        agentId: spec.id,
        productId: 'market-intelligence',
        permissionMode: 'allow-read-only',
        updatedAt: ANALYST_AGENT_CREATED_AT
      }
    ]
  }
}