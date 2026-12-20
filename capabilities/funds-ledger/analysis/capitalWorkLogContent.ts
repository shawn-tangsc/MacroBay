import { decideCapitalQuietDay } from './capitalQuietDay'
import { CAPITAL_SIGNAL_TRIGGER_PREFIX } from './capitalTriggerKeys'

/**
 * 殿上「未羊·资金面」那一行的内容：**一条记录一个指标**（用户 2026-12-11 定）。
 *
 * 补的是写侧：库里原来是 `title_params_json = {}` / `payload_json = {}`，殿上只剩一个打卡点，
 * 读者读不出「这只羊这一轮看了什么」。
 *
 * - `title_params_json.object`：指标名 + 数值一句话（如「稳定币 7 日净流 · -12.0 亿」）；
 * - `payload_json.summary`：≤2 行——先读数、再一句资金松紧。
 *
 * 指标**跟触发键走**（架构师 2026-12-11）：`stablecoin-daily-jump` 响的那行讲 1 日净流，
 * `stablecoin-flow-7d` 讲 7 日，`stablecoin-direction-flip` 讲 5 日累计——不能所有规则都写 7 日，
 * 否则三行写同一个对象，读者看不出这条规则为什么响。
 *
 * 金额按中文读法（亿 / 万亿），与产品签过的措辞一致（情报模块产品经理 2026-12-11）；
 * 资金松紧**复用平静日判据**（`decideCapitalQuietDay`：1 日 0.3%、7 日 1.0%），不另造一套阈值。
 * 只用这次运行快照里的事实，不另取数；取不到就如实写「这次没读到」，不编。
 */
export type CapitalWorkLogFact = Readonly<{ metric: string; value: number | null }>

export type CapitalWorkLogInput = Readonly<{
  /** 触发键（`signal.capital.<ruleId>`）：决定这条记录讲哪个窗口。 */
  triggerKey?: string | null
  facts: readonly CapitalWorkLogFact[]
}>

/** 指标的中文名：只覆盖资金面快照里真有的那几个，别的不猜。 */
const METRIC_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'change-1d-usd': '稳定币 1 日净流',
  'change-7d-usd': '稳定币 7 日净流',
  'change-30d-usd': '稳定币 30 日净流',
  'stablecoin-5d-usd': '稳定币 5 日累计',
  'etf-net-flow-3d-usd': 'ETF 3 日累计',
  'etf-net-flow-5d-usd': 'ETF 5 日累计',
  'etf-net-flow-20d-usd': 'ETF 20 日累计',
  'etf-net-flow-usd': 'ETF 净流',
  'current-usd': '稳定币总量'
})

/** 摘要第一行里那个窗口的短写法（总量已经写在前面，不重复「稳定币」）。 */
const WINDOW_SHORT: Readonly<Record<string, string>> = Object.freeze({
  'change-1d-usd': '1 日',
  'change-7d-usd': '7 日',
  'change-30d-usd': '30 日',
  'stablecoin-5d-usd': '5 日累计',
  'etf-net-flow-3d-usd': 'ETF 3 日',
  'etf-net-flow-5d-usd': 'ETF 5 日',
  'etf-net-flow-20d-usd': 'ETF 20 日',
  'etf-net-flow-usd': 'ETF'
})

/** 触发规则 → 主指标：这条规则为什么响，就讲哪个窗口。 */
const RULE_METRIC: Readonly<Record<string, string>> = Object.freeze({
  'stablecoin-daily-arrival': 'change-1d-usd',
  'stablecoin-daily-jump': 'change-1d-usd',
  'stablecoin-flow-7d': 'change-7d-usd',
  'stablecoin-direction-flip': 'stablecoin-5d-usd'
})

/** 触发键里推不出窗口时的顺序：先净流（这条线回答「钱在进还是出」），没有净流再看总量。 */
const FALLBACK_METRICS = Object.freeze(['change-7d-usd', 'change-1d-usd', 'stablecoin-5d-usd', 'etf-net-flow-3d-usd', 'etf-net-flow-usd', 'current-usd'])

export type CapitalWorkLogContent = Readonly<{
  titleParams: Readonly<Record<string, string>>
  payload: Readonly<{ summary: string }>
}>

export function capitalWorkLogContent(input: CapitalWorkLogInput): CapitalWorkLogContent {
  const read = (metric: string): number | null => {
    const fact = input.facts.find((entry) => entry.metric === metric && typeof entry.value === 'number')
    return fact === undefined || typeof fact.value !== 'number' ? null : fact.value
  }
  const ruleMetric = ruleMetricOf(input.triggerKey)
  const primary = ruleMetric !== undefined && read(ruleMetric) !== null
    ? ruleMetric
    : FALLBACK_METRICS.find((metric) => read(metric) !== null)
  if (primary === undefined) {
    return Object.freeze({
      titleParams: Object.freeze({ object: '资金面读数 · 这次没读到' }),
      payload: Object.freeze({ summary: '这次没有读到资金面读数，殿上只留这一条记录。' })
    })
  }
  const value = read(primary) as number
  const object = `${METRIC_NAMES[primary] ?? primary} · ${signedAmount(value)}`
  const total = read('current-usd')
  const window = WINDOW_SHORT[primary]
  const first = total === null || window === undefined
    ? `读数：${object}`
    : `读数：稳定币总量 ${magnitude(total)}，${window} ${signedAmount(value)}`
  return Object.freeze({
    titleParams: Object.freeze({ object }),
    payload: Object.freeze({ summary: `${first}\n资金面：${leanOf(input.facts, value)}` })
  })
}

/** `signal.capital.stablecoin-flow-7d` → `change-7d-usd`；别的模块/未知规则不猜。 */
function ruleMetricOf(triggerKey: string | null | undefined): string | undefined {
  if (typeof triggerKey !== 'string' || !triggerKey.startsWith(CAPITAL_SIGNAL_TRIGGER_PREFIX)) return undefined
  return RULE_METRIC[triggerKey.slice(CAPITAL_SIGNAL_TRIGGER_PREFIX.length)]
}

/** 资金松紧：**复用平静日判据**，不另造阈值（架构师 2026-12-11）。 */
function leanOf(facts: readonly CapitalWorkLogFact[], primary: number): string {
  const decided = decideCapitalQuietDay(facts.filter((fact) => typeof fact.value === 'number'))
  if (decided.state === 'quiet') return '平静（1 日与 7 日都在噪音带里）'
  const fallback = decided.state === 'active'
    // 哪条腿把今天叫成「不平静」，就按那条腿的符号说方向。
    ? (decided.reason === 'one-day'
      ? facts.find((fact) => fact.metric === 'change-1d-usd')?.value
      : facts.find((fact) => fact.metric === 'change-7d-usd')?.value)
    : undefined
  // 缺一条腿时用**这一行主指标的符号**说方向（它本来就是这条规则响的原因），不编另一次判定。
  const active = fallback ?? primary
  if (active === 0) return '基本持平'
  return active < 0 ? '在收紧（池子在缩）' : '在放松（池子在胀）'
}

/** 中文量级：万亿 / 亿 / 万。总量走万亿（2.82 万亿），净流走亿（-12.0 亿）。 */
function magnitude(usd: number): string {
  const abs = Math.abs(usd)
  if (abs >= 1_000_000_000_000) return `${(abs / 1_000_000_000_000).toFixed(2)} 万亿`
  if (abs >= 100_000_000) return `${(abs / 100_000_000).toFixed(1)} 亿`
  if (abs >= 10_000) return `${(abs / 10_000).toFixed(1)} 万`
  return String(abs)
}

/** 带符号的金额：方向由符号表（净流入/净流出），号只在这里加一次。 */
function signedAmount(usd: number): string {
  const sign = usd > 0 ? '+' : usd < 0 ? '-' : ''
  return `${sign}${magnitude(usd)}`
}
