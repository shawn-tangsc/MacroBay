import { createHash } from 'node:crypto'

import { tierOfMetricKey } from '../marketCalendarReleaseGroups'

/**
 * 日历事件的「AI 解读」判据（R36 #34 第二半，产品口径见 `01-prd.md` v2 §0、技术方案 `02-tech-design.md` §4）。
 *
 * 这一层是**纯函数**，不碰库、不调模型：档门控、`data_key`、事实校验都在这儿，好被用例逐条钉住。
 *
 * 三条产品定死的规矩：
 * - **高档自动生成一次、中档点开生成一次并落库、低档与未分级不生成**——「不生成」不是少做一步，
 *   是把这一档排除在模型预算之外；把低档也生成，是拿读者的钱买一段没人要的解读。
 * - **同一份数据只生成一次**：`data_key` 由 (实际值, 预期, 前值) 三项的展示串算出；同一 `data_key`
 *   再点开不重新调模型，变了才允许新的一行。
 * - **只查事实，不查句式**：文里引用的每个数字都必须能在冻结信封里找到出处，否则按
 *   `fact-mismatch` 落失败标记——不写句式白名单，那会把好的说法一起判红。
 */

/** 档 → 生成时机。`never` 是「这一档不生成」，不是「暂时没生成」。 */
export type CalendarInterpretationTier = 'auto' | 'on-open' | 'never'

/** 判据的输入：两个档各管一件事，缺一个就只看另一个。 */
export type CalendarInterpretationTierInput = Readonly<{
  /** 我们判的档（`importance_grade`）：high / medium / low / 未分级。 */
  importance: 'high' | 'medium' | 'low' | undefined
  /**
   * 指标码（`US.PPI.NSA.YOY`）。**只有当它是一级/二级时才影响判据**；
   * 拿不到（老修订行的 `eventNameKey` 是 `cpi` 这种短名）就不传，判据退回只看档。
   */
  metricKey?: string
}>

/**
 * **「这条该什么时候生成解读」的唯一判据**（用户 2026-12-14：出了 high，一级二级也都要）。
 *
 * 两套档并存，判据必须收在一处，否则补生成作业与服务侧门控迟早各判一套：
 * - `importance_grade === 'high'` → auto（原有口径，不动）；
 * - **`tierOfMetricKey` ∈ {1, 2} → auto**（用户新口径：一级、二级也要自动出）；
 * - `medium` → on-open（读者点开才生成，原样）；
 * - 其余（low / 未分级 / 表外辖区如加拿大）→ never。
 *
 * 注意两套档**不是同一个东西**：`importance_grade` 是「重要性」，`tier` 是「指标分级」；
 * 真实库里两者只重叠一部分（high 95 个码、tier1/2 115 个码、交集 73 个），所以判据是**或**不是替代。
 */
export function calendarInterpretationTier(input: CalendarInterpretationTierInput): CalendarInterpretationTier {
  if (input.importance === 'high') return 'auto'
  const tier = input.metricKey === undefined ? undefined : tierOfMetricKey(input.metricKey)
  if (tier === 1 || tier === 2) return 'auto'
  if (input.importance === 'medium') return 'on-open'
  // 低档与未分级同一结果：不生成。未分级是「我们还没判」，不是「低」——但两者都不花这笔钱。
  return 'never'
}

/** 解读只看这三项：实际值、预期、前值。任意一项变了，解读该重写。 */
export type CalendarInterpretationValues = Readonly<{
  actual?: string
  consensus?: string
  previous?: string
}>

/**
 * 数据指纹：把三项展示串按固定顺序拼起来取 sha256。
 *
 * **用展示串、不用数值**：源给的格式（`3.2%` / `165K` / `-0.3`）本身就是事实的一部分，
 * 归一成数值再算指纹，会让 `3.20%` 与 `3.2%` 这种源侧改写悄悄复用旧解读。
 */
export function calendarInterpretationDataKey(values: CalendarInterpretationValues): string {
  const canonical = [values.actual ?? '', values.consensus ?? '', values.previous ?? ''].map((value) => value.trim())
  return createHash('sha256').update(canonical.join('\u0001')).digest('hex')
}

/** 失败标记的闭集。表外一律落 `provider-error`，不新造词。 */
export const calendarInterpretationFailureCodes = [
  'model-unavailable', 'provider-error', 'timeout', 'invalid-output', 'fact-mismatch'
] as const
export type CalendarInterpretationFailureCode = (typeof calendarInterpretationFailureCodes)[number]

/** 信封里允许被引用的数字（规范化后）：展示串里的数字 + 统计期/发布日里的数字。 */
export function interpretationAllowedNumbers(envelope: unknown): ReadonlySet<string> {
  const numbers = new Set<string>()
  const visit = (value: unknown, key?: string): void => {
    if (typeof value === 'number' && Number.isFinite(value)) { numbers.add(normalizeNumber(String(value))); return }
    if (typeof value === 'string') {
      // 只有「值」字段里的数字算出处：`3.2%`、`165K`、`-0.3`。键名与自由文本里的数字不算。
      if (key === undefined || !valueFieldNames.has(key)) return
      for (const match of value.matchAll(NUMBER_TOKEN)) numbers.add(normalizeNumber(match[0]!))
      return
    }
    if (Array.isArray(value)) { value.forEach((item) => visit(item, key)); return }
    if (value !== null && typeof value === 'object') {
      for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) visit(child, childKey)
    }
  }
  visit(envelope)
  return numbers
}

/** 冻结信封里哪些字段是「值」——只有它们里的数字可以作为引用出处。 */
const valueFieldNames = new Set([
  'actual', 'previous', 'consensus', 'displayValue', 'value',
  // 期次与标题里的数字也是这条事件的事实（「10 月」「第三季度」）：解读引用它们不算编造。
  'periodKey', 'period', 'scheduledDate', 'releaseDate', 'title'
])
const NUMBER_TOKEN = /-?\d+(?:\.\d+)?/gu

function normalizeNumber(token: string): string {
  const value = Number(token.replaceAll(',', ''))
  return Number.isFinite(value) ? String(value) : token
}

/**
 * 文里引用的每个数字都要有出处。
 *
 * 这是**事实校验**，不是句式校验：它不管句子怎么说，只管「你引用的 3.2 在不在快照里」。
 * 找不到就是模型自己造了一个数——那一段不能给读者看，落 `fact-mismatch`。
 */
export function interpretationCitesOnlyEnvelopeNumbers(text: string, envelope: unknown): boolean {
  const allowed = [...interpretationAllowedNumbers(envelope)].map(Number).filter((value) => Number.isFinite(value))
  for (const match of text.matchAll(NUMBER_TOKEN)) {
    const raw = match[0]!
    const token = Number(raw.replaceAll(',', ''))
    if (!Number.isFinite(token)) return false
    /**
     * 比**数值**，按正文自己的小数位取整（用户 2026-12-09）。
     *
     * 从前是字符串相等：快照里是 `76.43`、正文写 `76.4`（或反过来），同一个数被判成编造。
     * 现在只要「按正文那一位印出来一致」就算有出处，与偏离那条同一条口径；没出处的数照样拒。
     */
    const decimals = /\.(\d+)/u.exec(raw)?.[1]?.length ?? 0
    const rounded = (value: number): number => Number(value.toFixed(decimals))
    if (!allowed.some((value) => rounded(value) === rounded(token))) return false
  }
  return true
}

/** 输出形状与长度的硬边界：太短等于没写，太长是模型把整份快照复述了一遍。 */
export const calendarInterpretationTextPolicy = Object.freeze({ minimumChars: 20, maximumChars: 600 })

/** 有没有输出：只有这一条能判失败（形状），内容判定一律不拦稿（用户 2026-12-09）。 */
export function interpretationHasOutput(text: string): boolean {
  return text.trim() !== ''
}

export function interpretationTextFits(text: string): boolean {
  const trimmed = text.trim()
  return trimmed.length >= calendarInterpretationTextPolicy.minimumChars &&
    trimmed.length <= calendarInterpretationTextPolicy.maximumChars
}

/**
 * 正文里的**发布时刻**必须来自该场事件的 `releaseTime`（= `scheduled-at`）；
 * 拿采集时刻（`observedAt`）冒充发布时刻是最容易错的一处（2026-12-09 盘口那边就报出了
 * 「12:00 UTC / 14:45 UTC」）。这里**只记录、不拦稿**：对不上也要把正文发出去，只把
 * 「哪一句、写的什么、正确是什么」留下，模型下次能改。
 */
export type CalendarInterpretationTimeMismatch = Readonly<{
  /** 出现时刻的那一句（给模型看「是哪一句写错了」）。 */
  sentence: string
  /** 正文里写的时刻原文（例如 `12:00 UTC`）。 */
  written: string
  /** 这场事件真实的发布时刻（`scheduled-at`）；缺席＝源没给，不判。 */
  scheduledAt: string
}>

const TIME_TOKEN = /(?:^|[^\d])([01]?\d|2[0-3])[:：]([0-5]\d)(?:\s*(?:UTC|Z|GMT))?/gu

/**
 * 文里每个「时刻」与发布时刻比对；全部对得上就返回空数组。
 *
 * 只比对**时分**，不比对日期与时区写法：正文写「13:30」还是「13:30 UTC」都算对。
 * 没有 `releaseTime` 时不判（源没给时刻，模型写什么都无从核对）。
 */
export function interpretationTimeMismatches(text: string, envelope: unknown): readonly CalendarInterpretationTimeMismatch[] {
  const scheduledAt = releaseInstantOf(envelope)
  if (scheduledAt === undefined) return []
  const expected = `${pad2(scheduledAt.hour)}:${pad2(scheduledAt.minute)}`
  const mismatches: CalendarInterpretationTimeMismatch[] = []
  for (const sentence of text.split(/(?<=[。！？!?])|\n/u).map((part) => part.trim()).filter((part) => part !== '')) {
    for (const match of sentence.matchAll(TIME_TOKEN)) {
      const written = `${pad2(Number(match[1]))}:${match[2]}`
      if (written === expected) continue
      mismatches.push(Object.freeze({ sentence, written: match[0].trim(), scheduledAt: scheduledAt.iso }))
    }
  }
  return mismatches
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** 信封里的发布时刻 → UTC 时/分与原文；缺席返回 `undefined`（不猜）。 */
function releaseInstantOf(envelope: unknown): Readonly<{ hour: number; minute: number; iso: string }> | undefined {
  const event = (envelope as { event?: { releaseTime?: unknown } } | null | undefined)?.event
  const iso = event?.releaseTime
  if (typeof iso !== 'string' || iso.trim() === '') return undefined
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return undefined
  const at = new Date(parsed)
  return { hour: at.getUTCHours(), minute: at.getUTCMinutes(), iso }
}
