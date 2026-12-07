import { capitalQuietQuestions } from './analysisSessionDialoguePrototype'
import type { SessionProfile, SessionQuestionFamily } from './analysisSessionProfiles'
import { specsOf } from './analysisSessionQuestionSpecs'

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
  conclusion: { zh: '稳定币总供给与 1 日变化的读数', en: 'the stablecoin supply and one-day change readings' }
  // watch / chip 不带读数：**故意不给族名**，否则会被判成「一条都没读到」而每轮写缺口。
})

const CAPITAL_QUIET_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // 判据用的三个事实也切给这一问：结论句要引它们，且必须是快照里的数（不许自算百分比）。
  conclusion: ['current-usd', 'change-1d-usd', 'change-7d-usd'],
  watch: [],
  chip: []
})

export const capitalQuietProfile: SessionProfile = Object.freeze({
  id: 'capital-quiet',
  // 只有「一句结论」是骨架：短版就这一句正文，拿不到就没有可发布的内容。
  questions: specsOf(capitalQuietQuestions, CAPITAL_QUIET_METRICS, ['conclusion'], [], CAPITAL_QUIET_QUESTION_FAMILIES),
  narrative: {
    labels: 'capital' as const,
    sections: [
      { key: 'previous' as const, from: ['conclusion'] as const },
      { key: 'expectation' as const, from: ['watch'] as const }
    ] as const
  },
  planQuestionId: 'conclusion',
  chipQuestionId: 'chip',
  summaryFrom: 'conclusion',
  quiet: true
})
