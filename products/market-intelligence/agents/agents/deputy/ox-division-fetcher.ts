import type { AgentStoreSeed } from '@platform/ai/agent-platform/store/agentStore'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { agentRoleOf } from '../../../contracts/agentRoles'
import { buildZodiacAgentSeed } from '../zodiacAgentSeed'

/**
 * 丑牛的小弟之一——这里只点名是哪一行；文案、工具、技能、顺序、写法句全部来自
 * `contracts/agentRoles.ts`（唯一真源）。与写手的壳同形，不另造一套。
 */
export function createOxDivisionFetcherSeed(
  providers: SafeModelProvider[] = [],
  options: Readonly<{ language?: AppLanguage }> = {}
): AgentStoreSeed {
  return buildZodiacAgentSeed(agentRoleOf('ox-division-fetcher'), providers, options.language)
}
