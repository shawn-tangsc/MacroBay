import type { DatabaseSync } from 'node:sqlite'

import { newsWorkLogSummaryOf, type NewsWorkLogJudgement } from '../../../contracts/newsWorkLogContent'
import type { NewsInterpretationRecord } from '../../../contracts/newsInterpretationContracts'
import { analysisCallCountOf } from './workLogRunTokens'
import { newsReadingLabelOf } from '../analysis/newsReadingLabel'
import { triggerRuleNames } from '../../../contracts/analysisTriggerRuleNames'

/**
 * 殿抽屉里「申猴 · 新闻分析」那一页要的数据（用户 2026-12-12，Chief 派）。
 *
 * 只做投影：**把库里已有的事实拼成界面吃的那个对象**，不判、不猜、不补话。
 * 四块来源各一处：
 * 1. `verdict`：判定读口（方向 / 强度 / 判定句）+ 这次解读的三段；
 * 2. `whatText` / `transmission` / `checks`：这次运行自己的 `newsInterpretation`；
 * 3. 读数行：`reading.checks[].evidenceRefId` 回这次运行**自己的快照**取事实（人话名/值/时点）；
 * 4. `usage` / `triggerReason`：调用次数与逐次用量、触发原因（人话，永不印内部 id）。
 *
 * 三条硬规矩：**读不到就整块缺席**（不写「暂无」，不拿 0 或空串顶上）；**不读句子**（不解析模型
 * 写的散文，读数行只从结构化事实来）；**同一件事只在一处算**（方向词的拼法用 `newsWorkLogContent`，
 * 人话名用 `newsReadingLabelOf`，别处不再各拼一遍）。
 */

/** 界面那一页的形状（与 `NewsAnalysisDetailContent` 的入参逐字一致；服务层先有，桌面侧按结构吃）。 */
export type NewsAnalysisDetail = Readonly<{
  /**
   * 结论那一行：**与殿行、推送同一份拼法**（`newsWorkLogSummaryOf` = 影响哪些市场 · 谁最关心）。
   * 方向与强度已按用户 2026-12-12 的最新口径退出对外（`29288204e`），这里不另拼一份；
   * 拼不出来就整个字段缺席，不画空行。
   */
  verdict?: Readonly<{ line: string; sentence?: string }>
  /** 对象：那条新闻的标题。拿不到标题就整个字段缺席——**不拿正文句子顶标题**。 */
  object?: Readonly<{ title: string; meta?: string; url?: string }>
  why?: Readonly<{ strength?: number; strengthReason?: string; audience?: string }>
  whatText?: string
  transmission?: string
  checks?: readonly Readonly<{ effect: 'supports' | 'contradicts' | 'unrelated'; label: string; value: string; observedAt?: string }>[]
  gaps?: readonly string[]
  meta?: Readonly<{
    asOf?: string
    facts?: number
    evidence?: number
    model?: string
    calls?: number
    tokens?: Readonly<{ input?: number; output?: number; cached?: number; calls?: number }>
    triggerReason?: string
  }>
}>

type Fact = Readonly<{ evidenceRefId?: unknown; subject?: unknown; metric?: unknown; value?: unknown; unit?: unknown; observedAt?: unknown; sourceLabel?: unknown }>

/** 触发原因的人话（中英各一份）：查不到规则名就用中性那一档，任何情况都不回显触发键。 */
const triggerModeCopy = Object.freeze({
  'zh-CN': Object.freeze({ schedule: '定时任务触发', manual: '手动触发', unnamed: '系统按计划触发' }),
  'en-US': Object.freeze({ schedule: 'Scheduled run', manual: 'Requested manually', unnamed: 'Routine system run' })
} as const)

export function triggerReasonTextOf(triggerKey: string, language: 'zh-CN' | 'en-US'): string {
  const copy = triggerModeCopy[language]
  const names = triggerRuleNames[language] as Readonly<{ rule: Readonly<Record<string, string>>; ruleUnnamed: string }>
  const parts = triggerKey.split('.').filter(part => part !== '')
  if (parts[0] === 'signal' && parts.length >= 3) {
    const ruleId = parts.slice(2).join('.')
    return (names.rule as Record<string, string>)[ruleId] ?? names.ruleUnnamed
  }
  if (parts[0] === 'schedule') return copy.schedule
  if (parts[0] === 'manual' || parts[0] === 'news') return copy.manual
  return copy.unnamed
}

function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

/** 值 + 单位：只做形状换算，不加任何解释性文字。 */
function formatFactValue(value: unknown, unit: unknown): string | undefined {
  const amount = typeof value === 'number' && Number.isFinite(value) ? value : undefined
  if (amount === undefined) return undefined
  const rounded = Math.abs(amount) >= 1000 ? amount.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(Math.round(amount * 100) / 100)
  const suffix = textOf(unit)
  if (suffix === undefined) return rounded
  if (suffix === 'percent') return `${rounded}%`
  return `${rounded} ${suffix}`
}

function factsOf(database: DatabaseSync, snapshotId: string): readonly Fact[] {
  try {
    const row = database.prepare('select facts_json from mi_analysis_snapshots where id=?').get(snapshotId) as { facts_json?: unknown } | undefined
    const raw = row?.facts_json
    if (typeof raw !== 'string') return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as Fact[]) : []
  } catch {
    return []
  }
}

export function newsAnalysisDetailOf(
  database: DatabaseSync,
  runId: string,
  options?: Readonly<{
    language?: 'zh-CN' | 'en-US'
    /** 判定读口（在评分库）：不注入就只给正文那几块，`verdict` 缺席。 */
    judgementOf?: (itemId: string) => NewsWorkLogJudgement | undefined
    /** 这一行工作记录里的用量（写点已经落下）；没有就缺席。 */
    tokens?: Readonly<{ input?: number; output?: number; cached?: number; calls?: number }>
  }>
): NewsAnalysisDetail | undefined {
  const language = options?.language ?? 'zh-CN'
  let run: Record<string, unknown> | undefined
  try {
    run = database.prepare('select trigger_key,snapshot_id,model_id,started_at from mi_analysis_runs where id=?').get(runId) as Record<string, unknown> | undefined
  } catch {
    return undefined
  }
  if (run === undefined) return undefined

  let payload: Record<string, unknown> | undefined
  try {
    const row = database
      .prepare('select payload_json from mi_analysis_summaries where analysis_run_id=? order by version desc limit 1')
      .get(runId) as { payload_json?: unknown } | undefined
    const raw = row?.payload_json
    if (typeof raw === 'string' && raw.trim() !== '') payload = JSON.parse(raw) as Record<string, unknown>
  } catch {
    payload = undefined
  }
  if (payload === undefined) return undefined

  const interpretation = (payload.newsInterpretation ?? undefined) as NewsInterpretationRecord | undefined
  const conclusion = (payload.conclusion ?? undefined) as Record<string, unknown> | undefined
  // 条目 id：解读记录自己带最好；没有解读时从这次运行的证据引用里取（首条 `item-` 前缀那条），
  // 而不是从句子或标题里猜。
  const evidenceItem = Array.isArray(payload.evidenceRefs)
    ? payload.evidenceRefs.find((value): value is string => typeof value === 'string' && value.startsWith('item-'))
    : undefined
  const itemId = interpretation?.itemId ?? evidenceItem
  const judgement = itemId === undefined ? undefined : options?.judgementOf?.(itemId)

  // —— 结论：与殿行同一份拼法；方向/强度不进读者可见的这一行 ——
  const line = newsWorkLogSummaryOf(judgement)
  const sentence = textOf((judgement as { valueLine?: unknown } | undefined)?.valueLine)
  // —— 对象：中文标题优先；没有读口就退回解读里的原文标题 ——
  // 标题只从判定读口来（中文优先）：没有就是没有，不拿 `conclusion.summary` 这种句子顶。
  const objectTitle = textOf(judgement?.titleZh) ?? textOf(judgement?.title)
  if (line === undefined && objectTitle === undefined && interpretation === undefined) return undefined

  // —— 这次解读本身的钱四块 ——
  const whatText = textOf(interpretation?.what?.action)
  const transmission = textOf(interpretation?.outlook?.mechanism)
  const snapshotId = textOf(run.snapshot_id)
  const facts = snapshotId === undefined ? [] : factsOf(database, snapshotId)
  /**
   * 一条读数只画一行：模型经常把同一条事实说好几遍（真库那条 6 条 checks 只指向 2 个事实，
   * 第一处是全部 20 条的形态之一），照抄就会在抽屉里出现四行一模一样的数。
   * **按事实去重、取第一次出现的那一条判断**；重复是模型输出的问题，投影不在界面里替它改判。
   */
  const seenRefs = new Set<string>()
  const checks = (interpretation?.reading?.checks ?? []).flatMap(check => {
    if (seenRefs.has(check.evidenceRefId)) return []
    const fact = facts.find(candidate => candidate.evidenceRefId === check.evidenceRefId)
    if (fact === undefined) return []
    const value = formatFactValue(fact.value, fact.unit)
    if (value === undefined) return []
    seenRefs.add(check.evidenceRefId)
    const label = newsReadingLabelOf({ subject: textOf(fact.subject) ?? null, metric: textOf(fact.metric) ?? check.evidenceRefId })
    const observedAt = textOf(fact.observedAt)
    return [{ effect: check.effect, label, value, ...(observedAt === undefined ? {} : { observedAt }) }]
  })

  // 调用次数只认真正的行数：0 行是「没记录」，不是「一次都没调」——不写 0。
  const recordedCalls = analysisCallCountOf(database, runId)
  const calls = recordedCalls !== undefined && recordedCalls > 0 ? recordedCalls : undefined
  const triggerReason = triggerReasonTextOf(textOf(run.trigger_key) ?? '', language)

  return {
    ...(line === undefined ? {} : { verdict: { line, ...(sentence === undefined ? {} : { sentence }) } }),
    ...(objectTitle === undefined ? {} : { object: { title: objectTitle } }),
    ...(whatText === undefined ? {} : { whatText }),
    ...(transmission === undefined ? {} : { transmission }),
    ...(checks.length === 0 ? {} : { checks }),
    // 用量与触发原因同一块（技术元数据折叠里）：有哪样给哪样，触发原因是人话、永远有。
    meta: {
      ...(calls === undefined ? {} : { calls }),
      ...(options?.tokens === undefined ? {} : { tokens: options.tokens }),
      ...(textOf(run.model_id) === undefined ? {} : { model: textOf(run.model_id) }),
      triggerReason
    }
  }
}
