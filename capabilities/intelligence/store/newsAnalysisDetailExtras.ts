import type { DatabaseSync } from 'node:sqlite'

import { parseSignalEvidence as sharedParseSignalEvidence } from '@capabilities/shared-contracts'
import { moduleSignalPolicy, signalSeverityLabelOf } from '@capabilities/briefing/browser'
import { newsBudgetLimits } from '../contracts/newsBudgetLimits'
import { newsEventKindLabelOf } from '../contracts/newsEventKindLabels'

const evidenceOptions = () => ({
  maximumMemberKeys: newsBudgetLimits().memberKeys,
  allowedModules: moduleSignalPolicy.modules
})
const parseSignalEvidence = (decision: string, raw: string) =>
  sharedParseSignalEvidence(decision, raw, evidenceOptions())

/** 触发规则名表的窄形状：由产品装配注入，能力包不依赖具体能力的规则名表。 */
export type NewsTriggerRuleNames = Readonly<Record<'zh-CN' | 'en-US', Readonly<{
  rule: Readonly<Record<string, string>>
  ruleUnnamed: string
}>>>

/**
 * 申猴详情页要的两块「从库里已有事实拼出来的东西」（用户 2026-12-13，Chief 派）：
 *
 * 1. **这条新闻拆出了什么**：事件类（闭集原键 → 人话）、实体名、原文引句。三样都来自评分库
 *    `news_sentiment` 的同一行，由判定读口带下来；这里只做「翻人话 + 清空值 + 全缺就不出」。
 * 2. **触发依据**：这次运行是被哪条信号、以什么严重度、带着什么量级叫醒的。只读**这一行自己的
 *    账本证据**（`mi_analysis_trigger_ledger.evidence_json` 的 `signals[0]`），不重算、不补默认值。
 *
 * 三条硬规矩：
 * - **读不到就不写那个键**（不写「暂无」「未知」，不拿 0 顶量级）；
 * - **不印内部键**：事件类翻不过去就整项不出，绝不回落 `etf-flow`；规则名查不到同样不出；
 * - **同一件事只有一处算**：名字表在 `contracts/newsDetailNames`，账本形状解析在
 *   `signals/moduleSignalEvidence`，这里不各自再写一份。
 */

/** 详情「这条新闻拆出了什么」：三项各自可有可无，全都没有时整块不画。 */
export type NewsDetailExtracted = Readonly<{
  eventKind?: string
  entities?: readonly string[]
  quotes?: readonly string[]
}>

/** 判定读口带下来的那三样原值（键名与 `NewsWorkLogJudgement` 一致）。 */
type ExtractedSource = Readonly<{
  eventKind?: string
  entities?: readonly string[]
  quotes?: readonly string[]
}>

function present(value: string | undefined): string | undefined {
  const trimmed = value?.trim() ?? ''
  return trimmed.length === 0 ? undefined : trimmed
}

/** 多值：逐条清洗、空串丢掉；一条都不剩就 `undefined`（不拿空数组冒充「有这一块」）。 */
function listOf(values: readonly string[] | undefined): readonly string[] | undefined {
  const cleaned = (values ?? []).map(value => present(value)).filter((value): value is string => value !== undefined)
  return cleaned.length === 0 ? undefined : cleaned
}

/**
 * 拆解块：事件类翻人话（翻不过去只缺这一项），实体与引句按数组给（不拼串）。
 * 三项都缺 → `undefined`，调用方整块不画。
 */
export function newsDetailExtractedOf(
  source: ExtractedSource | undefined,
  language: 'zh-CN' | 'en-US'
): NewsDetailExtracted | undefined {
  if (source === undefined) return undefined
  const eventKind = newsEventKindLabelOf(present(source.eventKind), language)
  const entities = listOf(source.entities)
  const quotes = listOf(source.quotes)
  if (eventKind === undefined && entities === undefined && quotes === undefined) return undefined
  return Object.freeze({
    ...(eventKind === undefined ? {} : { eventKind }),
    ...(entities === undefined ? {} : { entities }),
    ...(quotes === undefined ? {} : { quotes })
  })
}

/** 触发依据：哪条信号 / 严重度 / 当时带的量级；每一项取不到就不写，三项都缺时整块不画。 */
export type NewsDetailTrigger = Readonly<{ signal?: string; severity?: string; magnitude?: number }>

/** 账本里那条规则名（查不到就是查不到，不回落「规则未记录」这种占位句）。 */
function signalNameOf(
  ruleId: string | undefined,
  language: 'zh-CN' | 'en-US',
  ruleNames: NewsTriggerRuleNames
): string | undefined {
  if (ruleId === undefined) return undefined
  const names = ruleNames[language]
  const name = (names.rule as Readonly<Record<string, string>>)[ruleId]
  return typeof name === 'string' && name.length > 0 ? name : undefined
}

/**
 * 读这一行自己的账本证据。
 *
 * 只认 `queued` 那一行：那是「这次运行被允许带走的那批信号」。手工发起、定时任务没有账本行，
 * 于是这一块整块缺席——**不拿触发原因那句话倒推**，也不拿别的运行的证据顶上。
 */
export function newsDetailTriggerOf(
  database: DatabaseSync,
  runId: string,
  language: 'zh-CN' | 'en-US',
  ruleNames: NewsTriggerRuleNames
): NewsDetailTrigger | undefined {
  if (runId === '') return undefined
  let raw: unknown
  try {
    const row = database
      .prepare('select evidence_json from mi_analysis_trigger_ledger where analysis_run_id = ? order by created_at desc, id desc limit 1')
      .get(runId) as Record<string, unknown> | undefined
    raw = row?.evidence_json
  } catch {
    return undefined
  }
  if (typeof raw !== 'string') return undefined
  const evidence = parseSignalEvidence('queued', raw)
  if (evidence === null || !('signals' in evidence)) return undefined
  const first = evidence.signals[0]
  if (first === undefined) return undefined
  const signal = signalNameOf(typeof first.ruleId === 'string' ? first.ruleId : undefined, language, ruleNames)
  const severity = signalSeverityLabelOf(typeof first.severity === 'string' ? first.severity : undefined, language)
  const magnitude = typeof first.values.magnitude === 'number' && Number.isFinite(first.values.magnitude) ? first.values.magnitude : undefined
  if (signal === undefined && severity === undefined && magnitude === undefined) return undefined
  return Object.freeze({
    ...(signal === undefined ? {} : { signal }),
    ...(severity === undefined ? {} : { severity }),
    ...(magnitude === undefined ? {} : { magnitude })
  })
}
