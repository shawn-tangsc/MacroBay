import type { MarketAnalysisTriggerStatus } from '../../shared/ipc/marketAnalysisTimelineViews'
import { composeTriggerNote } from './AnalysisConclusionSessionNarrative'

/**
 * 时间轴每一行底下那半句「最近一次判定：…」。
 *
 * 抽出来是因为那份文件顶到了体积门禁，而这一段自身的语义完整：**一行只说一件事**。
 *
 * 两档写法（用户 2026-12-02 截图：「盘口定时的时间怎么那么怪？」——一行里叠了
 * 「（24:00）（开盘 00:00）（00:05:50 起）」，看起来像在说三件事）：
 * - **盘口**：开盘时刻只由那句话给（「美洲盘开盘（00:00）」），这里只说**晚没晚**；
 *   不再追加「（开盘 HH:mm）」，也不再追加「（HH:mm:ss 起）」——行首那个时间就是结论时刻。
 * - **非盘口**（市场急动、规则触发…）：`（HH:mm:ss 起）` 照旧，那里的时间对读者有意义。
 */
export type AnalysisTriggerStatusText = Readonly<{
  label: string
  since: string
  slotOnTime: string
  slotLateBy: string
  slotLateByMinutes: string
  reasons: Record<string, string>
  /** 规则依据：「规则名（数据日）」，没有数据日就用不带括号的那条。缺省退回原因句。 */
  signalBasisRule?: string
  signalBasisRuleNoDay?: string
  /** 规则名与读数之间、两条读数之间的分隔（一条规则 + 读数读起来是一句话）。 */
  signalBasisSeparator?: string
}>

/** 规则名与读数名那一组（与详情同一份文案键）：内部 id 不上屏。 */
export type TriggerOriginNames = Readonly<{
  rule: Record<string, string>
  value: Record<string, string>
  ruleUnnamed: string
  /** 正文开头那句「刚刚触发：…」的两条模板（有读数 / 没读数）。 */
  triggerSentence?: string
  triggerSentenceNoReadings?: string
  /** 「数据修订」那一档的句子（前后两个值都要念出来）。 */
  triggerRevision?: string
  /** 「补跑」那一档的句子（上次没跑成）。 */
  triggerRetry?: string
}>

/**
 * 时间轴文案里「最近一次判定」那一组（与 `AnalysisTriggerStatusText` 同形）。
 *
 * 时间轴组件已到 500 行体积门禁，而这一组只服务这一行：类型放这里，时间轴 import 即可。
 */
export type MarketAnalysisTriggerStatusText = AnalysisTriggerStatusText

/**
 * 盘口开跑晚了多久。**只用已有两列算**（`slotOpenAt` 与 `decidedAt`），缺一边就不写——
 * 默认 0 会把「不知道」说成「准时」。不到 1 分钟按准时算：秒级抖动不该写成「晚 0 分 40 秒」。
 */
export function slotDelayNoteOf(
  status: Readonly<{ slotOpenAt?: string; decidedAt: string }>,
  text: Pick<AnalysisTriggerStatusText, 'slotOnTime' | 'slotLateBy' | 'slotLateByMinutes'>
): string | undefined {
  if (status.slotOpenAt === undefined) return undefined
  const open = Date.parse(status.slotOpenAt)
  const decided = Date.parse(status.decidedAt)
  if (!Number.isFinite(open) || !Number.isFinite(decided)) return undefined
  const lateMs = decided - open
  if (lateMs < 60_000) return text.slotOnTime
  const minutes = Math.floor(lateMs / 60_000)
  const seconds = Math.round((lateMs % 60_000) / 1000)
  return seconds === 0
    ? text.slotLateByMinutes.replace('{minutes}', String(minutes))
    : text.slotLateBy.replace('{minutes}', String(minutes)).replace('{seconds}', String(seconds))
}

/**
 * 「刚刚发生了什么」：**哪条规则 + 哪个数据日 + 关键读数**（用户 2026-12-07 原话）。
 *
 * 读数只念账本里真有的（`signalBasis.readings`）；没有就只写规则名与数据日——
 * 拿一个看起来合理的数字补上，比不写更糟。规则名走文案表，内部 id 不上屏。
 */
function signalBasisText(
  basis: NonNullable<MarketAnalysisTriggerStatus['signalBasis']>,
  text: AnalysisTriggerStatusText,
  names: Readonly<{ ruleNames: Record<string, string>; valueNames: Record<string, string>; ruleUnnamed: string }>,
  /** 人话那一套（与详情共用同一个纯函数）：给了就走它，时间轴与详情逐字一致。 */
  plain?: Readonly<{ names: import('./AnalysisConclusionSessionNarrative').TriggerNoteNames; locale: string; ruleTable: Readonly<Record<string, string>> }>
): string {
  if (plain !== undefined) {
    const composed = composeTriggerNote(basis, plain.names, plain.locale, plain.ruleTable)
    if (composed !== undefined) return composed
  }
  const rule = names.ruleNames[basis.ruleId] ?? names.ruleUnnamed
  const ruleOnly = text.signalBasisRuleNoDay ?? '{rule}'
  const ruleWithDay = text.signalBasisRule ?? '{rule}'
  const head = basis.dataDay === undefined
    ? ruleOnly.replace('{rule}', rule)
    : ruleWithDay.replace('{rule}', rule).replace('{day}', basis.dataDay)
  const readings = basis.readings.map((reading) => {
    const label = names.valueNames[reading.key] ?? reading.key
    const percent = /pct|percent/iu.test(reading.key)
    return `${label} ${reading.value.toLocaleString()}${percent ? '%' : ''}`
  })
  // 规则名与读数之间、读数之间都只用同一个分隔：多一种写法，读者就要多解析一次。
  return [head, ...readings].join(text.signalBasisSeparator ?? ' · ')
}

export function AnalysisTriggerStatusLine(input: Readonly<{
  status: MarketAnalysisTriggerStatus
  text: AnalysisTriggerStatusText
  /** 读者点的那一下是**一次性时刻**，读作时间而不是「起」。 */
  oneOff: boolean
  formatDecidedAt: (instant: string) => string
  /**
   * 规则名与读数名（文案表 `triggerOrigin.rule` / `.value`）：内部 id 不上屏。
   * 缺省时整块不出现（退回原因句）——部分文案对象没有这一组，不能因此抛错。
   */
  ruleNames?: Record<string, string>
  valueNames?: Record<string, string>
  ruleUnnamed?: string
  /**
   * 「发生了什么」那一套（用户 2026-12-09）：与详情**同一个拼句函数**（`AnalysisConclusionSessionNarrative` 里那个）。
   * 给齐这几项就由它拼句子，时间轴与详情不会再各说一套（这次漏改的根因就是两条路各拼一份）。
   */
  plain?: Readonly<{
    names: import('./AnalysisConclusionSessionNarrative').TriggerNoteNames
    locale: string
    ruleTable: Readonly<Record<string, string>>
  }>
}>): React.ReactElement {
  const { status, text } = input
  const delay = slotDelayNoteOf(status, text)
  const decidedSuffix = input.oneOff ? '' : ` ${text.since}`
  // 规则信号那几行：说出「哪条规则 + 哪天 + 什么读数」；其余档位照旧念原因句。
  const basis = status.signalBasis === undefined
    || input.ruleNames === undefined || input.valueNames === undefined || input.ruleUnnamed === undefined
    ? undefined
    : signalBasisText(status.signalBasis, text, { ruleNames: input.ruleNames, valueNames: input.valueNames, ruleUnnamed: input.ruleUnnamed }, input.plain)
  return <small className="mi-analysis-timeline__trigger-status" data-trigger-status={status.reasonCode}>
    {text.label}：{basis ?? text.reasons[status.reasonCode]}
    {delay === undefined ? null : ` · ${delay}`}
    {status.slotOpenAt === undefined ? `（${input.formatDecidedAt(status.decidedAt)}${decidedSuffix}）` : null}
  </small>
}
