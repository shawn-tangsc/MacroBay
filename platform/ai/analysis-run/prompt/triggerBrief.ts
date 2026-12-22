type TriggerBriefWindow = Readonly<{
  unit: string
  amount: number
  bucketMs?: number
  [key: string]: unknown
}>

type TriggerBriefSignalEntry = Readonly<{
  ruleId: string
  severity: string
  observedAt: string
  window: TriggerBriefWindow
  values: Readonly<Record<string, number>>
}>

export type TriggerBriefEvidence =
  | Readonly<{ signals: readonly TriggerBriefSignalEntry[] }>
  | Readonly<{
    severity: string
    observedAt: string
    window: TriggerBriefWindow
    values: Readonly<Record<string, number>>
  }>

/**
 * 「这次运行为什么被叫醒」变成模型能引用的一行行字（Chief 2026-12-06 拍板：阈值走账本，不做快照事实）。
 *
 * 阈值是**规则参数**，不是市场读数；把它做成快照事实，读者会以为阈值是从市场里读出来的。
 * 所以这一层只读**这次运行自己的**账本证据：producer 在判定那一刻把触发值与阈值成对写进了
 * `values`（`change10yBp` 与 `threshold10yBp` 这类键），这里**只搬运、不重算、不补默认值**。
 *
 * 三条边界：
 * 1. 认不出的读数键一个都不写——多写一句就是替模型补了一个它没有的数；
 * 2. 一条读数都认不出就返回 `undefined`，调用方据此写具名缺口，不让模型猜；
 * 3. 阈值不在这里另存一份：`READINGS` 只登记「谁配谁」，数字仍来自账本。
 */
type ReadingSpec = Readonly<{ value: string; threshold?: string; zh: string; en: string; unit: string }>

const READINGS: readonly ReadingSpec[] = Object.freeze([
  { value: 'change2yBp', threshold: 'threshold2yBp', zh: '2 年期单日变动', en: '2-year daily change', unit: 'bp' },
  { value: 'change10yBp', threshold: 'threshold10yBp', zh: '10 年期单日变动', en: '10-year daily change', unit: 'bp' },
  { value: 'changeSpreadBp', threshold: 'thresholdSpreadBp', zh: '10Y−2Y 利差单日变动', en: '10Y-2Y spread daily change', unit: 'bp' },
  { value: 'changeReal10yBp', threshold: 'thresholdReal10yBp', zh: '10 年期实际利率单日变动', en: '10-year real rate daily change', unit: 'bp' },
  { value: 'change24hPp', threshold: 'thresholdPp', zh: '领先桶概率 24 小时变动', en: 'leading-bucket probability 24-hour change', unit: 'pp' },
  {
    value: 'expectationChange24hBp',
    threshold: 'thresholdExpectationBp',
    zh: '五桶合成隐含变动 24 小时的变动',
    en: 'implied policy change over 24 hours',
    unit: 'bp'
  },
  /**
   * 市场状态：急动与区间突破的读数（2026-12-07 用户要求「触发也要说明刚刚发生了什么」）。
   *
   * 阈值与读数成对写进 `values`（`returnPercent` / `thresholdPercent` / `observedPercent`），
   * 这里**只搬运**：账本没有阈值时那一行就只写读数，绝不从读数倒推一个阈值出来。
   * 判读变化（`reading-flip` / `reading-no-match`）没有数值读数，不进这张表——它用剧本名说，
   * 由第一段自己写（编一个数字比不写更坏）。
   */
  { value: 'returnPercent', threshold: 'thresholdPercent', zh: '15 分钟收益', en: '15-minute return', unit: '%' },
  { value: 'observedPercent', threshold: 'thresholdPercent', zh: '越界幅度', en: 'distance beyond the range', unit: '%' },
  /**
   * 情绪（寅虎）：**跳幅本身**是事实，阈值是规则参数，**不进正文**（Chief 2026-12-07）。
   * 所以这条不配阈值——`threshold` 缺席时那一行只写读数，渲染器不会补「触发阈值」。
   */
  { value: 'observedMove', zh: '恐惧贪婪指数跳幅', en: 'fear-and-greed move', unit: '点' }
])

/**
 * 账本里会出现、但**不进触发摘要**的读数键（推送那句要念到它们）。
 *
 * 与 `READINGS` 同住一处：读者名只能有一份，谁念这些键都从这里取。2026-12-14 真机漏的
 * `excessPercent` 就是没登记，推送只好印出键名。
 */
const EXTRA_READING_NAMES: readonly Readonly<{ key: string; zh: string; en: string }>[] = Object.freeze([
  { key: 'excessPercent', zh: '超出阈值', en: 'above the threshold' }
])

/**
 * 账本读数键 → 读者名（`returnPercent` → 「15 分钟收益」）。
 *
 * 三处共用这一张：触发摘要（`triggerBriefOf`）、推送那句（`composePushTriggerSentence`）、
 * 以及任何要念账本读数的服务侧出口。**查不到就返回 `undefined`**——宁可不念，
 * 也不把键名印给读者（2026-12-14 真机就是印了 `returnPercent`）。
 */
export function triggerReadingNameOf(key: string, language: 'zh-CN' | 'en-US'): string | undefined {
  for (const spec of READINGS) {
    if (spec.value === key) return language === 'zh-CN' ? spec.zh : spec.en
    if (spec.threshold !== undefined && spec.threshold === key) {
      // 阈值统一叫「阈值」，不逐条起名：读者要的是「这条线是多少」，不是每条线的自定义叫法。
      return language === 'zh-CN' ? '阈值' : 'Threshold'
    }
  }
  const extra = EXTRA_READING_NAMES.find(item => item.key === key)
  if (extra !== undefined) return language === 'zh-CN' ? extra.zh : extra.en
  const flag = FLAGS.find(item => item.key === key)
  return flag === undefined ? undefined : language === 'zh-CN' ? flag.zh : flag.en
}

/** 不配阈值的标志位：只在真的发生时才写一句，没发生就什么都不说（0 与「没写」不是一件事）。 */
const FLAGS = Object.freeze([
  { key: 'crossedZero', zh: '利差跨过 0', en: 'the spread crossed zero' },
  { key: 'leadingFlipped', zh: '领先桶翻转', en: 'the leading bucket flipped' },
  // 情绪跨档：账本记 1/0，0 与「没写」不是一件事，只在真跨了才印。
  { key: 'crossedBucket', zh: '情绪跨了一档', en: 'the sentiment band changed' }
] as const)

export type TriggerBriefEntry = Readonly<{
  ruleId: string
  severity: string
  observedAt: string
  window: Readonly<{ unit: string; amount: number; bucketMs?: number }>
  readings: readonly Readonly<{ label: string; value: string; unit: string; threshold?: string }>[]
  flags: readonly string[]
}>

/**
 * 账本证据 → 一份可渲染的触发摘要。`signals` 里两条规则（曲线与路径）各占一段；
 * 一条读数都不认识时返回 `undefined`（调用方写缺口）。
 */
export function triggerBriefOf(input: Readonly<{
  evidence: TriggerBriefEvidence | null | undefined
  language: 'zh-CN' | 'en-US'
}>): readonly TriggerBriefEntry[] | undefined {
  const evidence = input.evidence
  // 只有 `queued` 那一形带 signals；`skipped` 是被拒的那一次，不是这次运行。
  if (evidence === null || evidence === undefined || !('signals' in evidence)) return undefined
  const entries: TriggerBriefEntry[] = []
  for (const signal of evidence.signals) {
    const readings: TriggerBriefEntry['readings'][number][] = []
    for (const spec of READINGS) {
      const value = signal.values[spec.value]
      if (value === undefined) continue
      const threshold = spec.threshold === undefined ? undefined : signal.values[spec.threshold]
      readings.push({
        label: input.language === 'zh-CN' ? spec.zh : spec.en,
        value: String(value),
        unit: spec.unit,
        ...(threshold === undefined ? {} : { threshold: String(threshold) })
      })
    }
    const flags = FLAGS
      .filter(flag => signal.values[flag.key] !== undefined && signal.values[flag.key] !== 0)
      .map(flag => input.language === 'zh-CN' ? flag.zh : flag.en)
    if (readings.length === 0) continue
    entries.push({
      ruleId: signal.ruleId,
      severity: signal.severity,
      observedAt: signal.observedAt,
      // 机读窗口留在这里（`minute 15` / `buckets 1`），**渲染时**才写成人话——存结构、不存句子。
      // 桶还带自己的时长（`bucketMs`）：市场状态的一桶就是 15 分钟，读者要看到「15 分钟」而不是「1 桶」。
      window: {
        unit: signal.window.unit,
        amount: signal.window.amount,
        ...('bucketMs' in signal.window && typeof signal.window.bucketMs === 'number' ? { bucketMs: signal.window.bucketMs } : {})
      },
      readings,
      flags
    })
  }
  return entries.length === 0 ? undefined : entries
}

/**
 * 窗口写成读者话：`minute 15` → 「15 分钟」。机读单位一个都不许原样给模型看。
 *
 * 只认账本里真会出现的那几种单位；认不出的写「这一档」，**不猜、不编单位**。
 */
function windowText(window: Readonly<{ unit: string; amount: number; bucketMs?: number }>, zh: boolean): string {
  // 桶：一桶就是 `bucketMs` 那么长（市场状态是 15 分钟），读者要的是时长，不是「1 桶」。
  if (window.unit === 'buckets' || window.unit === 'bucket') {
    const totalMs = (window.bucketMs ?? 0) * window.amount
    if (totalMs > 0 && totalMs % 60_000 === 0) {
      const minutes = totalMs / 60_000
      return zh ? `${minutes} 分钟` : `${minutes} minutes`
    }
    return zh ? `${window.amount} 个时段` : `${window.amount} buckets`
  }
  const units: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
    minute: ['分钟', 'minute'], minutes: ['分钟', 'minute'], hour: ['小时', 'hour'], hours: ['小时', 'hour'],
    day: ['天', 'day'], days: ['天', 'day'], 'trading-days': ['个交易日', 'trading day'],
    week: ['周', 'week'], weeks: ['周', 'week']
  })
  const entry = units[window.unit]
  const singular = window.amount === 1
  if (entry === undefined) return zh ? '这一档' : 'this window'
  return zh ? `${window.amount} ${entry[0]}` : `${window.amount} ${entry[1]}${singular ? '' : 's'}`
}

/** 渲染成问题里的那一段：触发值、阈值、观测时刻各就各位，模型只许引用、不许重算。 */
export function triggerBriefLines(input: Readonly<{
  entries: readonly TriggerBriefEntry[]
  language: 'zh-CN' | 'en-US'
  /**
   * 规则 id → 读者名（表由产出这些 id 的那条线提供，这里不命名）。
   *
   * 缺名字就写「规则命中」——**绝不回落到 kebab id**：模型会照着抄进正文。
   */
  ruleName?: (ruleId: string) => string | undefined
  /** 观测时刻按读者时区格式化；不传就只留 `HH:mm`，裸 ISO 不许出现在题面里。 */
  clock?: (iso: string) => string
}>): readonly string[] {
  const zh = input.language === 'zh-CN'
  const lines: string[] = []
  for (const entry of input.entries) {
    const name = input.ruleName?.(entry.ruleId) ?? (zh ? '规则命中' : 'a rule fired')
    const clock = input.clock?.(entry.observedAt) ?? entry.observedAt.slice(11, 16)
    lines.push(`${name} · ${zh ? '观测' : 'observed'} ${clock} · ${zh ? '窗口' : 'window'} ${windowText(entry.window, zh)}`)
    for (const reading of entry.readings) {
      const threshold = reading.threshold === undefined
        ? (zh ? '（这次没有阈值读数）' : ' (no threshold recorded)')
        : (zh ? `，触发阈值 ${reading.threshold}${reading.unit}` : `, threshold ${reading.threshold}${reading.unit}`)
      lines.push(zh
        ? `  ${reading.label} ${reading.value}${reading.unit}${threshold}`
        : `  ${reading.label} ${reading.value}${reading.unit}${threshold}`)
    }
    for (const flag of entry.flags) lines.push(zh ? `  ${flag}` : `  ${flag}`)
  }
  return lines
}
