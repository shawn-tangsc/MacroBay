import { currentPlatformAnalysisRuntime } from '@platform/desktop/main/analysisRuntimeAssembly'

import { fundingSignFlipPolicy } from '../contracts/fundingSignFlip'
import { POSITIONING_SETTLEMENT_TRIGGER_KEY } from '../contracts/derivativesIdentity'
import { positioningGatePolicy } from '../analysis/positioningGates'
import { positioningGateAssets, type PositioningGateState } from '../analysis/positioningTriggerEvaluation'

/**
 * 戌狗定期快评（2026-12-25 用户拍板）：每个资金费率结算点（按源给的 `nextFundingTime`，通常
 * 00/08/16 UTC）自动出一份持仓与费率快评，BTC/ETH 合在一条结论里（不是每资产一份）。
 *
 * 触发走平台既有的分析运行链：由 15 分钟定位作业在结算点窗口内调平台按组入队
 * `requestGroupCorrection`，不另起 timer；一个结算点一个常驻事件组，同组已有运行即跳过，
 * 所以同一结算点只跑一份；窗口只有 15 分钟（与现有 `isSettlementReading` 同口径），
 * 应用关着或错过窗口不补跑旧结算点。触发键 `schedule.positioning.settlement` 是登记的定时键，
 * 不走事件信号的闸门/冷却/合并/30 分钟时效。
 */
export { POSITIONING_SETTLEMENT_TRIGGER_KEY }

/** 这次运行落在哪个（或哪些）结算点后的窗口内；按 `nextFundingTime - 8h` 取结算时刻，去重排序。 */
export function positioningSettlementPointsOf(state: PositioningGateState): readonly string[] {
  const asOfMs = Date.parse(state.asOf)
  if (!Number.isFinite(asOfMs)) return []
  const points = new Set<number>()
  for (const asset of positioningGateAssets) {
    const next = state.assets[asset].fundingNextSettlementAt
    if (next === undefined) continue
    const nextMs = Date.parse(next)
    if (!Number.isFinite(nextMs)) continue
    const lastSettlementMs = nextMs - fundingSignFlipPolicy.settlementMs
    if (asOfMs >= lastSettlementMs && asOfMs - lastSettlementMs <= positioningGatePolicy.windows.signalBucketMs) {
      points.add(lastSettlementMs)
    }
  }
  return Object.freeze([...points].sort((left, right) => left - right).map(ms => new Date(ms).toISOString()))
}

export type PositioningSettlementEnqueueOutcome = 'queued' | 'duplicate' | 'unavailable'

type SettlementEventGroup = Readonly<Record<string, unknown>>

type SettlementAnalysisRuntime = Readonly<{
  requestGroupCorrection?: (eventGroupId: string, triggerKey?: string, moduleId?: string) =>
    Promise<Readonly<{ eventGroupId: string; queued: true }>>
  repository?: Readonly<{
    getEventGroup?: (id: string) => unknown
    appendEventGroup?: (group: SettlementEventGroup) => void
    listRuns?: () => readonly Readonly<{ eventGroupId?: string }>[]
  }>
}>

/**
 * 一个结算点一个事件组（mergeKey 带结算时刻），同组已有运行就返回 duplicate，不重复入队。
 * 组类型沿用持仓/费率所在的 `funding` 板；moduleId 传 `open-interest` 让分析路由到戌狗
 * positioning 档（BTC/ETH 合在一条结论里）。
 */
export async function enqueuePositioningSettlementAnalysis(
  input: Readonly<{ settlementAt: string }>
): Promise<PositioningSettlementEnqueueOutcome> {
  const settlementMs = Date.parse(input.settlementAt)
  const settlementAt = new Date(settlementMs).toISOString()
  if (!Number.isFinite(settlementMs) || settlementAt !== input.settlementAt
    || settlementMs % fundingSignFlipPolicy.settlementMs !== 0) return 'unavailable'
  const runtime = currentPlatformAnalysisRuntime<SettlementAnalysisRuntime>()?.runtime
  const repository = runtime?.repository
  if (runtime?.requestGroupCorrection === undefined || repository?.getEventGroup === undefined
    || repository.appendEventGroup === undefined || repository.listRuns === undefined) return 'unavailable'
  try {
    const groupId = `mi-eg-positioning-settlement-${settlementAt}`
    if (repository.listRuns().some(run => run.eventGroupId === groupId)) return 'duplicate'
    if (repository.getEventGroup(groupId) === undefined) {
      const group: SettlementEventGroup = Object.freeze({
        id: groupId, schemaVersion: 1, status: 'open', groupType: 'funding',
        mergeKey: `positioning|settlement|${settlementAt}`,
        firstObservedAt: settlementAt, lastObservedAt: settlementAt, reviewDeadlineAt: settlementAt,
        eventRefs: [], triggerCount: 0, reviewCount: 0, currentSummaryId: null,
        supersededByGroupId: null, revision: 1, createdAt: settlementAt, updatedAt: settlementAt
      })
      repository.appendEventGroup(group)
    }
    await runtime.requestGroupCorrection(groupId, POSITIONING_SETTLEMENT_TRIGGER_KEY, 'open-interest')
    return 'queued'
  } catch {
    return 'unavailable'
  }
}
