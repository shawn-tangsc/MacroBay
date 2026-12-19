import { analysisNumberFormatRule, analysisProseDirective } from '@capabilities/intelligence'

import { marketAnalysisValidationPolicy } from './analysisConstants'

export { analysisNumberFormatRule, analysisProseDirective }

/**
 * 提示词里的字段结构示例。
 *
 * 方向是 key 而不是词，所以这份示例对所有语言都是同一份：模型不需要挑选「中文版还是英文版
 * 的标记」，只需要按 `analysisProseDirective` 写正文。
 */
export function analysisPromptSchemaExample(): Record<string, unknown> {
  const policy = marketAnalysisValidationPolicy
  return {
    conclusion: {
      direction: policy.analysisDirectionKeys.join(' 或 '),
      summary: '<一句结论：当前机制与它对资产的作用方向>',
      change: '<本次数据变化：引用具体字段与数值；没有变化就写没有新变化>',
      causalChain: '<起因事件 → 中间变量 → 对该资产的作用方向 → 因此本判断成立的条件>',
      conditions: ['<一个成立条件>'],
      macro: '<宏观侧的一句话；没有就写 null>',
      evidenceStrength: '<哪一侧证据更强、为什么；没有就写 null>',
      dataGaps: ['<一个数据缺口，以及它如何影响置信度>'],
      // R39 C：`newsImpact` 从新市场输出契约里移除；新闻线用自己的契约与提示词。
    },
    // 定时盘口必填、其余档可省：两段动作是结构化字段，不靠句子猜（用户 2026-12-06）。
    sessionPlan: {
      avoid: '<尽量避免做什么：这一盘最容易犯的错，写具体动作>',
      suggested: '<建议做什么：动作＋触发条件＋失效条件，不写目标价、不写仓位百分比>'
    },
    knownFacts: [{ factId: '输入事实的 factRef 原文', statement: '<该事实描述>', evidenceRefIds: ['该事实的 evidenceRef 原文'] }],
    transmissionHypotheses: [{ statement: '<条件式传导假设，不能声称因果已确认>', evidenceRefIds: ['输入中的 evidenceRef 原文'] }],
    marketReaction: [{ statement: '<可比行情支持的市场反应>', factIds: ['输入中支持该反应的 factRef 原文'], evidenceRefIds: ['对应证据的 evidenceRef 原文'] }],
    supportingEvidence: [{ statement: '<支持证据描述>', evidenceRefId: '输入中的 evidenceRef 原文' }],
    counterEvidence: [{ statement: '<反向证据描述>', evidenceRefId: '输入中的 evidenceRef 原文' }],
    scenarios: [{
      asset: 'BTC 或 ETH',
      horizon: policy.scenarioHorizons.join(' 或 '),
      baseCase: '<条件式情景>',
      conditions: ['<非空成立条件>'],
      // 失效条件引用**快照里已有**的东西：一条事实的 factRef（与上面 factId 同一套句柄），或
      // 快照里的一个时刻；`statement` 是给读者看的那句话，不参与校验。
      invalidation: {
        kind: 'fact 或 instant',
        factId: '<输入事实的 factRef，kind=fact 时必填>',
        relation: 'below 或 above（kind=fact 时必填）',
        at: '<快照里的 ISO 时刻，kind=instant 时必填>',
        statement: '<读者能读到的一句失效条件>'
      },
      status: 'pending'
    }],
    directions: [{
      horizon: policy.directionHorizons.join(' 或 '),
      direction: policy.analysisDirectionKeys.join(' 或 '),
      rationale: '<一句理由，基于本次证据>',
      confidence: policy.directionConfidences.join(' 或 '),
      evidenceRefIds: ['支撑该理由的 evidenceRef 原文']
    }],
    nextCatalysts: [{
      statement: '<有证据的后续催化剂>',
      evidenceRefIds: ['输入中的 evidenceRef 原文'],
      // 可选：指向日历上某一场时才写，值必须与输入 facts 里那条日历事实的 calendarEventKey 逐字相等。
      calendarEventKey: '<可选：输入里那条日历事实的 calendarEventKey 原文；不指向具体某一场就删掉这个键>'
    }],
    dataCaveats: ['<输入标注的数据限制>'],
    evidenceRefs: ['本次实际引用的 evidenceRef 原文，至少一个'],
    // 可选块：只有"不同意卡片"的那几对才写；整块可以不要。
    divergences: [{ pairId: '<输入里 divergence-<pairId> 事实的 pairId 原文；整块可省略>', stance: 'diverging 或 not-diverging' }]
  }
}
