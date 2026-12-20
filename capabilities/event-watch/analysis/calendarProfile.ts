/**
 * 发布解读（辰龙）一份配置（A7）：2026-12-09 拆出，2026-12-20 随分析迁移归 event-watch。
 * 题面与档位配置同住本包 `analysis/`；共享形状在 `@capabilities/shared-contracts`。
 */
import { calendarEventQuestions } from './calendarQuestions'
import { specsOf, type SessionProfile, type SessionQuestionFamily } from '@capabilities/shared-contracts'

/**
 * 日历发布那档的四段标题（用户 2026-12-07 定稿）：这场发布 / 关键变量 / 传导与定价 / 情景与动作。
 *
 * 2026-12-21 B4-3 领域规则回能力线：原定义在产品 `analysisSessionDialoguePrototype`，
 * 本能力包补一份同字声明（产品旧定义待殿开发删壳/改为引用本入口）。与盘口那套不同：
 * 日历发布没有「过去 8 小时」，顺序与 `calendarEventProfile.narrative` 一致。
 */
export const calendarEventNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '这场发布', judgement: '关键变量', expectation: '传导与定价', plan: '情景与动作' }),
  'en-US': Object.freeze({ previous: 'This release', judgement: 'Key variables', expectation: 'Transmission and pricing', plan: 'Scenarios and what to do' })
})

export const CALENDAR_QUESTION_FAMILIES: Readonly<Record<string, SessionQuestionFamily>> = Object.freeze({
  event: { zh: '这场发布的读数（事件名、时刻、实际/预期/前值）', en: 'the release readings (name, time, actual, consensus, previous)' },
  variables: { zh: '利率、美元与黄金的读数', en: 'the rate, dollar and gold readings' },
  transmission: { zh: '跨资产价格收益与相对强弱的读数', en: 'the cross-asset return and relative-strength readings' },
  pricing: { zh: '政策路径与 15 分钟反应的读数', en: 'the policy path and 15-minute reaction readings' }
})

/** 辰龙七问的 metric 白名单。 */
const CALENDAR_EVENT_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  event: ['event-name', 'scheduled-at', 'importance', 'actual', 'consensus', 'previous', 'revision'],
  variables: [
    'us-10y-yield', 'us-10y-yield-change-1d', 'us-10y-real-yield', 'us-10y-real-yield-change-1d',
    'us-2y-yield', 'us-2y-yield-change-1d', 'us-10y-breakeven-inflation', 'us-10y-2y-term-spread',
    'dollar-index-level', 'dollar-index-return-15m', 'dollar-index-return-1h', 'dollar-index-return-24h',
    'gold-price-usd-oz', 'cpi-12-month-percent'
  ],
  transmission: ['price-return-15m', 'price-return-2h', 'price-return-8h', 'price-return-24h', 'price-return-3d', 'relative-return-2h', 'funding-rate-percent'],
  pricing: ['policy-next-meeting-date', 'policy-implied-probability', 'policy-implied-probability-change-24h', 'policy-target-range', 'policy-last-decision-vote', 'price-return-15m'],
  scenarios: [],
  plan: [],
  chip: []
})

/**
 * 子鼠那套（**共振版**，市场状态线 2026-12-07 的规格）：主视角是「谁跟谁一起动」，
 * 不是「某条腿在动」——用户原话「子鼠应该站在市场共振的角度来分析问题，观察背离，给当前交易建议」。
 *
 * 三条口径写在这里，免得下一个人改回「某条腿」：
 * 1. **六问各自独立，只有叙述段合并**：`nature` + `sync` 合成「共振的结构与来路」一段（结构与
 *    来路要连着读才成立）；问本身仍各问各的、各切各的读数、各自判失败。
 * 2. **骨架是 `move` / `nature`**：拿不到就整条不发布；其余四问只缺自己那一段。
 * 3. **题面与正文只用读者说法**：不出现「这一拍 / 本拍 / 切片 / 快照 / 触发」，
 *    说「现在」「这一段」「这几条读数」。
 */

/**
 * 每问的 metric 白名单（共振版）。逐条核过：这些名字在 `analysisModelVocabulary` 里都有可读名，
 * 写错一个就会切出 0 条、变成一句缺口——所以白名单不是随手写的。
 *
 * 越界的读数一律不进来：持仓（`funding-rate-percent`、`open-interest-change-24h-pct`）属永续持仓线，
 * 日历（`scheduled-at` 等）属日历线；带了它们，模型就会拿别人的数写自己的观察点。
 */
export const calendarEventProfile: SessionProfile = Object.freeze({
  // 六段记录的读者顺序（用户 2026-12-09）：意外 → 结构 → 边际 → 定价 → 传导 → 失效。
  dragonSectionOrder: ['surprise', 'structure', 'marginal', 'pricing', 'transmission', 'invalidation'] as const,
  id: 'calendar-event',
  questions: specsOf(calendarEventQuestions, CALENDAR_EVENT_METRICS, ['event', 'variables'], [], CALENDAR_QUESTION_FAMILIES),
  narrative: {
    labels: 'calendar-event' as const,
    sections: [
      { key: 'previous' as const, from: ['event'] as const },
      { key: 'judgement' as const, from: ['variables'] as const },
      { key: 'expectation' as const, from: ['transmission', 'pricing'] as const },
      { key: 'plan' as const, from: ['scenarios'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip'
})

