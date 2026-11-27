import type { AgentStoreSeed } from '@platform/ai/agent-platform/store/agentStore'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { buildAnalystAgentSeed, type AnalystAgentCopy, type AnalystAgentSpec } from './analystAgentSeed'

/**
 * 宏观事件分析师（用户 2026-11-27 定：应用内置智能体，与「数字货币市场解读员」同一类）。
 *
 * **instructions 只有一句**，指向 `agents/skills/macro-event-analysis/SKILL.md`。五段话术、
 * 七步推理、三处参照物、禁令与正反例都住在那份 skill 里：两处各写一份，改一处另一处不会报错，
 * 而读者会同时看到两种写法。
 */
export const MACRO_EVENT_ANALYST_AGENT_ID = 'macro-event-analyst'

const agentCopy: Record<AppLanguage, AnalystAgentCopy> = {
  'zh-CN': {
    name: '宏观事件分析师',
    description: '按一场发布的实际值、预期与前值，给出条件式方向与参考动作。',
    instructions: '你是宏观事件分析师，只依据可追溯证据；写法与判断按 `macro-event-analysis` 这份 skill 执行。'
  },
  'en-US': {
    name: 'Macro Event Analyst',
    description: 'Reads one macro release against consensus and previous values, and gives a conditional direction with a reference action.',
    instructions: 'You are a macro event analyst who works only from traceable evidence; follow the `macro-event-analysis` skill for style and judgement.'
  }
}

const spec: AnalystAgentSpec = {
  id: MACRO_EVENT_ANALYST_AGENT_ID,
  copy: agentCopy,
  avatar: '🏛',
  orderKey: '0200',
  dataAccessProfileId: 'macro-event-analysis-v1',
  configProfileId: 'macro-event-analyst-default-v1',
  skillIds: ['macro-event-analysis-skill-v1']
}

export function createProductAgentSeed(
  providers: SafeModelProvider[] = [],
  options: Readonly<{ language?: AppLanguage }> = {}
): AgentStoreSeed {
  return buildAnalystAgentSeed(spec, providers, options.language)
}