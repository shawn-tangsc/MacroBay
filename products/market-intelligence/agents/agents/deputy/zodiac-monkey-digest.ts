import type { AgentStoreSeed } from '@platform/ai/agent-platform/store/agentStore'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { agentRoleOf } from '../../../contracts/agentRoles'
import { buildZodiacAgentSeed } from '../zodiacAgentSeed'

/**
 * 申猴的小弟之一——只点名是哪一行；文案、工具、技能、顺序、写法句全部来自
 * `contracts/agentRoles.ts`（唯一真源）。与丑牛两只的壳同形。
 */
export function createZodiacMonkeyDigestSeed(
  providers: SafeModelProvider[] = [],
  options: Readonly<{ language?: AppLanguage }> = {}
): AgentStoreSeed {
  return buildZodiacAgentSeed(agentRoleOf('zodiac-monkey-digest'), providers, options.language)
}
