import type { AgentStoreSeed } from '@platform/ai/agent-platform/store/agentStore'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { agentRoleOf } from '../../../contracts/agentRoles'
import { buildZodiacAgentSeed } from '../zodiacAgentSeed'

/**
 * 专职写手之一——这里只点名是哪一行；文案、工具、技能、顺序、写法句全部来自
 * `contracts/agentRoles.ts`（唯一真源）。注册表要求每个智能体各有一个 seedModule，
 * 所以每个写手一个这么薄的壳（与十二生肖的壳同形，不另造一套）。
 */
export function createProductAgentSeed(
  providers: SafeModelProvider[] = [],
  options: Readonly<{ language?: AppLanguage }> = {}
): AgentStoreSeed {
  return buildZodiacAgentSeed(agentRoleOf('publish-writer-qinglin'), providers, options.language)
}
