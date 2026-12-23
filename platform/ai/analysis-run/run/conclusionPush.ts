import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type { AnalysisReadableNames } from '../contracts/hooks'
import type { AnalysisConclusionDirection } from '../contracts/analysisOutput'
import { firstClause, firstSentenceEnd } from './conclusionText'
import { composeNarrativePushBody, composePlanLines, type NarrativePushBindings, type NarrativePushInput } from './conclusionPushNarrativeBody'
import type { AnalysisPushLanguage } from './conclusionPushTriggerCopy'

export type { AnalysisPushLanguage }

/**
 * AI 分析结论推送（N12）的**判定层**：只回答"这一条要不要推、推给谁、句子写成什么"。
 *
 * 它不提交、不读库、不判平台开关：提交点只有一个（分析写入记录之后），
 * 触发面只有信号唤起的那一次，句子与去重键都在这里一次算清。
 *
 * 本文件不 import 能力/产品：触发来源分类（`triggerOrigin` 钩子）与可读名（`readableNames` 钩子）、
 * 通知事件 id、标题/方向徽记等文案全部由调用方通过 `ConclusionPushBindings` 注入。
 */
export const analysisConclusionPushPolicy = Object.freeze({
  version: 'analysisConclusionPush.v1',
  /**
   * 去重键：**同一触发键 + 同一截止时刻**一条；**不用 runId**（同一份证据重跑会换）。
   */
  dedupeKeyTemplate: 'analysis:{triggerKey}:{cutoff}',
  perBucketDailyLimit: 30,
  volumeAnomalyThreshold: 40,
  notifyTimeoutMs: 15_000,
  /** 结论方向里这五个是"有方向"的取值，其余按"没表态"处理。 */
  directionKeys: ['bullish', 'bearish', 'range', 'undecided', 'mixed'] as readonly AnalysisConclusionDirection[],
  /**
   * 哪些**原因码**算「这次分析是达到门槛才跑的」——自动结论推送的入口只读这一处。
   * 不读触发键：原因码才说"为什么跑"。
   */
  thresholdReasonCodes: [
    'provider-surprise-confirmed',
    'signal-high-triggered',
    'signal-medium-triggered',
    'market-state-sharp-move',
    'market-state-range-break',
    'market-state-reading-flip',
    'market-state-no-match',
    'market-state-weekly',
    'macro-daily-fallback',
    'session-slot-asia',
    'session-slot-europe',
    'session-slot-us'
  ] as readonly string[],
  /**
   * 明确**不进**结论推送的模块规则码，每条都要写理由（决定记录，判定不读它）。
   */
  excludedReasonCodes: [
    {
      code: 'escalated-body-missing',
      reason: '正文没抓到、先交给深读去取的那一次：它是在补材料，不是这次出现了新结论；'
        + '取回来的那条若真有量级，会由舆情自己的门槛码再推一次。'
    },
    {
      code: 'manual-request',
      reason: '读者刚在界面上点的那一下：屏幕上已经有结果，再推一条手机是自说自话（手动发送另有入口）。'
    }
  ] as readonly Readonly<{ code: string; reason: string }>[]
})

export type ConclusionPushRenderedCopy = Readonly<Record<AnalysisPushLanguage, Readonly<{
  titleByCategory: Readonly<Record<string, string>>
  separator: string
  reason: string
}>>>

export type ConclusionPushBadge = Readonly<{ emoji: string; zodiac: Readonly<Record<string, string>> }>
export type ConclusionPushBadgeTable = Readonly<Record<string, ConclusionPushBadge>>

export type TriggerOriginResolver = (
  input: Readonly<{ triggerKey: string; moduleId?: string | null }>
) => Readonly<{ category: string }> | undefined

/**
 * 推送族的注入绑定：全部来自能力钩子/产品 i18n 装配，平台不内置能力词表、产品 id 或事件键。
 */
export type ConclusionPushBindings = Readonly<{
  /** 通知事件 id（由拥有该事件的能力/产品声明注入，平台不写死）。 */
  eventTypeId: string
  /** 能力 `triggerOrigin` 钩子（按能力声明的触发键前缀/自定义分类解析）。 */
  triggerOriginOf: TriggerOriginResolver
  /** 能力 `readableNames` 钩子（`rule`/`value` 等类别）。 */
  readableNames: AnalysisReadableNames
  /** 能力给的触发句（可选）；没有就走通用触发句。 */
  triggerLineOf?: NarrativePushBindings['triggerLineOf']
  /** 推送标题/理由文案（产品 i18n 同字副本）。 */
  renderedCopy: ConclusionPushRenderedCopy
  /** 徽记（emoji + 干支/动物名）。 */
  badges: ConclusionPushBadgeTable
  /** 正文方向词（保留给调用方/导出使用）。 */
  conclusionDirectionTerms: Readonly<Record<AnalysisPushLanguage, Readonly<Record<string, string>>>>
}>

/**
 * 这次运行要不要进结论推送的判定：**达到门槛**就进。
 * 原因码优先；没有判定行时回落到信号键形。
 */
export function analysisConclusionPushEligible(input: Readonly<{ triggerKey: string; reasonCode?: string }>): boolean {
  if (input.reasonCode !== undefined && input.reasonCode.length > 0) {
    return analysisConclusionPushPolicy.thresholdReasonCodes.includes(input.reasonCode)
  }
  return /^signal\.[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(input.triggerKey)
}

export type AnalysisConclusionPushInput = Readonly<{
  triggerKey: string
  cutoff: string
  signalDirection: 'bullish' | 'bearish'
  signalFactIds?: readonly string[]
  conclusion: Readonly<{ direction?: AnalysisConclusionDirection; summary: string }>
  citedFactIds: readonly string[]
  timeZone: string
  sentToday: Readonly<{ byBucket: number; module: number }>
  now: string
}>

export type AnalysisConclusionPushDecision = Readonly<{
  /** 平台要提交的那条请求的原料；`undefined` 表示这次不提交（连中心也不进）。 */
  request?: Omit<NotificationSubmitRequest, 'rendered' | 'dedupeVars'> & {
    /** `true` = 只进中心（同向、或配额用尽）。 */
    centerOnly: boolean
    /** 正文那句（两种语言各一份，平台按读者语言挑）。 */
    body: Readonly<Record<AnalysisPushLanguage, string>>
    /** 去重键的两个分量（桶 + 截止）：键字符串由平台按模板拼，调用点不自己拼。 */
    dedupeVars: Readonly<{ bucket: string; cutoff: string }>
  }
  /** 没提交时的原因，供日志与用例断言；`undefined` 表示提交了。 */
  skipped?: 'same-direction' | 'quota-day' | 'quota-module' | 'no-direction'
}>

/** 盘口推送正文的预算（用户 2026-12-06）：整条合计 ≤300 字。**不截断**，超了只记诊断。 */
export const sessionOpenPushBodyBudget = 300

/** 推送里的百分比个数（≥3 视为读数清单）。 */
export function percentCountOf(text: string): number {
  return (text.match(/\d+(?:\.\d+)?%/gu) ?? []).length
}

/** 正文语言：含中日韩字符按中文算，否则按英文算。只用来选方向词与排版。 */
export function bodyLanguageOf(text: string): AnalysisPushLanguage {
  return /[\u3400-\u9fff]/.test(text) ? 'zh-CN' : 'en-US'
}

/**
 * 正文：一句结论 + 半句理由 + 末尾的方向词（四段记录则交给 `composeNarrativePushBody`）。
 */
export function buildAnalysisConclusionBody(input: Readonly<{
  summary: string
  reason?: string
  /** 没有方向题的档不传；不传就不渲染方向词。 */
  direction?: AnalysisConclusionDirection
  sessionPlan?: Readonly<{ avoid: string; suggested: string }>
}> & NarrativePushInput, bindings: ConclusionPushBindings): Readonly<{ text: string; language: AnalysisPushLanguage }> {
  const summary = input.summary.trim()
  const reason = (input.reason ?? '').trim()
  const half = reason.length === 0 ? '' : `，${firstClause(reason)}`
  const language = bodyLanguageOf(summary)
  const body = `${summary}${half}`
  const lines = splitConclusionLines(body)
  const term = input.direction === undefined ? '' : directionTerm(input.direction, language, bindings)
  const planLines = composePlanLines(input.sessionPlan, language)
  const narrativeBody = composeNarrativePushBody({
    language,
    term,
    readableNames: bindings.readableNames,
    ...(bindings.triggerLineOf === undefined ? {} : { triggerLineOf: bindings.triggerLineOf }),
    ...(input.narrativeSections === undefined ? {} : { narrativeSections: input.narrativeSections }),
    ...(input.trigger === undefined ? {} : { trigger: input.trigger })
  })
  if (narrativeBody !== undefined) return Object.freeze({ text: narrativeBody, language })
  const text = [...lines, ...planLines].join('\n')
  if (input.sessionPlan !== undefined) {
    const length = [...text].length
    const percents = percentCountOf(text)
    if (length > sessionOpenPushBodyBudget || percents >= 3) {
      console.log(JSON.stringify({
        marker: 'MI_ANALYSIS_PUSH_BODY_LONG', length, budget: sessionOpenPushBodyBudget, percents
      }))
    }
  }
  return Object.freeze({ text, language })
}

/** 按句末标点把整段切成一行一句（标点留在句尾）。 */
export function splitConclusionLines(text: string): readonly string[] {
  const trimmed = text.trim()
  if (trimmed.length === 0) return []
  const parts: string[] = []
  let cursor = 0
  for (const match of trimmed.matchAll(/[。！？!?]|\.(?=\s|$)/g)) {
    const end = (match.index ?? 0) + match[0].length
    parts.push(trimmed.slice(cursor, end))
    cursor = end
  }
  if (cursor < trimmed.length) parts.push(trimmed.slice(cursor))
  return parts.map(part => part.trim()).filter(part => part.length > 0)
}

/** 首句长度（到第一个句末标点为止；没有句末标点时是整段长度）。 */
export function firstSentenceLengthOf(text: string): number {
  return firstSentenceEnd(text.trim()) ?? text.trim().length
}

/** 方向词：按正文语言取那一份；越档的值不许落到「震荡」，一律按「暂不判断」处理。 */
export function directionTerm(
  direction: AnalysisConclusionDirection,
  language: AnalysisPushLanguage,
  bindings: ConclusionPushBindings
): string {
  const terms = bindings.conclusionDirectionTerms[language]
  return terms[direction] ?? terms.undecided ?? ''
}

/** 非模块三档：与渲染层同一份闭集。 */
const PUSH_NON_MODULE_KEYS: ReadonlySet<string> = new Set(['scheduledOpen', 'readerRerun', 'unknown'])

/**
 * 这次运行该用哪一枚徽记：**先模块 id，再非模块分类，都不认就是来源未知**。
 */
export function analysisConclusionPushBadgeKeyOf(
  badges: ConclusionPushBadgeTable,
  input: Readonly<{ moduleId?: string | null; category: string }>
): string {
  const moduleId = input.moduleId ?? undefined
  if (moduleId !== undefined && Object.hasOwn(badges, moduleId)) return moduleId
  if (PUSH_NON_MODULE_KEYS.has(input.category)) return input.category
  return 'unknown'
}

/** 一条渲染后的文案：标题按来源分类取，正文照旧。 */
function renderedCopyFor(
  language: AnalysisPushLanguage,
  category: string,
  badgeKey: string,
  body: string,
  bindings: ConclusionPushBindings
): Readonly<{ title: string; reason: string; body: string; reasonKind?: 'internal' }> {
  const copy = bindings.renderedCopy[language]
  const badge = bindings.badges[badgeKey] ?? bindings.badges.unknown ?? { emoji: '', zodiac: {} }
  const mark = [badge.emoji, badge.zodiac[language] ?? ''].filter(part => part.length > 0).join(' ')
  const categoryTitle = copy.titleByCategory[category] ?? copy.titleByCategory.unknown ?? category
  const title = mark.length === 0 ? categoryTitle : `${mark}${copy.separator}${categoryTitle}`
  return { title, reason: copy.reason, reasonKind: 'internal' as const, body }
}

/**
 * 一条结论 → 一次提交通知。**自动推送与手动发送共用这一个构造器**。
 * **事件 id 不在这里**：它由提交点写（`bindings.eventTypeId`），生产者门禁要能在提交点附近静态看见它。
 */
export function buildAnalysisConclusionRequest(input: Readonly<{
  summary: string
  direction?: AnalysisConclusionDirection
  /** 这次运行的来源分类（`triggerOriginOf` 的结果）；缺省与认不出都落 `unknown`。 */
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
}>, bindings: ConclusionPushBindings): Omit<NotificationSubmitRequest, 'eventTypeId'> {
  const body = buildAnalysisConclusionBody({
    summary: input.summary,
    ...(input.direction === undefined ? {} : { direction: input.direction }),
    ...(input.sessionPlan === undefined ? {} : { sessionPlan: input.sessionPlan }),
    ...(input.narrativeSections === undefined ? {} : { narrativeSections: input.narrativeSections }),
    ...(input.trigger === undefined ? {} : { trigger: input.trigger })
  }, bindings)
  const bodyIn = (language: 'zh-CN' | 'en-US'): string => input.bodyByLanguage?.[language] ?? body.text
  const badgeKey = analysisConclusionPushBadgeKeyOf(bindings.badges, {
    moduleId: input.originModuleId ?? undefined,
    category: input.originCategory ?? 'unknown'
  })
  return {
    dedupeVars: { builder: 'template', vars: { triggerKey: input.triggerKey, cutoff: input.cutoff } },
    ...(input.centerOnly ? { narrowedDisruptionLevels: ['center'] as const } : {}),
    rendered: {
      'zh-CN': renderedCopyFor('zh-CN', input.originCategory ?? 'unknown', badgeKey, bodyIn('zh-CN'), bindings),
      'en-US': renderedCopyFor('en-US', input.originCategory ?? 'unknown', badgeKey, bodyIn('en-US'), bindings)
    },
    actions: [],
    occurredAt: input.occurredAt
  }
}
