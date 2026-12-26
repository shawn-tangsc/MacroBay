/**
 * AI 分析结论推送（N12）判定层的绑定：平台 `platform/ai/analysis-run/run/conclusionPush` 只保留
 * 判定/构造/排版机制；触发来源分类（能力 `triggerOrigin` 钩子）、可读名（能力 `readableNames` 钩子）、
 * 通知事件 id（briefing 声明的 `analysis.conclusion`）与推送文案/徽记由本文件提供。
 * 平台不 import 能力或产品。
 */
import {
  analysisConclusionPushBadgeKeyOf as platformBadgeKeyOf,
  analysisConclusionPushEligible as platformEligible,
  analysisConclusionPushPolicy as platformPolicy,
  bodyLanguageOf,
  buildAnalysisConclusionBody as platformBuildBody,
  buildAnalysisConclusionRequest as platformBuildRequest,
  directionTerm as platformDirectionTerm,
  firstSentenceLengthOf,
  percentCountOf,
  sessionOpenPushBodyBudget,
  splitConclusionLines,
  type AnalysisConclusionPushDecision,
  type AnalysisConclusionPushInput,
  type AnalysisPushLanguage,
  type ConclusionPushBadge,
  type ConclusionPushBadgeTable,
  type ConclusionPushBindings,
  type ConclusionPushRenderedCopy
} from '@platform/ai/analysis-run/run/conclusionPush'
import type { AnalysisConclusionDirection } from '@platform/ai/analysis-run/contracts/analysisOutput'
import { BRIEFING_NOTIFICATION_EVENT_IDS } from '../contracts/briefingIdentity'
import {
  conclusionPushReadableNames,
  conclusionPushTriggerLineOf,
  conclusionPushTriggerOriginOf
} from './analysisConclusionPushTriggerCopy'

export type {
  AnalysisConclusionPushDecision,
  AnalysisConclusionPushInput,
  AnalysisPushLanguage
}
export { bodyLanguageOf, firstSentenceLengthOf, percentCountOf, sessionOpenPushBodyBudget, splitConclusionLines }

const renderedCopy: ConclusionPushRenderedCopy = Object.freeze({
  'zh-CN': Object.freeze({
    titleByCategory: Object.freeze({
      marketStatus: '行情观察台', keySentiment: '重点舆情', treasuryYield: '美债利率', fearGreed: '恐惧贪婪',
      marketFlows: '市场资金流', funds: '资金面', dailyBriefing: '日报', perpetualPosition: '永续持仓', ratePath: '利率路径', macroRelease: '宏观发布', macroReading: '宏观解读', macroDaily: '每日宏观',
      scheduledOpen: '跨资产策略师', readerRerun: '读者重跑', unknown: '来源未知'
    }),
    separator: ' · ',
    reason: '这条提醒来自你正在等的这次分析。'
  }),
  'en-US': Object.freeze({
    titleByCategory: Object.freeze({
      marketStatus: 'Market state', keySentiment: 'Key sentiment', treasuryYield: 'Treasury yields', fearGreed: 'Fear and greed',
      marketFlows: 'Market flows', funds: 'Fund flows', dailyBriefing: 'Daily brief', perpetualPosition: 'Perpetual positions', ratePath: 'Rate path', macroRelease: 'Macro release', macroReading: 'Macro reading', macroDaily: 'Daily macro', scheduledOpen: 'Cross-asset strategist', readerRerun: 'Reader re-run', unknown: 'Unknown source'
    }),
    separator: ' · ',
    reason: 'This notice comes from the analysis you were waiting for.'
  })
})

const conclusionDirectionTerms: Readonly<Record<AnalysisPushLanguage, Readonly<Record<string, string>>>> = Object.freeze({
  'zh-CN': Object.freeze({ bullish: '偏多', bearish: '偏空', range: '震荡', undecided: '暂不判断', mixed: '信号冲突' }),
  'en-US': Object.freeze({ bullish: 'Bullish', bearish: 'Bearish', range: 'Range-bound', undecided: 'No call yet', mixed: 'Conflicting signals' })
})

/** 推送标题开头的「徽记＋干支名」：服务侧同字副本（与渲染层徽记表/productText 三条守卫比对）。 */
export const analysisConclusionPushBadges: ConclusionPushBadgeTable = Object.freeze({
  'market-state': { emoji: '🐭', zodiac: Object.freeze({ 'zh-CN': '子鼠', 'en-US': 'Rat' }) },
  'news-sentiment': { emoji: '🐵', zodiac: Object.freeze({ 'zh-CN': '申猴', 'en-US': 'Monkey' }) },
  'macro-calendar': { emoji: '🐂', zodiac: Object.freeze({ 'zh-CN': '丑牛', 'en-US': 'Ox' }) },
  'etf-flows': { emoji: '🐐', zodiac: Object.freeze({ 'zh-CN': '未羊', 'en-US': 'Goat' }) },
  'open-interest': { emoji: '🐶', zodiac: Object.freeze({ 'zh-CN': '戌狗', 'en-US': 'Dog' }) },
  capital: { emoji: '🐐', zodiac: Object.freeze({ 'zh-CN': '未羊', 'en-US': 'Goat' }) },
  'funding-rate': { emoji: '🐶', zodiac: Object.freeze({ 'zh-CN': '戌狗', 'en-US': 'Dog' }) },
  'fear-greed': { emoji: '🐯', zodiac: Object.freeze({ 'zh-CN': '寅虎', 'en-US': 'Tiger' }) },
  'ust-rates': { emoji: '🐉', zodiac: Object.freeze({ 'zh-CN': '辰龙', 'en-US': 'Dragon' }) },
  dailyBriefing: { emoji: '🐰', zodiac: Object.freeze({ 'zh-CN': '卯兔', 'en-US': 'Rabbit' }) },
  scheduledOpen: { emoji: '🐔', zodiac: Object.freeze({ 'zh-CN': '酉鸡', 'en-US': 'Rooster' }) },
  readerRerun: { emoji: '', zodiac: Object.freeze({ 'zh-CN': '', 'en-US': '' }) },
  unknown: { emoji: '', zodiac: Object.freeze({ 'zh-CN': '', 'en-US': '' }) }
} satisfies Record<string, ConclusionPushBadge>)

export type AnalysisConclusionPushBadgeKey = keyof typeof analysisConclusionPushBadges

/** 产品推送策略：平台机制常量 + 产品文案/方向词（旧导出形状保持不变）。 */
export const analysisConclusionPushPolicy = Object.freeze({
  ...platformPolicy,
  renderedCopy,
  conclusionDirectionTerms
})

/** 推送绑定：能力钩子（triggerOrigin/readableNames）、能力触发句、事件 id 与产品文案。 */
export const conclusionPushBindings: ConclusionPushBindings = Object.freeze({
  eventTypeId: BRIEFING_NOTIFICATION_EVENT_IDS.analysisConclusion,
  triggerOriginOf: conclusionPushTriggerOriginOf,
  /** `readableNames` 要合并各能力钩子词表：首次读取（调用期）才碰生成表，避免模块求值期循环依赖。 */
  get readableNames() { return conclusionPushReadableNames() },
  triggerLineOf: conclusionPushTriggerLineOf,
  renderedCopy,
  badges: analysisConclusionPushBadges,
  conclusionDirectionTerms
})

export function analysisConclusionPushEligible(input: Readonly<{ triggerKey: string; reasonCode?: string }>): boolean {
  return platformEligible(input)
}

export function buildAnalysisConclusionBody(input: Readonly<{
  summary: string
  reason?: string
  direction?: AnalysisConclusionDirection
  sessionPlan?: Readonly<{ avoid: string; suggested: string }>
  narrativeSections?: readonly string[]
  trigger?: Readonly<{
    ruleId: string
    dataDay?: string
    readings: readonly Readonly<{ key: string; value: number }>[]
    revision?: Readonly<{ key: string; previous: number; current: number }>
    retry?: boolean
  }>
}>): ReturnType<typeof platformBuildBody> {
  return platformBuildBody(input, conclusionPushBindings)
}

export function buildAnalysisConclusionRequest(input: Readonly<{
  summary: string
  direction?: AnalysisConclusionDirection
  originCategory?: string
  sessionPlan?: Readonly<{ avoid: string; suggested: string }>
  narrativeSections?: readonly string[]
  trigger?: Readonly<{
    ruleId: string
    dataDay?: string
    readings: readonly Readonly<{ key: string; value: number }>[]
    revision?: Readonly<{ key: string; previous: number; current: number }>
    retry?: boolean
  }>
  originModuleId?: string | null
  triggerKey: string
  cutoff: string
  occurredAt: string
  centerOnly: boolean
  bodyByLanguage?: Readonly<Record<'zh-CN' | 'en-US', string>>
}>): ReturnType<typeof platformBuildRequest> {
  return platformBuildRequest(input, conclusionPushBindings)
}

export function directionTerm(direction: AnalysisConclusionDirection, language: AnalysisPushLanguage): string {
  return platformDirectionTerm(direction, language, conclusionPushBindings)
}

export function analysisConclusionPushBadgeKeyOf(
  input: Readonly<{ moduleId?: string | null; category: string }>
): string {
  return platformBadgeKeyOf(analysisConclusionPushBadges, input)
}
