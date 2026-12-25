/**
 * 辰龙 · 事件交易三个分析档的模型输出扩展（辰龙技术契约 §9.3）：只查形状与事实，不读措辞。
 *
 * 三个顶层扩展键按档各一个：`eventTradePlan` / `eventTradeCall` / `eventTradeReview`。
 * 分支模板、可交易标的、可选价位与读数由快照事实给（本文件定义唯一指标名）；模型只写判断、
 * 概率、置信度与条件引用，**不写**市场隐含概率、价格、时刻、状态、盈亏、Brier（代码冻结）。
 */
import type { AnalysisPromptSpec } from '@platform/ai/analysis-run/contracts/hooks'
import { EVENT_TRADE_SKILL_VERSION, type EventTradeProfile } from './eventTradeProfiles'

export const EVENT_TRADE_EXTENSION_KEYS = Object.freeze({
  plan: 'eventTradePlan',
  conclusion: 'eventTradeCall',
  review: 'eventTradeReview'
} as const)

/** 快照事实的指标名（三个分析档与快照构建器共用的唯一一份）。 */
export const EVENT_TRADE_SNAPSHOT_FACT_METRICS = Object.freeze({
  /** subject = 分支模板键，value = tone（high | mid | low）。 */
  branchTemplate: 'event-trade-branch-template',
  /** subject = 标的 id，value = 品种描述（crypto-spot / crypto-perp / us-equity）。 */
  eligibleInstrument: 'event-trade-eligible-instrument',
  /** subject = `<instrument>:<levelRef>`，value = 冻结快照解析出的价位。 */
  level: 'event-trade-level',
  /** subject = `capability:metric:subject` 读数引用。 */
  reading: 'event-trade-reading'
} as const)

/** 结构日预案的三条影响情景（没有方向分支）：波动放大 / 按常态 / 流动性冲击。 */
export const EVENT_TRADE_STRUCTURE_BRANCH_TEMPLATE: readonly EventTradeBranchTemplateEntry[] = Object.freeze([
  Object.freeze({ match: 'vol-up', tone: 'high' as const }),
  Object.freeze({ match: 'normal', tone: 'mid' as const }),
  Object.freeze({ match: 'liq-stress', tone: 'low' as const })
])

const TONES = ['high', 'mid', 'low'] as const
const ALLOCATIONS = ['less', 'normal', 'more'] as const
const CONFIDENCES = ['high', 'medium', 'low'] as const
const ACTIONS = ['buy', 'sell', 'no-op'] as const
const LEVEL_REFS = ['start-price', '24h-high', '24h-low', '7d-high', '7d-low'] as const

export type EventTradeBranchTemplateEntry = Readonly<{ match: string; tone: typeof TONES[number] }>

export type EventTradeShapeContext = Readonly<{
  kind: 'plan' | 'conclusion' | 'review'
  branchTemplate: readonly EventTradeBranchTemplateEntry[]
  eligibleInstruments: readonly string[]
  levelRefsByInstrument: Readonly<Record<string, readonly string[]>>
  availableReadings: readonly string[]
}>

type Defect = `shape:event-trade.${string}`

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hasExactKeys(value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean {
  const keys = Object.keys(value)
  return required.every(key => Object.prototype.hasOwnProperty.call(value, key))
    && keys.every(key => required.includes(key) || optional.includes(key))
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 2000
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string' && entry.trim().length > 0)
}

function isPositiveInteger(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 1440
}

function isWindowMinutes(value: unknown): boolean {
  return value === undefined || isPositiveInteger(value)
}

/** 条件形状（与 `@capabilities/event-trade` 的 `TradeCondition` 同一份语义）：判定在 event-trade，这里只查形状。 */
function isTradeCondition(
  value: unknown,
  instrument: string | undefined,
  ctx: EventTradeShapeContext
): boolean {
  if (!isRecord(value)) return false
  if (value.kind === 'price') {
    if (!hasExactKeys(value, ['kind', 'instrument', 'comparator', 'levelRef'], ['windowMinutes'])) return false
    if (typeof value.instrument !== 'string' || !ctx.eligibleInstruments.includes(value.instrument)) return false
    if (instrument !== undefined && value.instrument !== instrument) return false
    if (value.comparator !== 'above' && value.comparator !== 'below') return false
    if (typeof value.levelRef !== 'string' || !(LEVEL_REFS as readonly string[]).includes(value.levelRef)) return false
    if (!(ctx.levelRefsByInstrument[value.instrument] ?? []).includes(value.levelRef)) return false
    return isWindowMinutes(value.windowMinutes)
  }
  if (value.kind === 'reading-level') {
    if (!hasExactKeys(value, ['kind', 'reading', 'comparator', 'level'], ['windowMinutes'])) return false
    if (value.comparator !== 'above' && value.comparator !== 'below') return false
    if (typeof value.reading !== 'string' || !ctx.availableReadings.includes(value.reading)) return false
    return isFiniteNumber(value.level) && isWindowMinutes(value.windowMinutes)
  }
  if (value.kind === 'reading-change') {
    if (!hasExactKeys(value, ['kind', 'reading', 'comparator', 'delta'], ['windowMinutes'])) return false
    if (value.comparator !== 'above' && value.comparator !== 'below') return false
    if (typeof value.reading !== 'string' || !ctx.availableReadings.includes(value.reading)) return false
    return isFiniteNumber(value.delta) && isWindowMinutes(value.windowMinutes)
  }
  return false
}

function isStopList(value: unknown, instrument: string, ctx: EventTradeShapeContext): boolean {
  return Array.isArray(value) && value.length >= 1 && value.length <= 3
    && value.every(condition => isTradeCondition(condition, instrument, ctx))
}

function planCallsDefect(value: unknown, ctx: EventTradeShapeContext): Defect | undefined {
  if (!Array.isArray(value)) return 'shape:event-trade.plan-calls'
  const seen = new Set<string>()
  for (const call of value) {
    if (!isRecord(call) || !hasExactKeys(call, ['instrument', 'action', 'allocation', 'horizon', 'stop'], ['note'])) {
      return 'shape:event-trade.plan-call-fields'
    }
    if (typeof call.instrument !== 'string' || !ctx.eligibleInstruments.includes(call.instrument)) {
      return 'shape:event-trade.plan-call-instrument'
    }
    if (seen.has(call.instrument)) return 'shape:event-trade.plan-call-duplicate'
    seen.add(call.instrument)
    if (!(ACTIONS as readonly string[]).includes(String(call.action))) return 'shape:event-trade.plan-call-action'
    if (call.note !== undefined && !isText(call.note)) return 'shape:event-trade.plan-call-note'
    if (call.action === 'no-op') {
      if (call.allocation !== null || call.horizon !== null || !Array.isArray(call.stop) || call.stop.length !== 0) {
        return 'shape:event-trade.plan-call-no-op'
      }
      continue
    }
    if (!(ALLOCATIONS as readonly string[]).includes(String(call.allocation))) return 'shape:event-trade.plan-call-allocation'
    if (call.horizon !== '60m') return 'shape:event-trade.plan-call-horizon'
    if (!isStopList(call.stop, call.instrument, ctx)) return 'shape:event-trade.plan-call-stop'
  }
  return undefined
}

export function eventTradePlanDefect(value: unknown, ctx: EventTradeShapeContext): Defect | undefined {
  if (ctx.branchTemplate.length === 0) return 'shape:event-trade.branch-template-missing'
  if (!isRecord(value) || !hasExactKeys(value, ['schemaVersion', 'kind', 'branches'])) return 'shape:event-trade.plan-fields'
  if (value.schemaVersion !== 1 || value.kind !== 'plan') return 'shape:event-trade.plan-header'
  if (!Array.isArray(value.branches) || value.branches.length < 2 || value.branches.length > 4) {
    return 'shape:event-trade.plan-branch-count'
  }
  const template = new Map(ctx.branchTemplate.map(entry => [entry.match, entry.tone]))
  const seen = new Set<string>()
  let highlighted = 0
  let probabilitySum = 0
  for (const branch of value.branches) {
    if (!isRecord(branch) || !hasExactKeys(branch, ['id', 'match', 'label', 'condition', 'tone', 'primary', 'base', 'probability', 'calls'])) {
      return 'shape:event-trade.plan-branch-fields'
    }
    if (typeof branch.match !== 'string' || !template.has(branch.match)) return 'shape:event-trade.plan-branch-match'
    if (branch.id !== branch.match) return 'shape:event-trade.plan-branch-id'
    if (seen.has(branch.match)) return 'shape:event-trade.plan-branch-duplicate'
    seen.add(branch.match)
    if (branch.tone !== template.get(branch.match)) return 'shape:event-trade.plan-branch-tone'
    if (!isText(branch.label) || !isText(branch.condition)) return 'shape:event-trade.plan-branch-text'
    if (typeof branch.primary !== 'boolean' || typeof branch.base !== 'boolean') return 'shape:event-trade.plan-branch-flags'
    if (branch.primary || branch.base) highlighted += 1
    if (typeof branch.probability !== 'number' || !Number.isInteger(branch.probability) || branch.probability < 0 || branch.probability > 100) {
      return 'shape:event-trade.plan-branch-probability'
    }
    probabilitySum += branch.probability
    const callsDefect = planCallsDefect(branch.calls, ctx)
    if (callsDefect !== undefined) return callsDefect
  }
  if (seen.size !== template.size) return 'shape:event-trade.plan-branch-coverage'
  if (highlighted !== 1) return 'shape:event-trade.plan-branch-highlight'
  if (probabilitySum < 98 || probabilitySum > 102) return 'shape:event-trade.plan-probability-sum'
  return undefined
}

function callDefect(call: unknown, ctx: EventTradeShapeContext, seen: Set<string>): Defect | undefined {
  if (!isRecord(call) || !hasExactKeys(call, [
    'instrument', 'action', 'allocation', 'horizon', 'stop', 'directionProbability',
    'directionProbabilityBasis', 'confidence', 'confidenceBasis', 'basis', 'evidenceRefIds'
  ])) return 'shape:event-trade.call-fields'
  if (typeof call.instrument !== 'string' || !ctx.eligibleInstruments.includes(call.instrument)) {
    return 'shape:event-trade.call-instrument'
  }
  if (seen.has(call.instrument)) return 'shape:event-trade.call-duplicate'
  seen.add(call.instrument)
  if (call.action !== 'buy' && call.action !== 'sell') return 'shape:event-trade.call-action'
  if (!(ALLOCATIONS as readonly string[]).includes(String(call.allocation))) return 'shape:event-trade.call-allocation'
  if (call.horizon !== '60m') return 'shape:event-trade.call-horizon'
  if (!isStopList(call.stop, call.instrument, ctx)) return 'shape:event-trade.call-stop'
  if (!isFiniteNumber(call.directionProbability) || call.directionProbability < 0 || call.directionProbability > 100
    || (call.directionProbability > 0 && call.directionProbability < 1)) {
    return 'shape:event-trade.call-direction-probability'
  }
  if (!isText(call.directionProbabilityBasis)) return 'shape:event-trade.call-direction-probability-basis'
  if (!(CONFIDENCES as readonly string[]).includes(String(call.confidence))) return 'shape:event-trade.call-confidence'
  if (!isText(call.confidenceBasis)) return 'shape:event-trade.call-confidence-basis'
  if (!isText(call.basis)) return 'shape:event-trade.call-basis'
  if (!isStringList(call.evidenceRefIds) || call.evidenceRefIds.length === 0) return 'shape:event-trade.call-evidence-refs'
  return undefined
}

export function eventTradeCallDefect(value: unknown, ctx: EventTradeShapeContext): Defect | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['schemaVersion', 'kind', 'verdict', 'why', 'evidenceRefIds'], ['calls', 'waitFor', 'whatWouldChangeIt'])) {
    return 'shape:event-trade.call-contract-fields'
  }
  if (value.schemaVersion !== 1 || value.kind !== 'conclusion') return 'shape:event-trade.call-header'
  if (value.verdict !== 'act' && value.verdict !== 'pass' && value.verdict !== 'wait') return 'shape:event-trade.call-verdict'
  if (!isText(value.why)) return 'shape:event-trade.call-why'
  if (!isStringList(value.evidenceRefIds) || value.evidenceRefIds.length === 0) return 'shape:event-trade.call-evidence-refs'
  if (value.whatWouldChangeIt !== undefined && !isText(value.whatWouldChangeIt)) return 'shape:event-trade.call-what-would-change-it'
  if (value.verdict === 'pass') {
    if (value.calls !== undefined) return 'shape:event-trade.call-pass-calls'
    if (value.waitFor !== undefined) return 'shape:event-trade.call-pass-wait-for'
    return undefined
  }
  if (ctx.eligibleInstruments.length === 0) return 'shape:event-trade.eligible-instruments-missing'
  if (!Array.isArray(value.calls) || value.calls.length === 0) return 'shape:event-trade.call-calls-required'
  const seen = new Set<string>()
  for (const call of value.calls) {
    const defect = callDefect(call, ctx, seen)
    if (defect !== undefined) return defect
  }
  if (value.verdict === 'wait') {
    if (!Array.isArray(value.waitFor) || value.waitFor.length < 1 || value.waitFor.length > 3) return 'shape:event-trade.call-wait-for'
    if (!value.waitFor.every((condition: unknown) => isTradeCondition(condition, undefined, ctx))) return 'shape:event-trade.call-wait-for-shape'
  } else if (value.waitFor !== undefined) {
    return 'shape:event-trade.call-wait-for-unexpected'
  }
  return undefined
}

export function eventTradeReviewDefect(value: unknown): Defect | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['schemaVersion', 'kind', 'correctness', 'lesson'])) {
    return 'shape:event-trade.review-fields'
  }
  if (value.schemaVersion !== 1 || value.kind !== 'review') return 'shape:event-trade.review-header'
  if (!isText(value.correctness) || !isText(value.lesson)) return 'shape:event-trade.review-text'
  return undefined
}

export function eventTradeExtensionDefect(
  record: Record<string, unknown>,
  kind: EventTradeShapeContext['kind'],
  ctx: EventTradeShapeContext
): Defect | undefined {
  const key = kind === 'plan' ? EVENT_TRADE_EXTENSION_KEYS.plan
    : kind === 'conclusion' ? EVENT_TRADE_EXTENSION_KEYS.conclusion
      : EVENT_TRADE_EXTENSION_KEYS.review
  const value = record[key]
  if (kind === 'plan') return eventTradePlanDefect(value, ctx)
  if (kind === 'conclusion') return eventTradeCallDefect(value, ctx)
  return eventTradeReviewDefect(value)
}

/** 扩展段里的证据引用（写入前换回真实 id；再与快照证据集核对）。 */
export function eventTradeExtensionEvidenceRefs(value: unknown): readonly string[] {
  if (!isRecord(value)) return []
  const refs: string[] = []
  if (isStringList(value.evidenceRefIds)) refs.push(...value.evidenceRefIds)
  if (Array.isArray(value.calls)) {
    for (const call of value.calls) {
      if (isRecord(call) && isStringList(call.evidenceRefIds)) refs.push(...call.evidenceRefIds)
    }
  }
  return refs
}

/**
 * 扩写题面里的格式与行为约束（用户 2026-12-09 原则：行为约束进 prompt，不进校验）。
 * 平台骨架仍会附公共字段 JSON；这里把扩展键的形状说全，并声明公共字段照常填。
 */
export function eventTradeSystemRules(profile: EventTradeProfile, options?: Readonly<{ structure?: boolean }>): readonly string[] {
  const extensionKey = profile.kind === 'plan' ? EVENT_TRADE_EXTENSION_KEYS.plan
    : profile.kind === 'conclusion' ? EVENT_TRADE_EXTENSION_KEYS.conclusion
      : EVENT_TRADE_EXTENSION_KEYS.review
  const common = [
    `本次运行是【事件交易】的 ${profile.kind === 'plan' ? '发布前预案' : profile.kind === 'conclusion' ? '发布后结论' : '到期复盘'}档（profile ${profile.id}）。顶层除公共字段外，还必须带扩展键 \`${extensionKey}\`（schemaVersion: 1, kind: "${profile.kind}"）；不写这个键整份输出不合形状。`,
    '公共字段照常填：conclusion.summary 一句话说清本次交易判断，knownFacts / supportingEvidence / counterEvidence 引用输入里的证据；无内容的段写 []；本次没有方向题，directions 可省略或写 []，scenarios 写 []。evidenceRefs 至少写一条本次快照里有的句柄。',
    '只引输入 facts / evidence 给出的短句柄（f1、e1 等）；每条 evidenceRefIds 必须落在本次快照的证据集合内。',
    '模型不写市场隐含概率（marketImplied 或任何盘口概率/共识字段）、开仓价、平仓价、盈亏、记录 id、快照哈希、状态、Brier、事件时刻或到期时刻——这些由代码从冻结快照与同源价算。不给目标价、止盈价、收益承诺、仓位百分比、下单动作；不写价位数字、不写绝对时刻。',
    '止损与等待条件用 TradeCondition：price 条件只写 levelRef（从输入给出的可选价位档位里选，不能写价位数字）；reading-level / reading-change 的 reading 从输入给出的可选读数里选；level / delta 是决策阈值，可以写数字；条件可带 windowMinutes（正整数）。'
  ]
  if (options?.structure === true && profile.kind === 'plan') {
    return [
      `本次运行是【结构日】相位预案档（profile ${profile.id}）：按「事件 × 相位 × 影响面」写，不是宏观发布数据，也不是买卖判断。顶层除公共字段外，必须带扩展键 \`${extensionKey}\`（schemaVersion: 1, kind: "plan"）；不写这个键整份输出不合形状。`,
      '公共字段照常填：conclusion.summary 一句话说清这个相位窗口的主要影响；knownFacts / supportingEvidence / counterEvidence 引用输入里的证据；无内容写 []；directions 写 []、scenarios 写 []；evidenceRefs 至少写一条本次快照里有的句柄。',
      '只写事件、相位与影响面：受影响标的（只用输入给出的美股池标的，不写 BTC/ETH 的直接方向）、波动 / 成交 / 流动性 / 被动资金逐项预期、窗口里看什么、失效条件、数据缺口。不写方向判断；不给目标价、止盈止损、仓位或下单动作，所有分支的 calls 必须写 []。',
      '`eventTradePlan` 形状：{"schemaVersion":1,"kind":"plan","branches":[{"id":"分支模板键","match":"分支模板键","label":"分支名","condition":"条件人话","tone":"high|mid|low","primary":true|false,"base":true|false,"probability":0-100整数,"calls":[]}]}。branches 2–4 条、逐一覆盖输入给出的分支模板（match 集合一一对应，不增不减不重复；id 与 match 相同），tone 照抄模板。label 写这条影响情景的人话名（如「波动放大」「流动性冲击」），condition 写它在窗口里出现的条件；probability 是模型情景概率，0–100 整数、各支合计 100（误差 ±2）。恰有一条分支的 primary 或 base 为 true（基准情景，模型自标）。',
      '只按输入 facts 写；输入没给的数字、名单、成交或点差写进数据缺口，不许自己造。'
    ]
  }
  if (options?.structure === true && profile.kind === 'conclusion') {
    return [
      `本次运行是【结构日】相位复盘档（profile ${profile.id}）：相位窗口已经走完，按「事件 × 相位 × 影响面」复盘窗口里发生了什么、机制是否兑现，不是买卖判断。顶层除公共字段外，必须带扩展键 \`${extensionKey}\`（schemaVersion: 1, kind: "conclusion"）；不写这个键整份输出不合形状。`,
      '公共字段照常填：conclusion.summary 一句话说清这个相位窗口的实际影响；knownFacts / supportingEvidence / counterEvidence 引用输入里的证据；无内容写 []；directions 写 []、scenarios 写 []；evidenceRefs 至少写一条本次快照里有的句柄。',
      '只写事件、相位与实际影响面：受影响标的只用输入给出的美股池标的，写窗口里的成交 / 波动 / 流动性 / 被动资金变化、与预案预期的差异、数据缺口。不写方向判断；不产生买卖动作。',
      '`eventTradeCall` 形状：{"schemaVersion":1,"kind":"conclusion","verdict":"pass","why":"人话复盘","evidenceRefIds":["e1"]}。verdict 固定写 pass；不写 calls、不写 waitFor；whatWouldChangeIt 可写复盘里仍需观察的条件。',
      '只按输入 facts 写；输入没给的结果、数字、名单、成交或点差写进数据缺口，不许自己造。'
    ]
  }
  if (profile.kind === 'plan') {
    return [
      ...common,
      '本档用于日程事件发布前的预案，且会随时间持续刷新：同一事件可多次出预案，新结果覆盖为最新一份；不论事件已有具体时刻还是只有日期（待排时刻），都先按现有信息给出当前这份预案。突发高影响事件没有预案、不走本档（突发确认即结论）。',
      '`eventTradePlan` 形状：{"schemaVersion":1,"kind":"plan","branches":[{"id":"分支模板键","match":"分支模板键","label":"分支名","condition":"条件人话","tone":"high|mid|low","primary":true|false,"base":true|false,"probability":0-100整数,"calls":[]}]}。branches 2–4 条、逐一覆盖输入给出的分支模板（match 集合一一对应，不增不减不重复；id 与 match 相同），tone 照抄模板。label 写这张分支的人话名（如「高于预期」「加息 25bp」），condition 写条件（如「≥ +0.2pp」）。probability 是模型情景概率，0–100 整数、各支合计 100（误差 ±2）。恰有一条分支的 primary 或 base 为 true（高亮基准支，模型自标，不能两条都高亮）。',
      '每支的 calls 写这一支下每只受影响标的的动作：只写输入「本次可交易标的」里的标的，每只至多一条；action 只取 buy / sell / no-op；no-op 时 allocation 与 horizon 写 null、stop 写 []；非 no-op 时 allocation 取 less / normal / more、horizon 写 "60m"、stop 写 1–3 条 TradeCondition。不操作 / 等定价的分支把 calls 写成 []。',
      '预案不是预测：不猜公布值、不提前指向某一方向；分支互斥且覆盖全部结果由你的 label / condition 写清（代码不读句子，只按模板与形状校验）。只给有依据的标的写动作，没依据的标的不写（那只标的不判断）。'
    ]
  }
  if (profile.kind === 'conclusion') {
    return [
      ...common,
      '结论档必须一次答清下面五问，逐问落到对应字段，不能省略、不能只给方向不写依据：',
      '① 新信息是什么：这次事件 / 数据相对共识或市场定价，意外在哪里？引本次快照的哪几条依据 → 写进 `why`，并在事件级 `evidenceRefIds` 与 `why` 引用的依据里给出本次快照证据。没有可比共识或市场定价就写明缺这一项，不硬编。',
      '② 传导到谁：哪些池内标的受到实质影响、方向是什么、凭什么是传导？每只有依据的标的单独判断 → 每只进一条 call，`basis` 写清传导与方向；没依据的标的不要硬写，`pass` 时在 `why` 写明。',
      '③ 市场已经定价了多少：盘口概率 / 市场隐含、事件前价格与波动、已经走了多少、还剩多少空间 → 在 `why` 或每条 call 的 `basis` 里引用本次快照的读数；快照没有的读数写缺口，不许自己造数。`marketImplied` 由代码从快照冻结，你不写。',
      '④ 去还是留：整体 `verdict` 只取 `act`（做）/ `wait`（等确认）/ `pass`（不做）三选一，必须作答、不许回避。`act` / `wait` 时每条 call 必须写齐 `instrument`（只有输入「本次可交易标的」内的标的才可写，每只至多一条）、`action`（buy / sell）、`allocation`（less / normal / more）、`horizon`（"60m"）、`stop`（1–3 条可计算 TradeCondition）、`directionProbability`（0–100 的方向概率）、`directionProbabilityBasis`、`confidence`（high / medium / low）、`confidenceBasis`、`basis`、`evidenceRefIds`（至少一条本次快照证据）；`wait` 还必须写 1–3 条可计算 `waitFor` 与预写 `calls`；`pass` 不写 `calls`、也不写 `waitFor`，在 `why` 写清为什么不做、缺什么。',
      '⑤ 什么情况下判断会被推翻：具体读数 / 条件写进 `whatWouldChangeIt`（不写「注意风险」这类空话）；若输入给出了现有未过期建议，说明结论与它是否冲突；输入没有给就写「没有可比现有建议」，不许编。',
      '去留只按事件与证据判断：执行条件（同源价缺、美股休市 / 时段未知 / 窗口跨休市、池外标的等）由代码另行判定并记「判断要做、执行不了」+ 原因，不要因为这些条件把 `act` 改写成 `pass`；同样，产品范围内的事件都要求你作答，信息不足也写 `pass` 并在 `why` 说明缺什么，不能不出结论。',
      '`eventTradeCall` 形状：{"schemaVersion":1,"kind":"conclusion","verdict":"act|pass|wait","waitFor":[],"calls":[],"why":"人话依据","evidenceRefIds":["e1"],"whatWouldChangeIt":"可选"}。verdict 只取 act / pass / wait：pass（不做）时不写 calls、不写 waitFor；act / wait 时 calls 至少一条，只写输入「本次可交易标的」内的标的、每只至多一条，action 只取 buy / sell、allocation 取 less / normal / more、horizon 写 "60m"、stop 写 1–3 条 TradeCondition；wait 还必须写 1–3 条 waitFor。',
      '每条 call 必须写：directionProbability（0–100 的有限数，该标的窗口内方向对的概率）、directionProbabilityBasis（非空，挂 evidence 引用）、confidence（high / medium / low）、confidenceBasis（非空）、basis（人话依据）、evidenceRefIds（至少一条本次快照句柄）。概率与置信度是两件事，各自写依据。',
      '日程事件有发布前预案时，act 的动作 / 投入 / 窗口 / 止损以输入给出的「命中分支预案」为准（止损必须来自预案）；突发或没有预案时按输入事实写。没有可交易标的就不要 act。',
      '证据引用对不上本次快照会被回问一次；照实写、照实引即可，不要为了凑引用编数。'
    ]
  }
  return [
    ...common,
    '`eventTradeReview` 形状：{"schemaVersion":1,"kind":"review","correctness":"依据对错","lesson":"不足与下次"}。correctness 写依据对在哪 / 错在哪（指向当时的依据与窗口结果）；lesson 写不足与下次。只写这两段复盘文字，不改写原判断、不重算盈亏 / 结果 / 止损是否触发（那些由代码冻结）。'
  ]
}

export function eventTradePrompt(profile: EventTradeProfile, options?: Readonly<{ structure?: boolean }>): AnalysisPromptSpec {
  return Object.freeze({
    profileId: profile.id,
    promptVersion: profile.promptVersion,
    skillVersion: EVENT_TRADE_SKILL_VERSION,
    outputSchemaVersion: 3,
    systemRules: Object.freeze(eventTradeSystemRules(profile, options)),
    sections: Object.freeze([
      Object.freeze({ id: 'stage', text: `事件交易档：${profile.id}（${profile.kind}${options?.structure === true
        ? profile.kind === 'plan' ? ' · 结构日相位预案' : profile.kind === 'conclusion' ? ' · 结构日相位复盘' : ' · 结构日'
        : ''}）` })
    ])
  })
}
