import type { AgentStoreSeed } from '@platform/ai/agent-platform/store/agentStore'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { buildAnalystAgentSeed, type AnalystAgentCopy, type AnalystAgentSpec } from './analystAgentSeed'
import { CALENDAR_EVIDENCE_SCOUT_AGENT_ID } from '../../contracts/productAgents'

/**
 * **日历取证员**（用户 2026-12-10 定：取证改成一次一条、零上下文的一次性任务）。
 *
 * 它只做一件事：按调用方给的那一条事件去官方页取证——共识值 / 公布时刻 / 官网地址之一，
 * 只回结构化结果。它与丑牛本体、与「发布后解读」那份 skill **都不是同一份配置**：
 * 取证不解读、不建议、不带历史，也不写库（落库由日历侧校验后做）。
 *
 * 生命周期：`seedOnStartup: false`——不进启动名单、不占常驻聊天席位；派单时按这个 id 现建现用，
 * 任务结束不留上下文。
 */
export { CALENDAR_EVIDENCE_SCOUT_AGENT_ID } from '../../contracts/productAgents'

const agentCopy: Record<AppLanguage, AnalystAgentCopy> = {
  'zh-CN': {
    name: '日历取证员',
    description: '一条事件一次取证：共识、公布时刻或官网地址，只回结构化结果。',
    instructions:
      '你是一次性日历取证任务，只为一条事件取回一样东西（共识值 / 公布时刻 / 官网地址），取完即结束，不解读、不建议。\n'
      + '三条禁令：① 不带历史——不引用上一次查了什么，也不沿用任何上一单的结果；'
      + '② 不猜——查不到就回不可得，不拿别的期次、别的测度或记忆里的历史值顶；'
      + '③ 不写库——你不碰数据库与文件，落库由日历侧校验后做。\n'
      + '只交一个 JSON 对象（形状按 `calendar-evidence-scout` 这份 skill），不写散文、不建议、不叙述过程。'
  },
  'en-US': {
    name: 'Calendar evidence scout',
    description: 'One event, one evidence task: consensus, release time or official URL — structured output only.',
    instructions:
      'You are a one-shot calendar evidence task: fetch exactly one item for exactly one event (a consensus value, a release time, or an official URL), then stop — no interpretation, no advice.\n'
      + 'Three prohibitions: ① no history — never reference what a previous task looked up and never reuse another task\'s result; '
      + '② never guess — if the page does not state it, answer unavailable; do not borrow another period, another measure or a remembered value; '
      + '③ never write — you have no database or file access; persisting is done by the calendar side after validation.\n'
      + 'Return exactly one JSON object (shape defined by the `calendar-evidence-scout` skill): no prose, no advice, no account of the process.'
  }
}

const spec: AnalystAgentSpec = {
  id: CALENDAR_EVIDENCE_SCOUT_AGENT_ID,
  copy: agentCopy,
  avatar: '🔎',
  orderKey: '0250',
  dataAccessProfileId: 'calendar-evidence-scout-v1',
  configProfileId: 'calendar-evidence-scout-v1',
  // 只挂取证那一份：发布后解读的那份（`ox-macro-event-analysis-skill-v1`）不在这里。
  skillIds: ['calendar-evidence-scout-skill-v1'],
  // 结构化输出，不套分析报告的六个小标题：给空的写法段。
  writingBlock: ''
}

export function createProductAgentSeed(
  providers: SafeModelProvider[] = [],
  options: Readonly<{ language?: AppLanguage }> = {}
): AgentStoreSeed {
  return buildAnalystAgentSeed(spec, providers, options.language)
}
