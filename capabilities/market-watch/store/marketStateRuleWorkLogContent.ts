import type { DatabaseSync } from 'node:sqlite'

/**
 * 殿上「子鼠 · 市场状态」规则触发那一行的**对象与摘要**（Chief 2026-12-11）。
 *
 * 原来这一行只有规则读者名（「BTC 突破近三日区间」）与一句带机器状态码的摘要，读者读不出
 * 「什么价位、动多少」。这里从**这一行自己的触发证据**里取读数：账本行的 `evidence_json.values`
 * 是产出那一刻写下的，不另取数、不倒推阈值。
 *
 * 四条边界：
 * 1. **只认子鼠的规则键**：别的模块返回 `undefined`，写点照旧走通用推导——不替别人的记录编内容；
 * 2. **读数缺席就返回 `undefined`**（判读变化那两条本来就没有数值），不编点位、不编百分比；
 * 3. **摘要里不出现机器状态码与阈值**：只写「现价、区间、越界幅度、动了多少」这些读者看得懂的数；
 * 4. **一条记录一个对象**：腿名 + 这一次的读数，不把五条腿拼成一句。
 */

export type MarketStateRuleContent = Readonly<{
  object: string
  summary: string
}>

/** 账本证据（`evidence_json` 解析后）的规范入参形状：纯判据只看这一份，不读库。 */
export type MarketStateRuleWorkLogEvidence = Readonly<Record<string, unknown>>

type Values = Readonly<Record<string, number>>

/** 腿名：规则的 id 后缀 → 读者看得懂的腿名。表外的一律不认（宁可回落通用推导）。 */
const LEG_NAMES: Readonly<Record<string, string>> = Object.freeze({
  btc: 'BTC',
  eth: 'ETH',
  nasdaq: '纳指',
  dxy: '美元',
  gold: '黄金'
})

/**
 * @param database 分析库（读 `mi_analysis_trigger_ledger.evidence_json`）
 * @param ledgerRowId 这一行自己的账本行 id（`detailRef.ledgerId`）
 * @param triggerRuleId 规则键（`signal.market-state.<ruleId>`）
 */
export function marketStateRuleWorkLogContent(
  database: DatabaseSync,
  ledgerRowId: string | null | undefined,
  triggerRuleId: string | null | undefined
): MarketStateRuleContent | undefined {
  if (typeof triggerRuleId !== 'string' || !triggerRuleId.startsWith('signal.market-state.')) return undefined
  if (typeof ledgerRowId !== 'string' || ledgerRowId === '') return undefined
  const evidence = evidenceOf(database, ledgerRowId)
  return marketStateRuleWorkLogContentOf({ triggerRuleId, evidence })
}

/**
 * W1 规则触发行的纯内容函数（规范入参：规则键 + 这一行自己的账本证据）。
 * 账本库表只由上面的薄读口负责；装配切 provider 时只需要把已解析的证据传进来。
 */
export function marketStateRuleWorkLogContentOf(input: Readonly<{
  triggerRuleId: string | null | undefined
  evidence: MarketStateRuleWorkLogEvidence | undefined
}>): MarketStateRuleContent | undefined {
  const { triggerRuleId, evidence } = input
  if (typeof triggerRuleId !== 'string' || !triggerRuleId.startsWith('signal.market-state.')) return undefined
  const ruleId = triggerRuleId.slice('signal.market-state.'.length)
  // 腿名在最后一段：`range-break-btc` → `btc`（规则族名本身也带连字符，不能按第一个 `-` 切）。
  const leg = LEG_NAMES[ruleId.slice(ruleId.lastIndexOf('-') + 1)]
  if (leg === undefined) return undefined
  if (evidence === undefined) return undefined
  const values = valuesOf(evidence)
  if (values === undefined) return undefined

  if (ruleId.startsWith('range-break-')) return rangeBreak(leg, values)
  if (ruleId.startsWith('sharp-move-')) return sharpMove(leg, values, minutesOf(evidence))
  return undefined
}

/** 规则键 → 腿名（BTC / ETH / 纳指…）；表外返回 `undefined`，调用方不画。 */
export function marketStateLegOf(triggerRuleId: string | null | undefined): string | undefined {
  if (typeof triggerRuleId !== 'string' || !triggerRuleId.startsWith('signal.market-state.')) return undefined
  const ruleId = triggerRuleId.slice('signal.market-state.'.length)
  return LEG_NAMES[ruleId.slice(ruleId.lastIndexOf('-') + 1)]
}

/** 区间突破：对象写哪一侧与越界幅度，摘要写现价与近三日区间两端。 */
function rangeBreak(leg: string, values: Values): MarketStateRuleContent | undefined {
  const close = values.close
  const high = values.rangeHigh
  const low = values.rangeLow
  const excess = firstFinite(values.excessPercent, Math.abs(values.observedPercent ?? Number.NaN))
  if (!Number.isFinite(close) || !Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(excess)) return undefined
  const above = close > high
  const side = above ? '上沿' : '下沿'
  const verb = above ? '升破' : '跌破'
  // 越界幅度写绝对值、不带符号：句子已经说了「跌破/升破」，再挂一个 + 会读成「涨了」。
  const distance = percent(Math.abs(excess)).replace('+', '')
  return Object.freeze({
    object: `${leg} · ${verb}近三日${side} ${distance}`,
    summary: `${leg} 现价 ${price(close)}，近三日区间 ${price(low)}–${price(high)}，这次比${side}${above ? '高' : '低'} ${distance}。`
  })
}

/** 急动：对象写窗口与幅度，摘要说快慢（不给阈值——那是内部尺子）。 */
function sharpMove(leg: string, values: Values, minutes: number | undefined): MarketStateRuleContent | undefined {
  const move = values.returnPercent
  if (!Number.isFinite(move)) return undefined
  const window = minutes === undefined ? '' : `${minutes} 分钟`
  return Object.freeze({
    object: `${leg} · ${window === '' ? '急动' : `${window} ${percent(move)}`}`,
    summary: `${leg} ${window === '' ? '刚刚' : `${window}内`}动了 ${percent(Math.abs(move))}，比平常快得多。`
  })
}

function evidenceOf(database: DatabaseSync, ledgerRowId: string): Record<string, unknown> | undefined {
  const row = database.prepare('select evidence_json from mi_analysis_trigger_ledger where id = ? limit 1').get(ledgerRowId) as Record<string, unknown> | undefined
  if (row === undefined || typeof row.evidence_json !== 'string' || row.evidence_json === '') return undefined
  try {
    const parsed: unknown = JSON.parse(row.evidence_json)
    return parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

function valuesOf(evidence: Record<string, unknown>): Values | undefined {
  const raw = evidence.values
  if (raw === null || typeof raw !== 'object') return undefined
  const values: Record<string, number> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'number' && Number.isFinite(value)) values[key] = value
  }
  return Object.keys(values).length === 0 ? undefined : Object.freeze(values)
}

/** 窗口：`{ amount × bucketMs }` 折成分钟；不是分钟整数就不写窗口，别四舍五入骗人。 */
function minutesOf(evidence: Record<string, unknown>): number | undefined {
  const window = evidence.window
  if (window === null || typeof window !== 'object') return undefined
  const { amount, bucketMs } = window as Record<string, unknown>
  if (typeof amount !== 'number' || typeof bucketMs !== 'number' || amount <= 0 || bucketMs <= 0) return undefined
  const minutes = (amount * bucketMs) / 60_000
  return Number.isInteger(minutes) ? minutes : undefined
}

function firstFinite(...candidates: readonly number[]): number {
  return candidates.find((value) => Number.isFinite(value)) ?? Number.NaN
}

/** 有符号百分比，一位小数：`-1.9%` / `+2.4%`。 */
function percent(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '-' : ''
  return `${sign}${Math.abs(value).toFixed(1)}%`
}

/** 价格：四位以上带千分位，小数点后按原值保留（不四舍五入成整数）。 */
function price(value: number): string {
  const [whole, fraction] = value.toString().split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fraction === undefined ? grouped : `${grouped}.${fraction}`
}
