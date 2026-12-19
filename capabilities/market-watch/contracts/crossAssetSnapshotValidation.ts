import {
  crossAssetContractPolicy,
  type CrossAssetReading
} from './crossAssetObservationContracts'

/**
 * 快照校验的零件：形状、字段集、时刻、指标、判读、最后收盘。从 `crossAssetObservationContracts.ts`
 * 搬出来只为控体积（门禁 500 行），**行为与导出面一字未改**；`parseCrossAssetSnapshot` 仍在原文件导出。
 *
 * 为什么这些还是独立函数而不是内联：它们的判据被多处共用（输入校验、快照校验、判读与兜底描述），
 * 内联会让同一规则出现第二份。
 */

export function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false
  return Object.getOwnPropertySymbols(value).length === 0 &&
    Object.getOwnPropertyNames(value).every(key => 'value' in Object.getOwnPropertyDescriptor(value, key)!)
}

export function exact(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  return record(value) && Object.getOwnPropertyNames(value).length === fields.length && fields.every(field => Object.hasOwn(value, field))
}
export function utc(value: unknown): value is string {
  return typeof value === 'string' && crossAssetContractPolicy.canonicalUtcPattern.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}
export function metric(value: unknown, correlation = false): boolean {
  if (!record(value)) return false
  const extras = correlation ? ['sampleCount', 'expectedCount'] : []
  if (correlation && (!Number.isSafeInteger(value.sampleCount) || (value.sampleCount as number) < 0 ||
    (value.sampleCount as number) > crossAssetContractPolicy.expectedPairs || value.expectedCount !== crossAssetContractPolicy.expectedPairs)) return false
  // `atMs` 是**可选**的：只有 `closedReturns` 那几格带它，`relativeReturns` 与可用的相关性都不带。
  // `exact()` 数属性个数，所以字段表要按有没有这个键分别给——写成固定字段就把它变成了必填
  // （2026-11-11 事故：服务真产出的快照被自己拒在 `keys`）。
  const metricFields = value.atMs === undefined ? ['state', 'value', ...extras] : ['state', 'value', 'atMs', ...extras]
  /**
   * 第三态 `closed`（架构师 2026-12-13 签）：场次判定的休市，**带值、`atMs` 必填且规范 UTC**。
   * `available` 的 `atMs` 仍可选；`unavailable` 一个字段都不多。
   */
  if (value.state === 'closed') {
    return exact(value, ['state', 'value', 'atMs', ...extras]) && typeof value.value === 'number' && Number.isFinite(value.value) &&
      utc(value.atMs) && !correlation
  }
  return value.state === 'available' ? exact(value, metricFields) && typeof value.value === 'number' && Number.isFinite(value.value) &&
    (value.atMs === undefined || (typeof value.atMs === 'string' && crossAssetContractPolicy.canonicalUtcPattern.test(value.atMs) && Number.isFinite(Date.parse(value.atMs)))) &&
    (!correlation || (Math.abs(value.value) <= 1 && (value.sampleCount as number) >= crossAssetContractPolicy.minimumPairs)) : value.state === 'unavailable' && exact(value, ['state', 'reason', ...extras]) &&
      typeof value.reason === 'string' && crossAssetContractPolicy.reasons.includes(value.reason)
}
/**
 * The reading's own validator: every id has to come from the policy above, every number has to be a real
 * number, and the refutation list may not exceed the bound the renderer phrases.
 */
/** 四条腿的形状（顺序、id、方向、有限数值）：判读与兜底描述共用同一份校验。 */
export function legs(value: unknown): boolean {
  const policy = crossAssetContractPolicy
  return Array.isArray(value) && value.length === policy.readingLegs.length &&
    value.every((leg, index) => record(leg) && exact(leg, ['leg', 'direction', 'returnPercent']) &&
      leg.leg === policy.readingLegs[index] && typeof leg.direction === 'string' && policy.readingDirections.includes(leg.direction as never) &&
      typeof leg.returnPercent === 'number' && Number.isFinite(leg.returnPercent))
}

export function reading(value: unknown, range: string): value is CrossAssetReading {
  const policy = crossAssetContractPolicy
  if (!record(value) || typeof value.state !== 'string') return false
  const refutations = (items: unknown): boolean => Array.isArray(items) && items.length <= policy.maximumRefuted &&
    items.every(item => record(item) && typeof item.scenario === 'string' && policy.readingScenarios.includes(item.scenario as never) &&
      typeof item.leg === 'string' && policy.readingLegs.includes(item.leg as never))
  /**
   * 停盘腿的结构化标注（Chief 2026-12-14：契约加了 `closedLegs`，校验器没跟上 → 整份快照被
   * `exact()` 拒成不可用，卡片「行情暂不可用」）。形状写死：数组、每项只有 `leg` 与 `atMs`、
   * 腿名在闭集里、`atMs` 是规范 UTC；同一对腿不许出现两次。
   */
  const closedLegs = (items: unknown): boolean => {
    if (!Array.isArray(items) || items.length === 0 || items.length > policy.readingLegs.length) return false
    const seen = new Set<string>()
    return items.every(item => record(item) && exact(item, ['leg', 'atMs']) && typeof item.leg === 'string' &&
      policy.readingLegs.includes(item.leg as never) && utc(item.atMs) && !seen.has(item.leg) && (seen.add(item.leg), true))
  }
  if (value.state === 'undetermined') {
    const allowed = ['state', 'reason', 'refuted', 'leg', 'legs', 'closedLegs']
    const keys = Object.getOwnPropertyNames(value)
    if (keys.some(key => !allowed.includes(key)) || !['state', 'reason', 'refuted'].every(key => keys.includes(key))) return false
    if (typeof value.reason !== 'string' || !policy.readingReasons.includes(value.reason as never)) return false
    if (value.leg !== undefined && (typeof value.leg !== 'string' || !policy.readingLegs.includes(value.leg as never))) return false
    // 四条腿只解释"认不出组合"：缺腿或停更时不存在完整的腿集，那种载荷是伪造或 bug。
    if (value.legs !== undefined && (value.reason !== 'no-match' || !legs(value.legs))) return false
    if (value.closedLegs !== undefined && !closedLegs(value.closedLegs)) return false
    return refutations(value.refuted)
  }
  /** judged 允许带可选的 `closedLegs`：除了它，字段表必须逐字一致。 */
  const judgedFields = (input: Record<string, unknown>): boolean => {
    const base = ['state', 'window', 'scenario', 'legs', 'refuted', 'correlation', 'relativeReturns', 'notices']
    return input.closedLegs === undefined ? exact(input, base) : exact(input, [...base, 'closedLegs'])
  }
  if (value.state !== 'judged' || !judgedFields(value)) return false
  // 判读恒为 24 小时口径：它出现在别的 range 的快照上就是把两个周期混进一句话（设计 142 §3.3/H1）。
  if (value.window !== '24h' || range !== '24h' || typeof value.scenario !== 'string' || !policy.readingScenarios.includes(value.scenario as never)) return false
  if (value.closedLegs !== undefined && !closedLegs(value.closedLegs)) return false
  if (!legs(value.legs)) return false
  if (!refutations(value.refuted)) return false
  // 自相矛盾的判读不予通过：被判定的剧本不能同时出现在"不像"里，同一条腿也不能重复出现。
  const refutedList = value.refuted as readonly Readonly<{ scenario?: unknown; leg?: unknown }>[]
  if (refutedList.some(item => item.scenario === value.scenario)) return false
  const pairs = refutedList.map(item => `${String(item.scenario)}:${String(item.leg)}`)
  if (new Set(pairs).size !== pairs.length) return false
  const correlation = value.correlation
  if (!record(correlation) || typeof correlation.state !== 'string') return false
  if (correlation.state === 'available') {
    if (!exact(correlation, ['state', 'value', 'sampleCount', 'expectedCount', 'window', 'interval']) || correlation.window !== '24h' || correlation.interval !== '5m') return false
    if (typeof correlation.value !== 'number' || !Number.isFinite(correlation.value) || Math.abs(correlation.value) > 1 ||
      !Number.isSafeInteger(correlation.sampleCount) || (correlation.sampleCount as number) < policy.minimumPairs ||
      (correlation.sampleCount as number) > policy.expectedPairs || correlation.expectedCount !== policy.expectedPairs) return false
  } else if (correlation.state !== 'unavailable' || !exact(correlation, ['state', 'reason']) || typeof correlation.reason !== 'string') return false
  if (!exact(value.relativeReturns, ['btcMinusIndex', 'ethMinusBtc']) ||
    !Object.values(value.relativeReturns).every(item => item === null || (typeof item === 'number' && Number.isFinite(item)))) return false
  return Array.isArray(value.notices) && value.notices.every(notice => typeof notice === 'string' && policy.readingNotices.includes(notice as never))
}

/**
 * The last closed bar each row prints, held to one shape whoever asks.
 *
 * Both modes carry it now, and the same rules apply: every asset present, `null` for "this market had
 * no bar at or before the window end", and otherwise a real decimal price with a UTC instant that does
 * not sit after the window end. One implementation on purpose — a second, looser check on the historical
 * branch is how an unvalidated number would reach a row that prints it as a level.
 */
export function lastClosedMap(value: unknown, analysisEnd: string): boolean {
  const policy = crossAssetContractPolicy
  if (!exact(value, policy.assets)) return false
  const map = value as Record<string, unknown>
  return policy.assets.every((asset) => {
    const closed = map[asset]
    if (closed === null) return true
    if (!exact(closed, ['at', 'close'])) return false
    const { at, close } = closed as Record<string, unknown>
    return utc(at) && typeof close === 'string' && close.length <= policy.maxPriceLength &&
      policy.pricePattern.test(close) && Number.isFinite(Number(close)) && Number(close) > 0 &&
      Date.parse(at) <= Date.parse(analysisEnd)
  })
}

/**
 * 相对强弱换人（设计 01 §3 第 5 行）的形状：每对至多一条、腿在闭集内、按固定腿序、时刻落在拍桶上。
 *
 * 三条不在形状里、但同样要拦的：① `observedAt` 是**吸附后的拍桶起点**，不是原始观测时刻——图上 x
 * 坐标与去重键都读它，原始时刻带毫秒会让同一拍算出两个键；② `observedAt` 不许晚于 `asOf`，未来拍
 * 说明产生侧把窗口配错了；③ `dedupeKey` 按 `a-b@observedAt` **派生**，不信外部传入的值——两个字段
 * 各写一遍，改一处忘另一处就会让同一件事被标两遍。
 *
 * **「拍桶」指扫描那一次的 5 分钟桶起点**（与曲线同一张绝对网格），不是绝对 15 分钟桶：扫描每 15
 * 分钟一拍、锚在 `lastComplete`，落桶天然会落在 `:05`、`:10` 这种时刻。两次 tick 相隔 15 分钟由
 * 规则自己的 tick 间隔判，不由桶判——拿 900 000 取整会把合法拍桶判成非法，也会给同一件事在通知与
 * 账本里造出第二个时刻（观潮项目总架构师 2026-11-29 裁）。
 *
 * 记录里刻意**不带**两条腿的收益：标记的 y 坐标要用渲染层正在画的那组序列算交点，记录里再带一份
 * 就等于允许标记浮在曲线之外；通知要数字时读服务侧的 `RelativeStrengthCrossover.returns`。
 */
export function relativeStrengthCrossings(value: unknown, asOf: number): boolean {
  const policy = crossAssetContractPolicy
  const lines = policy.chartLines as readonly string[]
  if (!Array.isArray(value) || value.length > 2) return false
  const reasons = new Set<string>()
  const keys = new Set<string>()
  for (const crossing of value) {
    if (!record(crossing) ||
      !exact(crossing, ['a', 'b', 'reason', 'previousAhead', 'currentAhead', 'observedAt', 'dedupeKey'])) return false
    const { a, b, reason, previousAhead, currentAhead, observedAt, dedupeKey } = crossing
    if (typeof a !== 'string' || typeof b !== 'string' || !lines.includes(a) || !lines.includes(b)) return false
    // 固定腿序：`a` 永远在 `b` 前面。读侧据此把句子说成「b 超过 a」，不许从两者反推谁领先。
    if (lines.indexOf(a) >= lines.indexOf(b)) return false
    if (reason !== 'leader-change' && reason !== 'btc-eth') return false
    if (reasons.has(reason)) return false
    reasons.add(reason)
    if (typeof previousAhead !== 'string' || typeof currentAhead !== 'string' ||
      previousAhead === currentAhead || ![previousAhead, currentAhead].every(leg => leg === a || leg === b)) return false
    if (!utc(observedAt) || Date.parse(observedAt) % policy.intervalMs !== 0) return false
    if (Date.parse(observedAt) > asOf) return false
    const expected = `${a}-${b}@${observedAt}`
    if (dedupeKey !== expected || keys.has(expected)) return false
    keys.add(expected)
  }
  return true
}
