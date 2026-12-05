import type { AgentStoreSeed } from '@platform/ai/agent-platform/store/agentStore'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { BYPASS_DATA_GUARD } from '@platform/desktop/main/bypassEmbed/bypassEmbedPresets'

import { buildAnalystAgentSeed, type AnalystAgentCopy, type AnalystAgentSpec } from './analystAgentSeed'

/**
 * 观潮参谋（用户 2026-12-05 15:02「用智能体还是基础智能体的背景 prompt，你自己选」→ Chief 拍）。
 *
 * **一个智能体、四份技能**，不建三个独立智能体：三个角色共用同一套只读能力，差的只是任务与
 * 输出规范；触发方式（收盘后定时 / 盘中 / 发帖前）该在调度与入口层分，不靠「三个智能体各跑各的」
 * ——那会让同一份数据被三份口径读。仓里已有先例：`analysisAuthors` 按模块选 skill（编译期常量、零 IO）。
 *
 * `instructions` 的形状与四个分析助手同一条（三段，顺序固定）：
 * ① 平台统一护栏句（原样，别改）② 这个角色的一句话 + 指向四份 SKILL.md ③ 共用写法。
 * ③ 由 `buildAnalystAgentSeed` 用 `renderAnalystSharedWritingBlock()` 渲染——唯一来源，不手抄。
 */
export const INTELLIGENCE_CHIEF_AGENT_ID = 'intelligence-chief'

/** 四份技能：复盘 / 看行情做交易 / 审稿发帖 / 市场状态。 */
export const INTELLIGENCE_CHIEF_SKILL_IDS = Object.freeze([
  'daily-review-skill-v1',
  'market-trading-skill-v1',
  'publish-review-skill-v1',
  'market-state-skill-v1'
] as const)

/**
 * 只给四份技能里**真的用到**的那批只读工具（取并集，不顺手给写工具）。
 *
 * 一条判据：这张表里的每个 id 都必须在能力目录里 `kind: 'read'`。
 * 发布、下单、改配置一个都不在这里——这个角色只读。
 */
export const INTELLIGENCE_CHIEF_TOOL_IDS = Object.freeze([
  'get_market_analysis_context',
  'get_cross_asset_snapshot',
  'get_macro_market_snapshot',
  'get_macro_rates_snapshot',
  'get_market_divergence',
  'get_daily_pulse',
  'get_latest_conclusion',
  'get_intelligence_timeline',
  'query_impact_timeline',
  'query_related_events',
  'query_macro_calendar',
  'query_news_sentiment',
  'get_news_sentiment_item',
  'get_evidence_excerpt',
  'get_source_health'
] as const)

const agentCopy: Record<AppLanguage, AnalystAgentCopy> = {
  'zh-CN': {
    name: '观潮参谋',
    description: '按任务加载复盘／看行情／审稿发帖／市场状态四份技能，只读平台已有事实。',
    // 第 1 段是平台统一护栏句（`BYPASS_DATA_GUARD`，唯一来源，不手抄）；第 2 段一句话 + 指向四份 skill。
    instructions: [
      BYPASS_DATA_GUARD,
      '你是观潮的分析助手。按当前任务加载对应技能：复盘 → `daily-review`；看行情做交易 → `market-trading`；审稿发帖 → `publish-review`；市场状态 → `market-state`。怎么干以该技能的 SKILL.md 为准，这里不复述。'
    ].join('\n\n')
  },
  'en-US': {
    name: 'MacroBay Chief of Analysis',
    description: 'Loads one of four skills per task — daily review, trading read, publish review, market state — and reads only what the platform already holds.',
    instructions: [
      BYPASS_DATA_GUARD,
      'You are MacroBay\'s analysis assistant. Load the skill that matches the task: daily review → `daily-review`; market read for trading → `market-trading`; publish review → `publish-review`; market state → `market-state`. How to do the work lives in that skill\'s SKILL.md; it is not repeated here.'
    ].join('\n\n')
  }
}

const spec: AnalystAgentSpec = {
  id: INTELLIGENCE_CHIEF_AGENT_ID,
  copy: agentCopy,
  avatar: '🧭',
  orderKey: '0500',
  dataAccessProfileId: 'intelligence-chief-v1',
  configProfileId: 'intelligence-chief-default-v1',
  skillIds: INTELLIGENCE_CHIEF_SKILL_IDS
}

export function createProductAgentSeed(
  providers: SafeModelProvider[] = [],
  options: Readonly<{ language?: AppLanguage }> = {}
): AgentStoreSeed {
  return buildAnalystAgentSeed(spec, providers, options.language)
}
