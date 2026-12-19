import {
  exact, lastClosedMap, legs, metric, reading, record, relativeStrengthCrossings, utc
} from './crossAssetSnapshotValidation'

// Product-owned boundary from CA1 design 125. No main-process or other-product imports.
export function parseCrossAssetCommandResult(method: string, value: unknown, now: number): CrossAssetCommandResult | undefined {
  const allowed: Record<string, readonly string[]> = {
    acquire: ['limited', 'unavailable'], renew: ['expired', 'unavailable'], release: ['released'],
    refresh: ['accepted', 'busy', 'disabled', 'limited', 'expired', 'unavailable'],
    getSourceConfiguration: ['unknown'], cancelInterfaceTest: ['cancelled'], testInterface: ['busy', 'limited', 'unavailable']
  }
  if (exact(value, ['state']) && typeof value.state === 'string' && allowed[method]?.includes(value.state)) return { state: value.state } as CrossAssetCommandResult
  if ((method === 'acquire' || method === 'renew') && exact(value, ['state', 'leaseId', 'expiresAt']) && value.state === 'active' &&
    parseCrossAssetInput(crossAssetMethods.renew, { leaseId: value.leaseId }, now) && Number.isSafeInteger(value.expiresAt) && (value.expiresAt as number) > now) {
    return { state: 'active', leaseId: value.leaseId as string, expiresAt: value.expiresAt as number }
  }
  if (method === 'getSourceConfiguration' && exact(value, ['state', 'enabled']) && (value.state === 'configured' || value.state === 'default') &&
    typeof value.enabled === 'boolean') return { state: value.state, enabled: value.enabled }
  if (method === 'testInterface' && exact(value, ['state', 'assets', 'testedAt']) &&
    exact(value.assets, [...crossAssetContractPolicy.assets]) && Number.isSafeInteger(value.testedAt) &&
    (value.testedAt as number) >= 0 && (value.testedAt as number) <= now) {
    const results = Object.values(value.assets)
    if (!results.every(result => exact(result, ['rest', 'ws']) && typeof result.rest === 'boolean' && typeof result.ws === 'boolean')) return
    const checks = results as { rest: boolean; ws: boolean }[]
    const state = checks.every(result => result.rest && result.ws) ? 'passed' : checks.some(result => result.rest || result.ws) ? 'partial' : 'failed'
    if (value.state === state) return structuredClone(value) as CrossAssetCommandResult
  }
}

export type CrossAssetCommandResult =
  | { state: 'active'; leaseId: string; expiresAt: number }
  | { state: 'configured' | 'default'; enabled: boolean }
  | { state: 'passed' | 'partial' | 'failed'; assets: Record<CrossAssetId, { rest: boolean; ws: boolean }>; testedAt: number }
  | { state: 'limited' | 'unavailable' | 'expired' | 'released' | 'accepted' | 'busy' | 'disabled' | 'unknown' | 'cancelled' }

export const crossAssetMethods = Object.freeze({
  acquire: 'intelligence.crossAsset.acquire', renew: 'intelligence.crossAsset.renew',
  release: 'intelligence.crossAsset.release', refresh: 'intelligence.crossAsset.refresh',
  getSourceConfiguration: 'intelligence.crossAsset.getSourceConfiguration', testInterface: 'intelligence.crossAsset.testInterface',
  cancelInterfaceTest: 'intelligence.crossAsset.cancelInterfaceTest', query: 'intelligence.crossAsset.query'
} as const)
export const crossAssetContractPolicy = Object.freeze({
  // 30d 不准入（读者 2026-10-16 决定），相关的表项已随之下线：这里只留准入的三个窗口，避免再出现
  // "策略里还写着 30 天"这种读者看得见却做不到的说法。
  ranges: Object.freeze(['1h', '24h', '7d'] as const), leaseIdMaxLength: 128,
  canonicalUtcPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
  leaseIdPattern: /^[a-zA-Z0-9-]+$/,
  assets: Object.freeze(['index', 'btc', 'eth'] as const),
  /**
   * The macro lines drawn beside those three: the dollar and gold, the two instruments this product
   * collects on a bar cadence of their own. They are *not* collected symbols — the bars live in the
   * macro store, on another schedule and through other providers — so they are their own list rather
   * than members of `assets`, which is also the list the collector fills and the coverage table counts.
   */
  macroProxies: Object.freeze(['dxy', 'gold'] as const), maxSnapshotBytes: 192 * 1024,
  points: Object.freeze({ '1h': 13, '24h': 289, '7d': 169 }),
  coveragePoints: Object.freeze({ '1h': 13, '24h': 289, '7d': 2017 }),
  /**
   * What each range's history coverage counts, and against what.
   *
   * `instants`: every five-minute instant in the window. The retention hot tier (eight days) holds them
   * all, so a missing one is a real hole. `curve`: the points of the same-anchor curve the reader is
   * looking at — for a window that reaches the cold tier (one bar per hour out to thirty days), where
   * eleven of every twelve instants are thinned by policy rather than missing. Counting instants there
   * would report `2832/8641`, which reads as a defect and is not one.
   */
  coverageCounting: Object.freeze({
    '1h': { expected: 13, mode: 'instants' as const }, '24h': { expected: 289, mode: 'instants' as const },
    '7d': { expected: 2017, mode: 'instants' as const }
  }),
  reasons: Object.freeze(['missing', 'insufficient', 'zero-variance', 'stale']),
  sourceStates: Object.freeze(['disabled', 'connecting', 'live', 'stale', 'limited', 'unavailable']),
  expectedPairs: 288, minimumPairs: 231, maxPriceLength: 64, pricePattern: /^(?:0|[1-9]\d*)(?:\.\d+)?$/,
  intervalMs: 300_000, hourMs: 3_600_000,
  /**
   * Which leg answers the Nasdaq 100 row: the licensed index, the tokenised Binance proxy that fills
   * it when the real source cannot answer, or nothing at all. The renderer reads this to decide
   * whether the row must carry the proxy label — the label is never inferred from a price.
   */
  indexSources: Object.freeze(['real', 'proxy', 'unavailable'] as const),
  /** A row is `closed` when its market is shut, not when its feed is quiet. */
  marketStates: Object.freeze(['open', 'closed', 'unavailable'] as const),
  /**
   * The cross-market reading's wire vocabulary (design 142).
   *
   * The *conditions* that make a scenario true live with the computation; only the words that may travel —
   * and the bounds the renderer can rely on — are named here. `maximumRefuted` is here rather than in the service because it also bounds the
   * payload: the computation reads it from this policy so the two cannot disagree.
   */
  readingLegs: Object.freeze(['dxy', 'gold', 'index', 'btc'] as const),
  readingDirections: Object.freeze(['up', 'down', 'flat'] as const),
  readingScenarios: Object.freeze(['risk-off', 'discount-rate', 'risk-on', 'risk-on-recovery', 'crypto-specific'] as const),
  readingNotices: Object.freeze(['index-proxy', 'dxy-synthetic', 'gold-synthetic'] as const),
  // 架构师 2026-12-13 签：`legs-closed` 只用于「判不出」——手上只有停盘腿的最后收盘、没有可确认的原档。
  readingReasons: Object.freeze(['window-not-judged', 'legs-missing', 'legs-closed', 'stale', 'no-match'] as const),
  /**
   * 图上能画的五条线（设计 01 §3 第 5 行）。
   *
   * 行情三腿来自主快照、美元与黄金来自宏观快照，但「谁和谁比强弱」是同一张图上的事，所以五条腿的
   * 闭集只能有一份：service 的 `sharpMoveLegs` 与渲染层的 `crossAssetChartLines` 都从这里派生
   * （观潮项目总架构师 2026-11-29 签）。
   */
  chartLines: Object.freeze(['index', 'btc', 'eth', 'dxy', 'gold'] as const),
  maximumRefuted: 3,
  emptyMethods: Object.freeze([crossAssetMethods.acquire, crossAssetMethods.getSourceConfiguration, crossAssetMethods.testInterface, crossAssetMethods.cancelInterfaceTest]),
  leaseMethods: Object.freeze([crossAssetMethods.renew, crossAssetMethods.release, crossAssetMethods.refresh])
})
export type CrossAssetRange = typeof crossAssetContractPolicy.ranges[number]
/**
 * Which version of a historical window answers it: `as-of` is what was known at that instant, `latest`
 * is what is known now.
 *
 * The store is bitemporal (bar instant plus `observed_at`), and `as-of` is the default because a
 * historical chart honestly reproduces "what the reader saw then". That same rule also hides every bar
 * ingested after the instant — a late poll, or a whole window backfilled after a restart — which is
 * wrong for a derived reading of a past window: the calendar card's ±30-minute reaction asks what the
 * market did, not what this machine had already downloaded at minute +35. Such readers ask for `latest`.
 */
export type CrossAssetKnowledge = 'as-of' | 'latest'
/**
 * `knowledgeAt` is the version cutoff on its own, when "as of the window end" and "as of now" are both
 * wrong: a reading that must admit what arrived *shortly after* its window end, but not what arrived
 * hours later. The window still ends at `asOf`; only "when did we know it" moves.
 */
export type CrossAssetQueryInput = { range: CrossAssetRange; asOf?: string; knowledge?: CrossAssetKnowledge; knowledgeAt?: string }
export type CrossAssetInput = Record<string, never> | { leaseId: string } | CrossAssetQueryInput
export type CrossAssetId = typeof crossAssetContractPolicy.assets[number]
export type CrossAssetMacroProxyId = typeof crossAssetContractPolicy.macroProxies[number]
/** `atMs`：这个窗口实际用的那一根收盘时刻（回退到上一根完整的桶时会早于 `analysisEnd`）。 */
/**
 * 三态（架构师 2026-12-13 签）：`closed` 是场次判定给出的**事实**（venue 此刻不产生新成交，
 * 最后收盘值代表当前状态），**带值、`atMs` 必填**；`available` 的 `atMs` 仍可选——差异写进解析器。
 * 边界靠「谁给的事实」划：`closed` 来自场次，`stale` 是「开市但读数超节律未更新」的推断，闭市期间不判 stale。
 */
export type CrossAssetMetric =
  | { state: 'available'; value: number; atMs?: string }
  | { state: 'closed'; value: number; atMs: string }
  | { state: 'unavailable'; reason: 'missing' | 'insufficient' | 'zero-variance' | 'stale' }
export type CrossAssetQuote = { state: 'missing' } | { state: 'live' | 'stale'; price: string; tradedAtMs: number; receivedAtMs: number }
export type CrossAssetIndexSourceId = typeof crossAssetContractPolicy.indexSources[number]
export type CrossAssetMarketStateId = typeof crossAssetContractPolicy.marketStates[number]
export type CrossAssetChartLineId = typeof crossAssetContractPolicy.chartLines[number]
/**
 * 同起点 24 小时归一收益的**相对强弱换人**（设计 01 §3 第 5 行；用户 2026-11-28 定 A 档：只标图 + 发通知，
 * 不进分析、不写分析账本）。
 *
 * 名字与服务侧已经落地的 `RelativeStrengthCrossover` 一致（`a` / `b` / `reason`），一个概念只用一个名字。
 * 记录里**不带**两条腿的收益，理由见 `relativeStrengthCrossings` 的校验注释。
 */
export type CrossAssetRelativeStrengthCrossing = Readonly<{
  /** 这一对，按固定腿序：`a` 永远在前。 */
  a: CrossAssetChartLineId
  b: CrossAssetChartLineId
  reason: 'leader-change' | 'btc-eth'
  previousAhead: CrossAssetChartLineId
  currentAhead: CrossAssetChartLineId
  /**
   * 拍桶起点（规范 UTC，**5 分钟网格对齐**）：图上的 x 坐标。两拍相隔 15 分钟由规则自己的 tick
   * 间隔判，不由桶判——扫描锚在 `lastComplete`，落桶会落在 `:05`、`:10` 这种时刻。
   */
  observedAt: string
  /** 去重键，按 `a-b@observedAt` 派生；同一拍同一对只有一条。 */
  dedupeKey: string
}>
export type CrossAssetSnapshot = {
  schemaVersion: 1; mode: 'current' | 'historical'; servedAt: string; asOf: string; range: CrossAssetRange
  analysisEnd: string; windowStart: string
  historyCoverage: Record<CrossAssetId, { count: number; expectedCount: number; complete: boolean }>
  curves: Record<CrossAssetId, { at: string; returnPercent: number | null }[]>
  /**
   * The window's highest and lowest price, beside the close they are stated against.
   *
   * Optional so a main process that predates it still produces a snapshot this renderer accepts — the
   * amplitude simply has nothing to show. `anchor` is the same window-start close `curves` divides by,
   * never a bar's open: one window, one zero point, one definition of "how far it travelled".
   */
  extremes?: Record<CrossAssetId, { high: number; low: number; anchor: number } | null>
  /**
   * The macro rows' own same-anchor curves, on the same grid as `curves` so the lines are comparable.
   *
   * Optional on purpose: a main process from before these lines existed must still produce a snapshot
   * this renderer accepts — the panel then simply draws three lines instead of five — rather than the
   * whole block failing closed until the app is restarted.
   */
  macroCurves?: Record<CrossAssetMacroProxyId, { at: string; returnPercent: number | null }[]>
  closedReturns: Record<CrossAssetId, Record<'5m' | '15m' | '1h' | '4h' | '24h' | '7d', CrossAssetMetric>>
  correlations: Record<'indexBtc' | 'indexEth', CrossAssetMetric & { sampleCount: number; expectedCount: number }>
  relativeReturns: Record<'btcMinusIndex' | 'ethMinusBtc', CrossAssetMetric>
  indexSource: CrossAssetIndexSourceId
  sourceState?: 'disabled' | 'connecting' | 'live' | 'stale' | 'limited' | 'unavailable'
  quotes?: Record<CrossAssetId, CrossAssetQuote>
  forming?: Record<CrossAssetId, { at: string; returnPercent: number } | null>
  /** Stated only in `current` mode: the session of each row, and the last bar that actually closed. */
  marketState?: Record<CrossAssetId, CrossAssetMarketStateId>
  lastClosed?: Record<CrossAssetId, { at: string; close: string } | null>
  /**
   * The cross-market reading (design 142), optional for the same reason `macroCurves` is: a main process
   * from before it existed must still produce a snapshot this renderer accepts, and the panel then simply
   * does not draw the reading line.
   */
  reading?: CrossAssetReading
  /**
   * 相对强弱换人：窗口内每对只留最近一次（`leader-change` 至多一枚、`btc-eth` 至多一枚）。
   *
   * 可选的理由与 `reading` 同：老主进程发不出这段时，渲染层只是不画标记。**字段存在时严格校验**，
   * 不做字段级降级——同一个 parse 里要么整块形状合法，要么整块拒绝（观潮项目总架构师 2026-11-29 签）。
   */
  relativeStrengthCrossings?: readonly CrossAssetRelativeStrengthCrossing[]
}

type CrossAssetReadingLeg = typeof crossAssetContractPolicy.readingLegs[number]
type CrossAssetReadingDirection = typeof crossAssetContractPolicy.readingDirections[number]
type CrossAssetReadingScenarioId = typeof crossAssetContractPolicy.readingScenarios[number]
type CrossAssetReadingNoticeId = typeof crossAssetContractPolicy.readingNotices[number]
type CrossAssetReadingReason = typeof crossAssetContractPolicy.readingReasons[number]
type CrossAssetReadingRefutation = Readonly<{ scenario: CrossAssetReadingScenarioId; leg: CrossAssetReadingLeg }>
/**
 * 停盘腿的结构化标注（架构师 2026-12-13 签）：哪条腿停着、停在几点。**事实只在这里表达一次**，
 * 腿条目里不再重复写 `atMs`。
 */
export type CrossAssetReadingClosedLeg = Readonly<{ leg: CrossAssetReadingLeg; atMs: string }>
export type CrossAssetReading =
  | Readonly<{
    state: 'judged'
    window: '24h'
    scenario: CrossAssetReadingScenarioId
    legs: readonly Readonly<{ leg: CrossAssetReadingLeg; direction: CrossAssetReadingDirection; returnPercent: number }>[]
    refuted: readonly CrossAssetReadingRefutation[]
    correlation: Readonly<{ state: 'available'; value: number; sampleCount: number; expectedCount: number; window: '24h'; interval: '5m' }>
      | Readonly<{ state: 'unavailable'; reason: string }>
    relativeReturns: Readonly<{ btcMinusIndex: number | null; ethMinusBtc: number | null }>
    notices: readonly CrossAssetReadingNoticeId[]
    closedLegs?: readonly CrossAssetReadingClosedLeg[]
  }>
  | Readonly<{
    state: 'undetermined'
    reason: CrossAssetReadingReason
    leg?: CrossAssetReadingLeg
    /** 只有"认不出组合"时才带四条腿：那是兜底描述的依据。 */
    legs?: readonly Readonly<{ leg: CrossAssetReadingLeg; direction: CrossAssetReadingDirection; returnPercent: number }>[]
    refuted: readonly CrossAssetReadingRefutation[]
    closedLegs?: readonly CrossAssetReadingClosedLeg[]
  }>



export function parseCrossAssetInput(method: string, value: unknown, nowMs: number): CrossAssetInput | undefined {
  const policy = crossAssetContractPolicy
  try {
    if (!Number.isSafeInteger(nowMs) || !record(value)) return
    const keys = Object.getOwnPropertyNames(value)
    if ((policy.emptyMethods as readonly string[]).includes(method)) return keys.length === 0 ? {} : undefined
    if ((policy.leaseMethods as readonly string[]).includes(method)) {
      return keys.length === 1 && typeof value.leaseId === 'string' && value.leaseId.length <= policy.leaseIdMaxLength &&
        policy.leaseIdPattern.test(value.leaseId) ? { leaseId: value.leaseId } : undefined
    }
    if (method !== crossAssetMethods.query || !keys.includes('range') ||
      keys.some(key => key !== 'range' && key !== 'asOf' && key !== 'knowledge' && key !== 'knowledgeAt') ||
      !policy.ranges.includes(value.range as CrossAssetRange)) return
    const range = value.range as CrossAssetRange
    const knowledge = value.knowledge
    if (knowledge !== undefined && knowledge !== 'as-of' && knowledge !== 'latest') return
    // A version rule only means something next to a window end; without `asOf` the query is current and
    // already reads the newest version of everything.
    if (!Object.hasOwn(value, 'asOf')) return knowledge === undefined && value.knowledgeAt === undefined ? { range } : undefined
    const asOf = value.asOf
    if (typeof asOf !== 'string' || !policy.canonicalUtcPattern.test(asOf) || !Number.isFinite(Date.parse(asOf)) ||
      new Date(asOf).toISOString() !== asOf || Date.parse(asOf) > nowMs) return
    const knowledgeAt = value.knowledgeAt
    // A version cutoff with no window end has nothing to be the cutoff *of*, and it may not run ahead
    // of what this process can know either.
    if (knowledgeAt !== undefined && (typeof knowledgeAt !== 'string' || !policy.canonicalUtcPattern.test(knowledgeAt) ||
      !Number.isFinite(Date.parse(knowledgeAt)) || new Date(knowledgeAt).toISOString() !== knowledgeAt ||
      Date.parse(knowledgeAt) > nowMs || Date.parse(knowledgeAt) < Date.parse(asOf))) return
    return {
      range, asOf,
      ...(knowledge === undefined ? {} : { knowledge }),
      ...(knowledgeAt === undefined ? {} : { knowledgeAt })
    }
  } catch { return }
}


/**
 * 曲线网格步长（毫秒）：窗口的 5 分钟网格 ÷ 该窗口曲线上的点数（7d 2017/169 → 每小时）。
 *
 * 这是网格规则的**唯一**推导处：契约校验、服务侧画宏观线、渲染侧算步长都读它。曾经服务侧自己写
 * `range === '7d' ? hour : 5min` 的三元，于是长窗口的宏观线落在 5 分钟网格上、被契约自己拒收——整包
 * 快照因此非法（界面上就是「行情暂不可用」）。
 */
export function crossAssetCurveStrideMs(range: CrossAssetRange): number {
  return crossAssetContractPolicy.intervalMs *
    ((crossAssetContractPolicy.coveragePoints[range] - 1) / (crossAssetContractPolicy.points[range] - 1))
}

/**
 * The renderer's one door for a snapshot, and it is **strict on purpose**: only the listed fields are
 * accepted, so a snapshot carrying a retired key (or missing a new one) is refused as a whole.
 *
 * Why not tolerate unknown keys: the local app is normally version-consistent. A payload that no
 * longer matches this contract means the main process is running a different build — silently
 * accepting it would let a half-understood snapshot drive the panel. Refusing it makes the mismatch
 * sayable: the client marks the rejection `contract` (not `query`) and the panel tells the reader
 * to restart, instead of offering a retry that can only fail the same way.
 *
 * The cost is real and known: during development, whoever edits this contract sees the panel fail
 * until the main process is restarted with the same code. That is a restart, not data loss, and it is
 * the same reason the error text names the version rather than the source.
 */
/**
 * Why a snapshot was refused, named at the check that refused it.
 *
 * The closed vocabulary is the contract's: `shape`, `schemaVersion`, `range`, `grid`, `indexSource`,
 * `keys`, `historyCoverage.<asset>`, `curves.<asset>.length`, `curves.<asset>.point`,
 * `closedReturns.<asset>.<window>`, `macroCurves.<proxy>`, `reading`, `extremes.<asset>`. A caller that passes a sink
 * learns which check failed; a caller that passes nothing loses nothing (the answer is still
 * `undefined`, exactly as before).
 */
export type CrossAssetRejection = { field?: string }


/**
 * 解析结果按**入参身份**缓存（2026-12-09 Allocation sampling）。
 *
 * 采样里 `parseCrossAssetSnapshot` 占 22.7% 里的一大块（232KB/次 Self）：同一份 payload 每次渲染都被
 * 从头解析一遍，而它来自主进程、在两次刷新之间是**同一个对象引用**。所以按引用缓存：
 * 引用没变就不重解析；引用变了（新一次查询）自然重算。无效值也缓存（用 `undefined` 作值），
 * 免得坏 payload 反复走一遍校验。
 *
 * 不缓存「按内容相等」：那是把引用比较换成序列化比较，省下的解析时间会以 JSON.stringify 付回去。
 */
const parsedSnapshots = new WeakMap<object, CrossAssetSnapshot | undefined>()

export function parseCrossAssetSnapshot(value: unknown, rejection?: CrossAssetRejection): CrossAssetSnapshot | undefined {
  // 带拒绝汇（诊断路径）不缓存：那一路要的是「这一次为什么被拒」，不是结果。
  const cacheable = typeof value === 'object' && value !== null && rejection === undefined
  if (cacheable && parsedSnapshots.has(value as object)) return parsedSnapshots.get(value as object)
  const parsed = parseCrossAssetSnapshotUncached(value, rejection)
  if (cacheable) parsedSnapshots.set(value as object, parsed)
  return parsed
}

function parseCrossAssetSnapshotUncached(value: unknown, rejection?: CrossAssetRejection): CrossAssetSnapshot | undefined {
  const policy = crossAssetContractPolicy
  /** Records the most specific check that refused the snapshot, then answers the old way. */
  const reject = (field: string): undefined => {
    if (rejection && rejection.field === undefined) rejection.field = field
    return undefined
  }
  try {
    if (!record(value)) return reject('shape')
    const fields = ['schemaVersion', 'mode', 'servedAt', 'asOf', 'range', 'analysisEnd', 'windowStart', 'historyCoverage', 'curves', 'closedReturns', 'correlations', 'relativeReturns', 'indexSource']
    // The macro lines are optional, and `exact` counts fields: a snapshot that carries them must list
    // them, and one from a main process that does not must not be asked for them.
    if (value.macroCurves !== undefined) fields.push('macroCurves')
    // Optional like `macroCurves`: an older main process sends no field at all and must still pass. A field
    // that *is* sent has to be a reading this renderer can phrase without inventing anything.
    if (value.reading !== undefined) fields.push('reading')
    // 可选的理由同上：老主进程不发送段时渲染层不画标记；发了就必须是这一版能画出来的形状。
    if (value.relativeStrengthCrossings !== undefined) fields.push('relativeStrengthCrossings')
    // Optional for the same reason: a main process from before the amplitude existed sends no
    // `extremes`, and one that sends them must send a pair this renderer can print.
    if (value.extremes !== undefined) fields.push('extremes')
    if (value.mode === 'current') fields.push('sourceState', 'quotes', 'forming', 'marketState', 'lastClosed')
    else if (value.mode === 'historical') {
      // Optional, and only on this branch: the row's last closed bar used to be a current-mode-only
      // fact, so a snapshot frozen in historical mode carried no `at`/`close` for the row to print and
      // the reader got a level nobody measured. A main process from before this field keeps passing;
      // one that sends it is held to the same shape as the current-mode map, below.
      // Listed only here: pushing it on the current branch as well would list it twice and no snapshot
      // would satisfy `exact`.
      if (value.lastClosed !== undefined) fields.push('lastClosed')
    } else return reject('shape')
    if (!exact(value, fields) || ![value.servedAt, value.asOf, value.analysisEnd, value.windowStart].every(utc)) return reject('shape')
    if (value.schemaVersion !== 1) return reject('schemaVersion')
    if (!policy.ranges.includes(value.range as CrossAssetRange)) return reject('range')
    const range = value.range as CrossAssetRange
    const end = Date.parse(value.analysisEnd as string)
    const start = Date.parse(value.windowStart as string)
    const asOf = Date.parse(value.asOf as string)
    const stride = crossAssetCurveStrideMs(range)
    if (asOf > Date.parse(value.servedAt as string) || end !== Math.floor(asOf / policy.intervalMs) * policy.intervalMs ||
      start !== end - (policy.coveragePoints[range] - 1) * policy.intervalMs) return reject('grid')
    if (typeof value.indexSource !== 'string' || !(policy.indexSources as readonly string[]).includes(value.indexSource)) return reject('indexSource')
    if (!exact(value.historyCoverage, policy.assets) || !exact(value.curves, policy.assets) || !exact(value.closedReturns, policy.assets) ||
      !exact(value.correlations, ['indexBtc', 'indexEth']) || !exact(value.relativeReturns, ['btcMinusIndex', 'ethMinusBtc'])) return reject('keys')
    if (value.extremes !== undefined) {
      if (!exact(value.extremes, policy.assets)) return reject('keys')
      for (const asset of policy.assets) {
        const extremes = (value.extremes as Record<string, unknown>)[asset]
        // `null` is a stated absence: the window has no complete pair. A present pair must be one.
        if (extremes === null) continue
        if (!exact(extremes, ['high', 'low', 'anchor'])) return reject(`extremes.${asset}`)
        const { high, low, anchor } = extremes as Record<string, unknown>
        if (typeof high !== 'number' || !Number.isFinite(high) || high <= 0) return reject(`extremes.${asset}`)
        if (typeof low !== 'number' || !Number.isFinite(low) || low <= 0 || low > high) return reject(`extremes.${asset}`)
        if (typeof anchor !== 'number' || !Number.isFinite(anchor) || anchor <= 0) return reject(`extremes.${asset}`)
      }
    }
    for (const asset of policy.assets) {
      const coverage = value.historyCoverage[asset]
      if (!exact(coverage, ['count', 'expectedCount', 'complete']) || !Number.isSafeInteger(coverage.count) ||
        (coverage.count as number) < 0 || (coverage.count as number) > policy.coveragePoints[range] ||
        coverage.expectedCount !== policy.coverageCounting[range].expected || coverage.complete !== (coverage.count === coverage.expectedCount)) return reject(`historyCoverage.${asset}`)
      const curve = value.curves[asset]
      if (!Array.isArray(curve) || curve.length !== policy.points[range]) return reject(`curves.${asset}.length`)
      let last = -Infinity
      for (const [index, point] of curve.entries()) {
        if (!exact(point, ['at', 'returnPercent']) || !utc(point.at) || Date.parse(point.at) <= last ||
          Date.parse(point.at) !== start + index * stride ||
          (point.returnPercent !== null && (typeof point.returnPercent !== 'number' || !Number.isFinite(point.returnPercent)))) return reject(`curves.${asset}.point`)
        last = Date.parse(point.at)
      }
      const returns = value.closedReturns[asset]
      if (!exact(returns, ['5m', '15m', '1h', '4h', '24h', '7d'])) return reject(`closedReturns.${asset}.keys`)
      const refusedWindow = (['5m', '15m', '1h', '4h', '24h', '7d'] as const).find((window) => !metric(returns[window]))
      if (refusedWindow) return reject(`closedReturns.${asset}.${refusedWindow}`)
    }
    /**
     * The macro lines, when this build draws them. A main process that predates them sends no field at
     * all and must still pass — the panel then draws the three crypto lines — but a field that *is* sent
     * has to be a real curve: on the same grid, in the same order, with the same admissible points. An
     * empty curve is legal and means something specific: no close before the window start could anchor
     * it, so there is no same-anchor line to draw at all.
     */
    if (value.macroCurves !== undefined) {
      if (!exact(value.macroCurves, policy.macroProxies)) return reject('macroCurves.keys')
      for (const proxy of policy.macroProxies) {
        const curve = value.macroCurves[proxy]
        if (!Array.isArray(curve) || curve.length !== 0 && curve.length !== policy.points[range]) return reject(`macroCurves.${proxy}.length`)
        let previous = -Infinity
        for (const [index, point] of curve.entries()) {
          if (!exact(point, ['at', 'returnPercent']) || !utc(point.at) || Date.parse(point.at) <= previous ||
            Date.parse(point.at) !== start + index * stride ||
            (point.returnPercent !== null && (typeof point.returnPercent !== 'number' || !Number.isFinite(point.returnPercent)))) return reject(`macroCurves.${proxy}`)
          previous = Date.parse(point.at)
        }
      }
    }
    if (value.reading !== undefined && !reading(value.reading, range)) return reject('reading')
    if (value.relativeStrengthCrossings !== undefined &&
      !relativeStrengthCrossings(value.relativeStrengthCrossings, asOf)) return reject('relativeStrengthCrossings')
    if (!Object.values(value.correlations).every(value => metric(value, true)) || !Object.values(value.relativeReturns).every(value => metric(value))) return reject('keys')
    if (value.mode === 'current') {
      if (typeof value.sourceState !== 'string' || !policy.sourceStates.includes(value.sourceState) || !exact(value.quotes, policy.assets) ||
        !exact(value.forming, policy.assets) || !exact(value.marketState, policy.assets) ||
        !lastClosedMap(value.lastClosed, value.analysisEnd as string)) return reject('keys')
      // The row's session, its last closed bar and the leg that answers it are one statement, and the
      // three have to agree: a row with no source has no reading, and a row with a source always has
      // the last bar it closed on. A snapshot that cannot say both is refused rather than displayed.
      const answersRow = value.indexSource !== 'unavailable'
      // The map itself was validated a line above; this only reads the index entry out of it again.
      const closedByAsset = value.lastClosed as Record<string, unknown>
      const hasReading = value.marketState.index !== 'unavailable' && closedByAsset.index !== null
      if (answersRow !== hasReading) return reject('shape')
      for (const asset of policy.assets) {
        if (!(policy.marketStates as readonly string[]).includes(value.marketState[asset] as string)) return reject('shape')
      }
      // While the real index answers the row there is no live tick for it. A quote printed beside that
      // value would belong to the other instrument, so the contract refuses to carry one.
      const indexQuote = value.quotes.index as { state?: unknown } | undefined
      if (value.indexSource !== 'proxy' && indexQuote?.state !== 'missing') return reject('reading')
      for (const asset of policy.assets) {
        const tail = value.forming[asset]
        if (tail === null) continue
        const quote = value.quotes[asset]
        const curve = value.curves[asset] as { returnPercent: number | null }[]
        if (value.sourceState !== 'live' || !record(quote) || quote.state !== 'live' || curve[0].returnPercent !== 0 || curve.at(-1)?.returnPercent === null) return
        if (range === '7d' || !exact(tail, ['at', 'returnPercent']) || !utc(tail.at) || typeof tail.returnPercent !== 'number' ||
          !Number.isFinite(tail.returnPercent) || Date.parse(tail.at) <= Date.parse(value.analysisEnd as string) || Date.parse(tail.at) > Date.parse(value.asOf as string)) return reject('reading')
      }
      for (const quote of Object.values(value.quotes)) {
        if (!record(quote)) return
        if (quote.state === 'missing') { if (!exact(quote, ['state'])) return; continue }
        if (!exact(quote, ['state', 'price', 'tradedAtMs', 'receivedAtMs']) || (quote.state !== 'live' && quote.state !== 'stale') ||
          typeof quote.price !== 'string' || quote.price.length > policy.maxPriceLength || !policy.pricePattern.test(quote.price) ||
          !Number.isFinite(Number(quote.price)) || Number(quote.price) <= 0 ||
          ![quote.tradedAtMs, quote.receivedAtMs].every(at => Number.isSafeInteger(at) && (at as number) >= 0)) return
      }
    } else if (value.lastClosed !== undefined && !lastClosedMap(value.lastClosed, value.analysisEnd as string)) {
      // Historical snapshots carry the map too, held to the shape the current branch just applied — one
      // validator, not a second looser one. A snapshot from a main process that predates the field sends
      // nothing and still passes; the row then prints `—` with its reason rather than a level.
      return reject('keys')
    }
    if (new TextEncoder().encode(JSON.stringify(value)).byteLength > policy.maxSnapshotBytes) return
    return structuredClone(value) as CrossAssetSnapshot
  } catch { return }
}
