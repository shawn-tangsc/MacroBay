import { ustRatesTriggerPolicy } from '@capabilities/macro-research/browser'

/**
 * 手动宏观解读的「当前读数与门槛」对照（Chief 2026-12-07 拍板）。
 *
 * 手动运行**没有**信号账本行，也没有越线事件。所以这里不是触发证据，而是把**当前读数**与
 * `ustRatesTriggerPolicy` 里那份门槛常量摆在一起，让辰龙能说「离 8bp 还有多远」。
 *
 * 三条边界，一条都不能松：
 * 1. **不写账本**：没有 `queued` 行，也不伪造 `signal.*`；
 * 2. **不重算阈值**：门槛数字直接读 policy 里的常量，别处不再写一份；
 * 3. **不冒充越线**：提示词里必须带「未越线、不是触发证据」的抬头，模型不得据此声称发生过越线。
 *
 * 读数只认真的存在的事实：哪一条没读到就不写那一条（缺口由切片那一支说），绝不补 0。
 */
export type ManualRatesLeg = Readonly<{ label: string; reading: string; threshold: number; unit: string }>

type Fact = Readonly<{ metric: string; value: unknown; observedAt: string | null }>

const LEGS = Object.freeze([
  { metric: 'us-2y-yield', change: 'us-2y-yield-change-1d', zh: '2 年期', en: '2-year', threshold: ustRatesTriggerPolicy.curve.moveBp['2y'], unit: 'bp' },
  { metric: 'us-10y-yield', change: 'us-10y-yield-change-1d', zh: '10 年期', en: '10-year', threshold: ustRatesTriggerPolicy.curve.moveBp['10y'], unit: 'bp' },
  { metric: 'us-10y-real-yield', change: 'us-10y-real-yield-change-1d', zh: '10 年期实际利率', en: '10-year real rate', threshold: ustRatesTriggerPolicy.curve.real10yBp, unit: 'bp' }
] as const)

/** 把一条事实的数值读成带符号的整数/一位小数（读数怎么写就怎么印，不重算）。 */
function signed(value: unknown): string | undefined {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return undefined
  return number > 0 ? `+${number}` : String(number)
}

/**
 * 本次快照 → 那一段对照。一条都读不到就返回 `undefined`（调用方不写这一段，缺口由切片说）。
 */
export function manualRatesBriefLines(input: Readonly<{
  facts: readonly Fact[]
  language: 'zh-CN' | 'en-US'
}>): readonly string[] | undefined {
  const zh = input.language === 'zh-CN'
  const byMetric = new Map(input.facts.map(fact => [fact.metric, fact]))
  const lines: string[] = []
  for (const leg of LEGS) {
    const change = byMetric.get(leg.change)
    if (change === undefined) continue
    const value = signed(change.value)
    if (value === undefined) continue
    const day = change.observedAt === null ? '' : change.observedAt.slice(0, 10)
    lines.push(zh
      ? `${leg.zh}：单日变动 ${value}${leg.unit}（观测 ${day}），门槛 ${leg.threshold}${leg.unit}`
      : `${leg.en}: daily change ${value}${leg.unit} (observed ${day}), threshold ${leg.threshold}${leg.unit}`)
  }
  // 利差：快照里只有水平值，没有「变动」那一支。水平照写，变动缺席就说缺席，绝不自己相减。
  const spread = byMetric.get('us-10y-2y-term-spread')
  if (spread !== undefined) {
    // 水平值不带正号（+19bp 会被读成「涨了 19」）；只有变动那一支才带符号。
    const raw = typeof spread.value === 'number' ? spread.value : Number(spread.value)
    const level = Number.isFinite(raw) ? String(raw) : undefined
    if (level !== undefined) {
      const day = spread.observedAt === null ? '' : spread.observedAt.slice(0, 10)
      lines.push(zh
        ? `10Y−2Y 利差：${level}bp（观测 ${day}），门槛 单日 |Δ| ≥ ${ustRatesTriggerPolicy.curve.spreadBp}bp 或跨过 0；这次没有读数自己的变动值`
        : `10Y-2Y spread: ${level}bp (observed ${day}), threshold a daily |Δ| ≥ ${ustRatesTriggerPolicy.curve.spreadBp}bp or a zero crossing; this reading carries no daily change`)
    }
  }
  return lines.length === 0 ? undefined : lines
}

/** 这一段在提示词里的抬头：把「未越线、不是触发证据」写在模型第一眼看到的地方。 */
export function manualRatesBriefHeader(language: 'zh-CN' | 'en-US'): string {
  return language === 'zh-CN'
    ? '## 手动运行：当前读数与门槛（**未越线**，不是触发证据；不得据此声称发生过越线事件）'
    : '## Manual run: current readings against thresholds (**not crossed**; this is not trigger evidence and must not be described as a threshold breach)'
}
