import type { AgentFact } from '@platform/ai/analysis-run'
import { fact, type AnalysisDomain } from '@capabilities/shared-contracts'

import {
  DERIVATIVES_COCKPIT_CAVEATS as CAVEAT,
  DERIVATIVES_COCKPIT_FACT_METRICS as METRIC,
  DERIVATIVES_COCKPIT_SOURCE_IDS as SOURCE,
  type DerivativesCockpitReadUnavailable
} from '../contracts/cockpitFacts'
import type { CockpitReadings } from '../cockpit/readCockpitReadings'

/**
 * B10/B11：驾驶舱读数进酉鸡分析快照的投影（2026-12-26）。
 *
 * - B10 交易所真实强平：只投 `liquidation()` 的 24h 实际爆仓额与覆盖小时数（来自既有库的
 *   交易所强平桶）；**不碰估算清算带**（`queryAnalysisExtras.liquidationBands`）。
 * - B11 净头寸：投最新一小时的多 / 空 base 额，并挂「单所口径」缺口码；不改写成全市场。
 * - B11 跨所费率差：发布时读一次（读时现取，不落库），把差价与覆盖到的交易所数冻进事实。
 *
 * 每条事实带来源、observedAt 与 as-of；四态逐块判断，读不到 / 确实没有 / 非有限数分别处理，
 * 不补 0、不拿旧值顶、不拿别的资产顶。既有 `projectFundingDomain`（费率 / OI / 多空比等 A 类
 * facts）保持不动，本函数只做增量。
 */
export type DerivativesCockpitReadService = Readonly<{
  readCockpitReadings: (
    input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>
  ) => Promise<CockpitReadings | DerivativesCockpitReadUnavailable>
}>

export type DerivativesCockpitFactState = 'available' | 'empty' | 'unavailable'

export type DerivativesCockpitFactSummary = Readonly<{
  liquidation: DerivativesCockpitFactState
  netPosition: DerivativesCockpitFactState
  fundingArbitrage: DerivativesCockpitFactState
  factCount: number
}>

type BlockKey = 'liquidation' | 'netPosition' | 'fundingArbitrage'
type Blocks = Readonly<Record<BlockKey, DerivativesCockpitFactState>>

const ASSETS = [['btc', 'BTC'], ['eth', 'ETH']] as const

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isInstant(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function isoFromBucketMs(value: unknown): string | undefined {
  if (!isFiniteNumber(value) || value <= 0) return undefined
  const ms = new Date(value)
  return Number.isFinite(ms.getTime()) ? ms.toISOString() : undefined
}

function hasReadingsShape(value: unknown, asset: 'btc' | 'eth'): value is CockpitReadings {
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (record.asset !== asset) return false
  return record.netPosition !== null && typeof record.netPosition === 'object'
    && record.liquidation !== null && typeof record.liquidation === 'object'
    && record.fundingArbitrage !== null && typeof record.fundingArbitrage === 'object'
}

function combine(states: readonly DerivativesCockpitFactState[]): DerivativesCockpitFactState {
  if (states.includes('available')) return 'available'
  if (states.includes('empty')) return 'empty'
  return 'unavailable'
}

export async function projectDerivativesCockpitFacts<TDomain extends string = AnalysisDomain>(
  input: Readonly<{
    service: DerivativesCockpitReadService
    asOf: string
    facts: AgentFact<TDomain>[]
    caveats: Set<string>
    domain?: TDomain
  }>
): Promise<DerivativesCockpitFactSummary> {
  const domain = (input.domain ?? 'funding') as TDomain
  const { service, asOf, facts, caveats } = input
  const states: DerivativesCockpitFactState[] = []
  let factCount = 0

  const push = (
    subject: string,
    metric: string,
    value: number,
    unit: string | null,
    sourceId: string,
    observedAt: string
  ): void => {
    facts.push(fact(domain, subject, metric, value, unit, sourceId, observedAt, asOf, 'comparable', 'latest', {
      identityFromEventOnly: true
    }))
    factCount += 1
  }

  const read = async (asset: 'btc' | 'eth'): Promise<CockpitReadings | undefined> => {
    try {
      const readings = await service.readCockpitReadings({ asset, asOf })
      return hasReadingsShape(readings, asset) ? readings : undefined
    } catch {
      return undefined
    }
  }

  const readingsByAsset = await Promise.all(ASSETS.map(async ([asset]) => read(asset)))

  for (const [index, [asset, subject]] of ASSETS.entries()) {
    const readings = readingsByAsset[index]
    if (readings === undefined) {
      caveats.add(CAVEAT.exchangeLiquidationUnavailable)
      caveats.add(CAVEAT.netPositionUnavailable)
      caveats.add(CAVEAT.fundingArbitrageUnavailable)
      states.push('unavailable', 'unavailable', 'unavailable')
      continue
    }

    // B10：交易所真实强平（24h 汇总 + 覆盖小时数）。
    const liquidation = readings.liquidation
    if (liquidation.state === 'ready') {
      const value = liquidation.value
      const observedAt = liquidation.asOf
      if (isFiniteNumber(value.longUsd24h) && isFiniteNumber(value.shortUsd24h)
        && isFiniteNumber(value.coverageHours) && value.coverageHours >= 0
        && isInstant(observedAt)) {
        push(subject, METRIC.liquidationLongUsd24h, value.longUsd24h, 'USD', SOURCE.exchangeLiquidation, observedAt)
        push(subject, METRIC.liquidationShortUsd24h, value.shortUsd24h, 'USD', SOURCE.exchangeLiquidation, observedAt)
        push(subject, METRIC.liquidationCoverageHours, value.coverageHours, null, SOURCE.exchangeLiquidation, observedAt)
        states.push('available')
      } else {
        caveats.add(CAVEAT.exchangeLiquidationUnavailable)
        states.push('unavailable')
      }
    } else if (liquidation.state === 'empty') {
      caveats.add(CAVEAT.exchangeLiquidationEmpty)
      states.push('empty')
    } else {
      caveats.add(CAVEAT.exchangeLiquidationUnavailable)
      states.push('unavailable')
    }

    // B11a：净头寸（最新一小时；单所口径）。
    const netPosition = readings.netPosition
    const netLatest = netPosition.state === 'ready'
      ? netPosition.value.at(-1)
      : undefined
    if (netPosition.state === 'ready' && netLatest !== undefined) {
      const observedAt = isoFromBucketMs(netLatest.bucketMs)
      if (isFiniteNumber(netLatest.netLongBase) && isFiniteNumber(netLatest.netShortBase) && observedAt !== undefined) {
        push(subject, METRIC.netPositionLongBase, netLatest.netLongBase, subject, SOURCE.positioningFlows, observedAt)
        push(subject, METRIC.netPositionShortBase, netLatest.netShortBase, subject, SOURCE.positioningFlows, observedAt)
        caveats.add(CAVEAT.netPositionSingleExchange)
        states.push('available')
      } else {
        caveats.add(CAVEAT.netPositionUnavailable)
        states.push('unavailable')
      }
    } else if (netPosition.state === 'empty'
      || (netPosition.state === 'ready' && netPosition.value.length === 0)) {
      caveats.add(CAVEAT.netPositionEmpty)
      states.push('empty')
    } else {
      caveats.add(CAVEAT.netPositionUnavailable)
      states.push('unavailable')
    }

    // B11b：跨所费率差（发布时读一次冻结，不落库）。
    const arbitrage = readings.fundingArbitrage
    if (arbitrage.state === 'ready') {
      const value = arbitrage.value
      const observedAt = arbitrage.asOf
      if (isFiniteNumber(value.spreadPp) && isFiniteNumber(value.venues)
        && Number.isInteger(value.venues) && value.venues > 0
        && isInstant(observedAt)) {
        push(subject, METRIC.fundingRateSpreadPp, value.spreadPp, 'pp', SOURCE.positioningFlows, observedAt)
        push(subject, METRIC.fundingArbitrageVenues, value.venues, null, SOURCE.positioningFlows, observedAt)
        states.push('available')
      } else {
        caveats.add(CAVEAT.fundingArbitrageUnavailable)
        states.push('unavailable')
      }
    } else if (arbitrage.state === 'empty') {
      caveats.add(CAVEAT.fundingArbitrageEmpty)
      states.push('empty')
    } else {
      caveats.add(CAVEAT.fundingArbitrageUnavailable)
      states.push('unavailable')
    }
  }

  const byBlock = (index: number): DerivativesCockpitFactState[] =>
    ASSETS.map((_, assetIndex) => states[assetIndex * 3 + index]!)
  return Object.freeze({
    liquidation: combine(byBlock(0)),
    netPosition: combine(byBlock(1)),
    fundingArbitrage: combine(byBlock(2)),
    factCount
  })
}
