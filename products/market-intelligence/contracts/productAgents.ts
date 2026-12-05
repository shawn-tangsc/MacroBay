import type { ProductAgentRegistration } from '../../../platform/product-manifest'

import { agentRoles } from './agentRoles'

/**
 * 本产品的内置智能体声明（清单里的 `agents`）。
 *
 * 单独成文件与 `marketIntelligenceSkills` 同一个理由：清单已到体积线，而这里是**纯数据**，
 * 不读环境、不判断。加一个助手只动这一处，清单那边只留一行引用。
 *
 * 每个助手的 `instructions` 都只有一句、指向自己的 skill——五段话术与推理顺序住
 * `agents/skills/<name>/SKILL.md`，两处各写一份就是两份规则。
 */
export const marketIntelligenceAgents: readonly ProductAgentRegistration[] = [
  {
    id: 'crypto-market-analyst',
    title: '数字货币市场解读员',
    description: '基于可追溯市场证据生成条件式分析。',
    // 频道的默认助手（用户 2026-12-04 定）：频道设置里不再可选，消息交给它作答。
    // 这里是**唯一**来源；设置页与服务端都经 `resolveDefaultAgentId` 读它，不各抄一份。
    isDefault: true,
    seedModule: './agents/agents/cryptoMarketAnalyst',
    seedOnStartup: true,
    skillIds: ['market-analysis-skill-v1', 'intelligence-ops-skill-v1'],
    toolIds: ['get_market_analysis_context', 'get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_policy_path', 'explain_figure'],
    workflowIds: ['market-analysis-auto-run-v1']
  },
  {
    id: 'macro-event-analyst',
    title: '宏观事件分析师',
    description: '按一场发布的实际值、预期与前值，给出条件式方向与参考动作。',
    seedModule: './agents/agents/macroEventAnalyst',
    seedOnStartup: true,
    skillIds: ['macro-event-analysis-skill-v1'],
    toolIds: ['get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_policy_path', 'explain_figure'],
    workflowIds: []
  },
  {
    id: 'news-sentiment-analyst',
    title: '舆情分析师',
    description: '按一条已发布情报的强度与标的，给出条件式方向与参考动作。',
    seedModule: './agents/agents/newsSentimentAnalyst',
    seedOnStartup: true,
    skillIds: ['news-sentiment-analysis-skill-v1'],
    toolIds: ['get_market_analysis_context', 'explain_figure'],
    workflowIds: []
  },
  {
    id: 'daily-brief-editor',
    title: '每日简报编辑',
    description: '以交易分析师视角决定日报候选可见性并生成编辑层。',
    seedModule: './agents/agents/dailyBriefEditor',
    seedOnStartup: true,
    skillIds: ['daily-brief-editor-skill-v1'],
    toolIds: [],
    workflowIds: []
  }
,
  /**
   * 十二生肖（用户 2026-12-05：注册 12 个，且做成通用方式）。
   *
   * 一行一枚生肖来自 `contracts/agentRoles.ts`（唯一真源）；文案、工具、技能、顺序都读那一张表，
   * 这里不手写任何一条。seed 走同一个 `buildZodiacAgentSeed`，每个生肖只有一个薄壳模块
   * （产品注册表要求每个智能体各有一个 `seedModule`）。
   *
   * 与既有四条**并存**：用户 2026-12-05 明确「宏观事件分析师、舆情分析师暂时不要删，留着就好」，
   * 所以申猴（重点舆情）、辰龙（宏观发布）是**新增**入口，旧的两个不动——同一个能力因此有两个入口，
   * 这是用户拍板的现实，不是重复实现，别当 bug 删。
   */
  ...agentRoles.map((role): ProductAgentRegistration => ({
    id: role.agentId,
    title: role.title,
    description: role.description,
    seedModule: `./agents/agents/zodiac/${role.agentId.replace(/^zodiac-/u, '')}`,
    seedOnStartup: true,
    skillIds: [role.skillId],
    toolIds: [...role.toolIds],
    workflowIds: []
  }))
]
