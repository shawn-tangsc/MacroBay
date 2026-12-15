import type { AgentStoreSeed } from '@platform/ai/agent-platform/store/agentStore'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { agentRoleOf } from '../../../contracts/agentRoles'
import { buildZodiacAgentSeed } from '../zodiacAgentSeed'

/**
 * 十二生肖之一——这里只点名是哪一行；文案、工具、技能、顺序全部来自
 * `contracts/agentRoles.ts`（唯一真源）。产品注册表要求每个智能体各有一个 seedModule，
 * 所以每个生肖一个这么薄的壳。
 */
export function createProductAgentSeed(
  providers: SafeModelProvider[] = [],
  options: Readonly<{ language?: AppLanguage }> = {}
): AgentStoreSeed {
  return buildZodiacAgentSeed(agentRoleOf('zodiac-rooster'), providers, options.language)
}
