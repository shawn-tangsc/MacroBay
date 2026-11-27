import type { AgentStoreSeed } from '@platform/ai/agent-platform/store/agentStore'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { buildAnalystAgentSeed, type AnalystAgentCopy, type AnalystAgentSpec } from './analystAgentSeed'

/**
 * 舆情分析师（用户 2026-11-27 定：应用内置智能体，与宏观事件分析师同一套做法）。
 *
 * **instructions 只有一句**，指向 `agents/skills/news-sentiment-analysis/SKILL.md`。五段话术、
 * 七步推理、三处参照物、禁令与正反例都住在那份 skill 里——两处各写一份，改一处另一处不会报错。
 */
export const NEWS_SENTIMENT_ANALYST_AGENT_ID = 'news-sentiment-analyst'

const agentCopy: Record<AppLanguage, AnalystAgentCopy> = {
  'zh-CN': {
    name: '舆情分析师',
    description: '按一条已发布情报的强度与标的，给出条件式方向与参考动作。',
    instructions: '你是舆情分析师，只依据可追溯证据；写法与判断按 `news-sentiment-analysis` 这份 skill 执行。'
  },
  'en-US': {
    name: 'News Sentiment Analyst',
    description: 'Reads one published news item against market variables, and gives a conditional direction with a reference action.',
    instructions: 'You are a news sentiment analyst who works only from traceable evidence; follow the `news-sentiment-analysis` skill for style and judgement.'
  }
}

const spec: AnalystAgentSpec = {
  id: NEWS_SENTIMENT_ANALYST_AGENT_ID,
  copy: agentCopy,
  avatar: '📰',
  orderKey: '0300',
  dataAccessProfileId: 'news-sentiment-analysis-v1',
  configProfileId: 'news-sentiment-analyst-default-v1',
  skillIds: ['news-sentiment-analysis-skill-v1']
}

export function createProductAgentSeed(
  providers: SafeModelProvider[] = [],
  options: Readonly<{ language?: AppLanguage }> = {}
): AgentStoreSeed {
  return buildAnalystAgentSeed(spec, providers, options.language)
}