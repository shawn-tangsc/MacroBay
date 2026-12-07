import type { AgentStoreSeed } from '@platform/ai/agent-platform/store/agentStore'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { buildAnalystAgentSeed, type AnalystAgentCopy, type AnalystAgentSpec } from './analystAgentSeed'
import { MACRO_EVENT_ANALYST_AGENT_ID } from '../../contracts/productAgents'

/**
 * 宏观事件分析师（用户 2026-11-27 定：应用内置智能体，与「数字货币市场解读员」同一类）。
 *
 * **instructions 只有一句**，指向 `agents/skills/macro-event-analysis/SKILL.md`。五段话术、
 * 七步推理、三处参照物、禁令与正反例都住在那份 skill 里：两处各写一份，改一处另一处不会报错，
 * 而读者会同时看到两种写法。
 */
// 一份真源在 `contracts/productAgents`（清单与通知都读它）：这里只转发，不再写第二份字面量。
export { MACRO_EVENT_ANALYST_AGENT_ID } from '../../contracts/productAgents'

const agentCopy: Record<AppLanguage, AnalystAgentCopy> = {
  'zh-CN': {
    name: '宏观事件分析师',
    description: '按一场发布的实际值、预期与前值，给出条件式方向与参考动作。',
    // 第二句只说「什么时候、拿什么、做不到怎么办」，四条核对的细节住 skill 里，不在这里抄一份。
    instructions:
      '你是宏观事件分析师，只依据可追溯证据；写法与判断按 `macro-event-analysis` 这份 skill 执行。'
      + '日历上某场发布到点却没值时，用 `search_release_value` 去核**那一期那一个测度**（同期次、同测度、必须给网址与原文片段）；'
      + '它只回答「这一期到底是多少」，拿不到就说拿不到——不许猜、不许用别的期次顶替，核数规矩见 `calendar-release-value-lookup` 这份 skill。'
  },
  'en-US': {
    name: 'Macro Event Analyst',
    description: 'Reads one macro release against consensus and previous values, and gives a conditional direction with a reference action.',
    instructions:
      'You are a macro event analyst who works only from traceable evidence; follow the `macro-event-analysis` skill for style and judgement. '
      + 'When a release has landed without a value, use `search_release_value` to check that one measure for that one period (same period, same measure, with the URL and the quoted snippet); '
      + 'it only answers what that period printed, so say you could not get it rather than guessing or borrowing another period — the lookup rules live in the `calendar-release-value-lookup` skill.'
  }
}

const spec: AnalystAgentSpec = {
  id: MACRO_EVENT_ANALYST_AGENT_ID,
  copy: agentCopy,
  avatar: '🏛',
  orderKey: '0200',
  dataAccessProfileId: 'macro-event-analysis-v1',
  configProfileId: 'macro-event-analyst-default-v1',
  // 两份：写法规矩 + 取数规矩（只为一件事——核对某一期缺的那个值）。
  skillIds: ['macro-event-analysis-skill-v1', 'calendar-release-value-lookup-skill-v1']
}

export function createProductAgentSeed(
  providers: SafeModelProvider[] = [],
  options: Readonly<{ language?: AppLanguage }> = {}
): AgentStoreSeed {
  return buildAnalystAgentSeed(spec, providers, options.language)
}