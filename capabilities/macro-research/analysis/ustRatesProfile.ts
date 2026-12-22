/**
 * 曲线/利率路径触发（`signal.ust-rates.*`）一档（2026-12-10 真机）：
 * 这类运行**没有「这场发布」**，第一段问的是「这次变动」——否则模型只能拿一堆日历行凑一场发布。
 *
 * 别的问法与发布解读共用（关键变量/传导/定价/情景/动作）；四段标题除第一段外也相同。
 */
import { calendarEventQuestions, CALENDAR_QUESTION_FAMILIES } from '@capabilities/event-watch/browser'
import { specsOf } from '@capabilities/shared-contracts'
import type { SessionOpenQuestion, SessionProfile } from '@capabilities/shared-contracts'

const CALENDAR_EVENT_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  event: ['us-10y-yield', 'us-10y-yield-change-1d', 'us-2y-yield', 'us-2y-yield-change-1d', 'us-10y-real-yield', 'us-10y-real-yield-change-1d', 'us-10y-2y-term-spread'],
  variables: [
    'us-10y-yield', 'us-10y-yield-change-1d', 'us-10y-real-yield', 'us-10y-real-yield-change-1d',
    'us-2y-yield', 'us-2y-yield-change-1d', 'us-10y-breakeven-inflation', 'us-10y-2y-term-spread'
  ],
  transmission: ['price-return-15m', 'price-return-2h', 'price-return-8h', 'price-return-24h', 'price-return-3d', 'relative-return-2h', 'funding-rate-percent', 'dollar-index-level', 'dollar-index-return-15m', 'dollar-index-return-1h', 'dollar-index-return-24h', 'gold-price-usd-oz'],
  pricing: ['policy-next-meeting-date', 'policy-implied-probability', 'policy-implied-probability-change-24h', 'policy-target-range', 'price-return-15m'],
  scenarios: [],
  plan: [],
  chip: []
})

/** 第一问换成「这次变动」：哪条曲线、多少 bp、对照哪条阈值。 */
const curveShiftQuestion: SessionOpenQuestion = {
  id: 'event',
  zh: '这次是什么变动？点名是哪条曲线（10 年期 / 2 年期 / 实际利率 / 期限利差）、变了多少 bp、对照的是哪条阈值、过没过线。这次没有发布，按曲线变动来写。',
  en: 'What moved? Name the curve leg (10-year, 2-year, real, or the spread), how many bp, which threshold it is compared with, and whether it crossed. There is no release in this run.'
}

export const ustRatesProfile: SessionProfile = Object.freeze({
  dragonSectionOrder: ['surprise', 'structure', 'marginal', 'pricing', 'transmission', 'invalidation'] as const,
  id: 'ust-rates',
  questions: specsOf(
    [curveShiftQuestion, ...calendarEventQuestions.filter(question => question.id !== 'event')],
    CALENDAR_EVENT_METRICS, ['event', 'variables'], [], CALENDAR_QUESTION_FAMILIES
  ),
  narrative: {
    labels: 'ust-rates' as const,
    sections: [
      { key: 'previous' as const, from: ['event'] as const },
      { key: 'judgement' as const, from: ['variables'] as const },
      { key: 'expectation' as const, from: ['transmission', 'pricing'] as const },
      { key: 'plan' as const, from: ['scenarios'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip',
  /**
   * 账本触发证据要进**问阈值的那一问**（本档就是第一问 `event`：「变了多少 bp、对照的是哪条阈值」）。
   *
   * 不配它的话 `asksThreshold` 落到默认的 `variables` / `pricing`——那两个 id 在美债与日历发布档里
   * 根本不存在，证据注入进来却进不了任何题面（2026-12-15 实测：`triggerBrief` 有值、prompt 里搜不到）。
   */
  triggerBrief: true,
  triggerBriefQuestionIds: ['event'] as const
})

/**
 * 曲线/利率路径触发那档的四个段标题（这次没有「发布」，第一段标题是「这次变动」）。
 */
export const ustRatesNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '这次变动', judgement: '关键变量', expectation: '传导与定价', plan: '情景与动作' }),
  'en-US': Object.freeze({ previous: 'This move', judgement: 'Key variables', expectation: 'Transmission and pricing', plan: 'Scenarios and what to do' })
})
