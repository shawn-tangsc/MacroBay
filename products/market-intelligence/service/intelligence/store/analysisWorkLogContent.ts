/**
 * 殿上「戌狗 · 永续持仓与资金费率」那一行的内容：**一条记录一个对象 + 一句话**。
 *
 * 补的是写侧（Chief 2026-12-11）：库里 `title_params_json` / `payload_json` 原来是空 `{}`，
 * 殿上只剩一个打卡点。对象从**这一次运行自己的读数**取（币种 + 关键数值），摘要给两行：
 * 先读数说明了什么，再一句能做的事。分工照资本线那支：写点层是十二生肖共用的，只有本线知道
 * 「BTC 永续 · 费率 +0.0075%」该怎么念，所以内容由本线给。
 *
 * 三条边界：
 * 1. **只用这一次运行的读数**，不另取数、不引上一次；
 * 2. 取不到就写「这次没读到」，不编 0、不猜方向；
 * 3. 费率按 4 位有效数字（`-0.000422` 这类不能印成 `0`），真 0 才写 0。
 */

export const ANALYSIS_WORK_LOG_OBJECT_UNAVAILABLE = '永续持仓读数 · 这次没读到'

export type AnalysisWorkLogReading = Readonly<{
  metric: string
  value: number | string | null
  subject?: string | null
}>

export type AnalysisWorkLogInput = Readonly<{
  moduleId?: string | null
  /** 本次运行的触发键：靠它分辨「费率反转 / 费率」「强平嫌疑 / 持仓」这两对事件词。 */
  triggerKey?: string | null
  /** 运行结论里的那两句；没有就不拼。 */
  conclusion?: Readonly<{ summary?: string | null; suggested?: string | null; avoid?: string | null }>
  readings: readonly AnalysisWorkLogReading[]
}>

export type AnalysisWorkLogContent = Readonly<{
  titleParams: Readonly<Record<string, string>>
  payload: Readonly<Record<string, string>>
}>

export function analysisWorkLogContent(input: AnalysisWorkLogInput): AnalysisWorkLogContent {
  const moduleId = input.moduleId ?? null
  if (moduleId === 'funding-rate') return fundingContent(input)
  if (moduleId === 'open-interest') return openInterestContent(input)
  return {
    titleParams: Object.freeze({ object: ANALYSIS_WORK_LOG_OBJECT_UNAVAILABLE }),
    payload: Object.freeze({ summary: '这次没有读到持仓或费率读数，殿上只留这一条记录。' })
  }
}

/** 费率：对象是「币种 永续 · 费率 ±x.xxxx%」；摘要先答谁付谁，再给一句结论或动作。 */
function fundingContent(input: AnalysisWorkLogInput): AnalysisWorkLogContent {
  const latest = latestReading(input.readings, 'funding-rate-percent')
  if (latest === undefined) return unavailable('这次没有读到资金费率读数。')
  const rate = Number(latest.value)
  if (!Number.isFinite(rate)) return unavailable('这次没有读到资金费率读数。')
  const asset = assetOf(latest.subject)
  // 事件词闭集（产品经理 2026-12-11）：反转是**事件名**，不是「费率」换个说法——少了它读者读不出「反了」。
  const flipped = (input.triggerKey ?? '').includes('funding-sign-flip')
  // 对象里必须带「永续」（产品经理 2026-12-11 更正）：模板外层是「合约赌坊 · {object}」「针对「{object}」…」，
  // 没有「永续」，对象里不写就分不清永续与交割。
  const object = `${asset} 永续 · ${flipped ? '费率反转' : '费率'} ${signedPercent(rate)}`
  const first = rate > 0 ? '正费率：多头付给空头' : rate < 0 ? '负费率：空头付给多头' : '费率为 0：两边都不付'
  return compose({ object, first, conclusion: input.conclusion, verifyAt: '驾驶舱「成本」段' })
}

/** 持仓：对象是「币种 永续 · 持仓 X 亿美元（±x.x%）」；摘要先答在加还是在减。 */
function openInterestContent(input: AnalysisWorkLogInput): AnalysisWorkLogContent {
  const notional = latestReading(input.readings, 'open-interest-notional-usd')
  const change = latestReading(input.readings, 'open-interest-change-24h-pct')
  if (notional === undefined && change === undefined) return unavailable('这次没有读到持仓读数。')
  const asset = assetOf((notional ?? change)?.subject)
  const pieces: string[] = []
  if (notional !== undefined && Number.isFinite(Number(notional.value))) pieces.push(hundredMillion(Number(notional.value)))
  if (change !== undefined && Number.isFinite(Number(change.value))) pieces.push(`${signedPercent(Number(change.value))}`)
  // 强平嫌疑是事件名、持仓是读数：同一模块两种对象，按本次运行的规则键分辨。
  const liquidation = (input.triggerKey ?? '').includes('liquidation-proxy')
  const object = liquidation
    ? `${asset} 永续 · 强平嫌疑 ${change === undefined ? '' : signedPercent(Number(change.value))}`.trim()
    : `${asset} 永续 · 持仓 ${pieces.join(' ')}`.trim()
  const changeValue = change === undefined ? undefined : Number(change.value)
  const first = changeValue === undefined || !Number.isFinite(changeValue)
    ? '24 小时变化这次没读到'
    : changeValue > 0 ? '24 小时持仓在加' : changeValue < 0 ? '24 小时持仓在减' : '24 小时持仓基本没变'
  return compose({ object, first, conclusion: input.conclusion, verifyAt: '驾驶舱「持仓」段' })
}

/** 摘要最多两行：第一行读数结论，第二行结论句或动作；都取不到就写「本次无内容」。 */
function compose(input: Readonly<{
  object: string
  first: string
  conclusion?: AnalysisWorkLogInput['conclusion']
  /** 读者自己核对的入口（产品经理 2026-12-11：第二行只写「可去哪核对」，不写建议）。 */
  verifyAt?: string
}>): AnalysisWorkLogContent {
  const lines = [input.first]
  const second = input.verifyAt === undefined
    ? sentenceOf(input.conclusion?.summary)
    : `可去${input.verifyAt}核对`
  if (second !== undefined) lines.push(second)
  return Object.freeze({
    titleParams: Object.freeze({ object: input.object }),
    payload: Object.freeze({ summary: lines.slice(0, 2).join('；') })
  })
}

function unavailable(summary: string): AnalysisWorkLogContent {
  return Object.freeze({
    titleParams: Object.freeze({ object: ANALYSIS_WORK_LOG_OBJECT_UNAVAILABLE }),
    payload: Object.freeze({ summary })
  })
}

function latestReading(readings: readonly AnalysisWorkLogReading[], metric: string): AnalysisWorkLogReading | undefined {
  // 同族多条（BTC/ETH）时取第一条：写侧一条记录只讲一个对象，另一条在自己的运行里写。
  return readings.find((reading) => reading.metric === metric && reading.value !== null && reading.value !== undefined)
}

function assetOf(subject: string | null | undefined): string {
  const text = typeof subject === 'string' ? subject.trim().toUpperCase() : ''
  return text === 'BTC' || text === 'ETH' ? text : 'BTC'
}

/** 费率这类小数按 4 位有效数字（`-0.000422` 不许印成 0）；整数不拖小数。 */
function signedPercent(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '-' : ''
  return `${sign}${significant(Math.abs(value), 4)}%`
}

function significant(value: number, digits: number): string {
  if (value === 0) return '0'
  const exponent = Math.floor(Math.log10(value))
  const decimals = Math.min(8, Math.max(0, digits - 1 - exponent))
  return String(Number(value.toFixed(decimals)))
}

function hundredMillion(usd: number): string {
  const value = usd / 100_000_000
  return `${value.toFixed(1)} 亿美元`
}

function sentenceOf(text: string | null | undefined): string | undefined {
  const trimmed = typeof text === 'string' ? text.trim() : ''
  return trimmed === '' ? undefined : trimmed
}
