import { capitalQuietQuestions } from './analysisSessionDialoguePrototype'
import type { SessionProfile, SessionQuestionFamily } from './analysisSessionProfiles'
import { specsOf } from '@capabilities/shared-contracts'

/**
 * 资金面的**平静日短版**（用户 2026-12-08 定：每天一次分析雷打不动，平静日只写短）。
 *
 * 为什么单独成文件：`analysisSessionProfiles` 已到 500 行体积门禁，而这一档是「另一套题面
 * + 另一套读数白名单」，与完整版没有共用数字——搬出来比塞进去更好读，也让门禁继续只减不增。
 *
 * 什么时候用这一档由**路由**判（`decideCapitalQuietDay`，只读本次快照的三个事实）；
 * 缺任一窗口就落回完整版——「读不到」不等于「没变化」。
 */
const CAPITAL_QUIET_QUESTION_FAMILIES: Readonly<Record<string, SessionQuestionFamily>> = Object.freeze({
  conclusion: { zh: '稳定币总供给与 1 日变化的读数', en: 'the stablecoin supply and one-day change readings' },
  reasoning: { zh: '1 日 / 7 日 / 30 日、ETF 3 日 / 5 日 / 20 日与价格的读数', en: 'the one-, seven- and thirty-day, ETF 3/5/20-day and price readings' }
  // judgement / watch / chip 不带读数：**故意不给族名**，否则会被判成「一条都没读到」而每轮写缺口。
})

const CAPITAL_QUIET_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // 结论句先给主语与「今天动没动」：1 日与总供给。
  conclusion: ['current-usd', 'change-1d-usd'],
  // 论证要回答「凭什么」：更长的窗口、ETF 那条腿、以及价格（有才给，读不到就是缺口）。
  reasoning: ['change-7d-usd', 'change-30d-usd', 'etf-net-flow-usd', 'etf-net-flow-3d-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd', 'price-return-24h'],
  // 判断、观察点与操作建议都基于前文，不新取数。
  judgement: [],
  watch: [],
  action: [],
  // 「一句话故事」只用前文已有的读数，不新取；缺了不影响短版发布。
  story: [],
  chip: []
})

export const capitalQuietProfile: SessionProfile = Object.freeze({
  id: 'capital-quiet',
  // 只有「一句结论」是骨架：短版就这一句正文，拿不到就没有可发布的内容。
  // 只有结论是骨架：短版就靠它点名「谁的什么没动」，拿不到就没有可发布的内容。
  questions: specsOf(capitalQuietQuestions, CAPITAL_QUIET_METRICS, ['conclusion'], [], CAPITAL_QUIET_QUESTION_FAMILIES),
  narrative: {
    labels: 'capital' as const,
    sections: [
      { key: 'previous' as const, from: ['conclusion'] as const },
      { key: 'judgement' as const, from: ['reasoning'] as const },
      // 预期判断与观察点合成一段：读者读的是「接下来会怎样、看什么」，不是两个标题。
      { key: 'expectation' as const, from: ['judgement', 'watch'] as const },
      // 四段齐全（用户 2026-12-07）：短版也要有操作建议那一段，只写动作。
      { key: 'plan' as const, from: ['action'] as const }
    ] as const
  },
  planQuestionId: 'action',
  chipQuestionId: 'chip',
  summaryFrom: 'conclusion',
  quiet: true
})
