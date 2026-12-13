import type { Prediction, PredictionLedgerCondition, PredictionVerification } from '../../../contracts/marketAnalysisContracts'
import { PREDICTION_LEDGER_SHAPE_POLICY } from '../../../contracts/marketAnalysisContracts'
import { crossAssetReadingStoryIds } from '../../../contracts/crossAssetReadingStoryCopy'

/**
 * Exported so the horizon list the verifier checks can be asserted against the window policy the
 * analysis context reads (`crossAssetAnalysisWindows`): one mapping, two consumers, no drift.
 */
export const predictionVerificationPolicy = Object.freeze({
  owner: 'market-intelligence.prediction-verification-service',
  ruleVersion: 'prediction-verification.v1' as const,
  supportedAssets: ['BTC', 'ETH'] as const,
  supportedPriceHorizons: ['15m', '2h', '8h', '24h', '3d'] as const,
  supportedFundingIntervals: ['8h'] as const,
  predicatePattern: /^(price_return|relative_return|funding_delta)\(([^)]+)\)(>=|<=)(-?\d+(?:\.\d+)?)%$/u,
  /**
   * 第四个谓词族（技术方案 186 §4）：`regime_persisted(<档位>)`。
   *
   * 它**没有阈值**——问的不是「涨跌过没过某个数」，而是「到期那一刻档位还是不是这一档」。
   * 数字比较那一套（operator + threshold%）套上去只会让人以为它是一个幅度判断，所以单独一条形状。
   */
  regimePredicatePattern: /^regime_persisted\(([a-z0-9]+(?:-[a-z0-9]+)*)\)$/u
})

type Asset = typeof predictionVerificationPolicy.supportedAssets[number]
type PriceHorizon = typeof predictionVerificationPolicy.supportedPriceHorizons[number]
type FundingInterval = typeof predictionVerificationPolicy.supportedFundingIntervals[number]
export type PredictionVerificationObservation = Readonly<{
  asset?: Asset
  relativeToAsset?: Asset
  horizon?: PriceHorizon
  interval?: FundingInterval
  observedAt: string
  comparable: boolean
  evidenceRefId?: string
  priceReturnPct?: number
  fundingDeltaPctPoints?: number
  relativeReturnPct?: number
  /**
   * 判读状态机在 `observedAt` 那一刻的档位（闭集 id）。
   *
   * 它不是行情观测：没有标的、没有幅度，只是「那一刻是哪一档」。所以这类观测**不要求 asset**
   * （要求它等于逼调用方编一个 BTC 挂上去，核验时再假装那是行情）。
   */
  regime?: string
}>
type Repository = Readonly<{
  listDuePredictions: (asOf: string) => readonly Prediction[]
  appendPredictionVerification: (value: PredictionVerification) => void
  updatePredictionStatus: (value: { id: string; status: Prediction['status'] }) => void
  /**
   * The one path that also writes the verdict ledger, because the ledger line has to travel in the same
   * transaction as the verdict: a verdict without its line, or a line without its verdict, would make the
   * calibration sample disagree with the record of how it was decided.
   */
  appendPredictionVerificationAndUpdateStatus?: (value: PredictionVerification, condition: PredictionLedgerCondition) => void
  hasPredictionVerificationAt?: (predictionId: string, evaluatedAt: string) => boolean
}>
type Evaluation = Readonly<{
  reasonCode: 'confirmed' | 'partially-confirmed' | 'invalidated' | 'unsupported-condition' | 'no-comparable-observation'
  status: Prediction['status']
  reason: string
  evidenceRefs: readonly string[]
  /** The machine conditions the verdict was decided on; null when the prediction carried none we can check. */
  predicate: string | null
}>
type Predicate =
  | Readonly<{ kind: 'price-return'; asset: Asset; horizon: PriceHorizon; operator: '>=' | '<='; threshold: number }>
  | Readonly<{ kind: 'relative-return'; asset: Asset; relativeToAsset: Asset; horizon: PriceHorizon; operator: '>=' | '<='; threshold: number }>
  | Readonly<{ kind: 'funding-delta'; asset: Asset; interval: FundingInterval; operator: '>=' | '<='; threshold: number }>
  /** 周档的派生谓词：到期时档位是否仍是这一档。纯状态机判，模型零参与。 */
  | Readonly<{ kind: 'regime-persisted'; regime: string }>

export function createPredictionVerificationService(deps: Readonly<{
  repository: Repository
  now: () => string
  idFactory: () => string
}>): Readonly<{ verifyDue: (input: { asOf: string; observations: readonly PredictionVerificationObservation[] }) => { verified: number; skipped: number } }> {
  function verifyDue(input: { asOf: string; observations: readonly PredictionVerificationObservation[] }) {
    let verified = 0
    let skipped = 0
    for (const prediction of deps.repository.listDuePredictions(input.asOf)) {
      if (deps.repository.hasPredictionVerificationAt?.(prediction.id, input.asOf)) {
        skipped += 1
        continue
      }
      const evaluation = evaluateConditions(prediction, input.observations, input.asOf)
      const verification: PredictionVerification = {
        id: deps.idFactory(), predictionId: prediction.id, status: evaluation.status, evaluatedAt: input.asOf,
        ruleVersion: predictionVerificationPolicy.ruleVersion, evidenceRefs: evaluation.evidenceRefs,
        reasonCode: evaluation.reasonCode, reason: evaluation.reason
      }
      const condition = { predicate: evaluation.predicate, conditionCount: prediction.conditions.length }
      if (deps.repository.appendPredictionVerificationAndUpdateStatus) deps.repository.appendPredictionVerificationAndUpdateStatus(verification, condition)
      else {
        // A repository that cannot write both in one transaction keeps the verdict alone. It is the older
        // shape, and the ledger's own check refuses to invent a line it was not handed.
        deps.repository.appendPredictionVerification(verification)
        deps.repository.updatePredictionStatus({ id: prediction.id, status: verification.status })
      }
      verified += 1
    }
    return { verified, skipped }
  }
  return { verifyDue }
}

function evaluateConditions(prediction: Prediction, values: readonly PredictionVerificationObservation[], asOf: string): Evaluation {
  const observations = values.filter(value => isComparableObservation(value, prediction, asOf))
  const evidenceRefs = uniqueEvidenceRefs(observations)
  const predicates = prediction.conditions.map(parsePredicate)
  if (predicates.length === 0 || predicates.some(predicate => predicate === undefined)) {
    return { reasonCode: 'unsupported-condition', status: 'insufficient-data', reason: '预测条件暂不支持确定性验证。', evidenceRefs, predicate: null }
  }
  const parsed = predicates.filter((predicate): predicate is Predicate => predicate !== undefined)
  const predicate = canonicalPredicates(parsed)
  const matches = parsed.map(item => matchesPredicate(item, observations))
  if (matches.some((match): match is undefined => match === undefined)) {
    return { reasonCode: 'no-comparable-observation', status: 'insufficient-data', reason: '预测窗口内没有可比行情观测。', evidenceRefs, predicate }
  }
  const matched = matches.filter(Boolean).length
  if (matched === matches.length) return { reasonCode: 'confirmed', status: 'confirmed', reason: '可比行情观测满足预测条件。', evidenceRefs, predicate }
  if (matched === 0) return { reasonCode: 'invalidated', status: 'invalidated', reason: '可比行情观测未满足预测条件。', evidenceRefs, predicate }
  return { reasonCode: 'partially-confirmed', status: 'partially-confirmed', reason: '可比行情观测仅满足部分预测条件。', evidenceRefs, predicate }
}

/**
 * The conditions as one canonical line, capped at the ledger's stored-condition limit.
 *
 * The cap is the ledger's, not the verifier's: the verdict is decided on every condition, and only the
 * *record* of what was decided keeps the first few. `conditionCount` on the ledger line carries the full
 * number, so a capped line is arithmetic, not a guess.
 */
function canonicalPredicates(predicates: readonly Predicate[]): string {
  return predicates.slice(0, PREDICTION_LEDGER_SHAPE_POLICY.maximumStoredConditions).map(formatPredicate).join(' && ')
}

/** The canonical spelling of a predicate: the same text `parsePredicate` reads back. */
function formatPredicate(predicate: Predicate): string {
  if (predicate.kind === 'price-return') return `price_return(${predicate.asset},${predicate.horizon})${predicate.operator}${predicate.threshold}%`
  if (predicate.kind === 'relative-return') return `relative_return(${predicate.asset},${predicate.relativeToAsset},${predicate.horizon})${predicate.operator}${predicate.threshold}%`
  if (predicate.kind === 'regime-persisted') return `regime_persisted(${predicate.regime})`
  return `funding_delta(${predicate.asset},${predicate.interval})${predicate.operator}${predicate.threshold}%`
}

function isComparableObservation(value: PredictionVerificationObservation, prediction: Prediction, asOf: string): value is PredictionVerificationObservation & Required<Pick<PredictionVerificationObservation, 'evidenceRefId'>> {
  // 「有标的」或「有档位」都算一条能用的观测：档位观测本来就没有标的（见 `regime` 的注释）。
  // 两种都没有的观测才丢掉——那种观测谁也用不上。
  const keyed = Boolean(value.asset) || value.regime !== undefined
  return value.comparable && keyed && Boolean(value.evidenceRefId) && isCanonicalTime(value.observedAt) &&
    value.observedAt >= prediction.horizonStart && value.observedAt <= prediction.horizonEnd && value.observedAt <= asOf
}

function parsePredicate(value: string): Predicate | undefined {
  const text = value.trim()
  // 档位族先认：它的形状与数字那三族不重叠，先认少走一次失败匹配。
  const regimeMatch = predictionVerificationPolicy.regimePredicatePattern.exec(text)
  if (regimeMatch) {
    // 闭集外的档位**不是一种可核的条件**：认下来只会得到一条永远不成立的核验，
    // 那比 `unsupported-condition` 更糟——后者说的是「这条我们核不了」，是真话。
    return isRegimeId(regimeMatch[1]!) ? { kind: 'regime-persisted', regime: regimeMatch[1]! } : undefined
  }
  const match = predictionVerificationPolicy.predicatePattern.exec(text)
  if (!match) return undefined
  const kind = match[1]
  const args = match[2].split(',').map(value => value.trim())
  const operator = match[3] as '>=' | '<='
  const threshold = Number(match[4])
  if (!Number.isFinite(threshold)) return undefined
  if (kind === 'price_return' && args.length === 2 && isAsset(args[0]) && isPriceHorizon(args[1])) return { kind: 'price-return', asset: args[0], horizon: args[1], operator, threshold }
  if (kind === 'relative_return' && args.length === 3 && isAsset(args[0]) && isAsset(args[1]) && isPriceHorizon(args[2])) return { kind: 'relative-return', asset: args[0], relativeToAsset: args[1], horizon: args[2], operator, threshold }
  if (kind === 'funding_delta' && args.length === 2 && isAsset(args[0]) && isFundingInterval(args[1])) return { kind: 'funding-delta', asset: args[0], interval: args[1], operator, threshold }
  return undefined
}

function matchesPredicate(predicate: Predicate, observations: readonly PredictionVerificationObservation[]): boolean | undefined {
  if (predicate.kind === 'price-return') {
    const observation = observations.find(value => value.asset === predicate.asset && value.horizon === predicate.horizon && isFiniteValue(value.priceReturnPct))
    const value = observation?.priceReturnPct
    return value !== undefined && Number.isFinite(value) ? matchesThreshold(value, predicate) : undefined
  }
  if (predicate.kind === 'relative-return') {
    const observation = observations.find(value => value.asset === predicate.asset && value.relativeToAsset === predicate.relativeToAsset && value.horizon === predicate.horizon && isFiniteValue(value.relativeReturnPct))
    const value = observation?.relativeReturnPct
    return value !== undefined && Number.isFinite(value) ? matchesThreshold(value, predicate) : undefined
  }
  if (predicate.kind === 'regime-persisted') {
    // 数据缺就是 undefined（→ `no-comparable-observation` → insufficient-data）。
    // **绝不允许把「没读到」当成「还是这一档」**：那正是 186 点名的第二条红证。
    const observation = observations.find(value => value.regime !== undefined)
    return observation?.regime === undefined ? undefined : observation.regime === predicate.regime
  }
  const observation = observations.find(value => value.asset === predicate.asset && value.interval === predicate.interval && isFiniteValue(value.fundingDeltaPctPoints))
  const value = observation?.fundingDeltaPctPoints
  return value !== undefined && Number.isFinite(value) ? matchesThreshold(value, predicate) : undefined
}

/** 有阈值的那三族（档位族没有阈值，单独一支）。 */
type ThresholdPredicate = Extract<Predicate, Readonly<{ operator: '>=' | '<=' }>>

function matchesThreshold(value: number, predicate: Pick<ThresholdPredicate, 'operator' | 'threshold'>): boolean {
  return predicate.operator === '>=' ? value >= predicate.threshold : value <= predicate.threshold
}

function uniqueEvidenceRefs(values: readonly PredictionVerificationObservation[]): string[] {
  return [...new Set(values.flatMap(value => value.evidenceRefId ? [value.evidenceRefId] : []))]
}

function isAsset(value: string | undefined): value is Asset {
  return predictionVerificationPolicy.supportedAssets.some(asset => asset === value)
}

function isPriceHorizon(value: string | undefined): value is PriceHorizon {
  return predictionVerificationPolicy.supportedPriceHorizons.some(horizon => horizon === value)
}

function isRegimeId(value: string): boolean {
  return (crossAssetReadingStoryIds as readonly string[]).includes(value)
}

function isFundingInterval(value: string | undefined): value is FundingInterval {
  return predictionVerificationPolicy.supportedFundingIntervals.some(interval => interval === value)
}

function isFiniteValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isCanonicalTime(value: string): boolean {
  try { return new Date(value).toISOString() === value } catch { return false }
}
