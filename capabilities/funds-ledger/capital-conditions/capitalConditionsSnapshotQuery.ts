import {
  capitalConditionsSnapshotPolicy,
  etfPublicSnapshotPolicy,
  isCanonicalCapitalConditionsSnapshotTime,
  isValidEtfPublicSnapshot,
  isWithinCapitalConditionsSnapshotDtoBudget
} from '../contracts/capitalConditionsQueryContracts'
import type {
  CapitalConditionsSnapshotQueryInput,
  CapitalConditionsSnapshotResult,
  EtfProjection,
  EtfPublicSnapshot
} from '../contracts/capitalConditionsQueryTypes'

import type { CapitalConditionsCurrentStateStore, CapitalConditionsSnapshotState } from './stablecoinCapitalCurrentStateStore'
import type { EtfCurrentStateStore } from '../store/etfCurrentStateStore'
import { etfWindowSource } from '../etf/etfCurrentStateWindow'

export const capitalConditionsSafeQueryPolicy = Object.freeze({
  ...capitalConditionsSnapshotPolicy,
  exactInputFields: ['asOf', 'allowStale']
})

export type CapitalConditionsSnapshotQueryResult = CapitalConditionsSnapshotResult

export function createCapitalConditionsSnapshotQueryService(deps: {
  store: CapitalConditionsCurrentStateStore
  etfStore?: EtfCurrentStateStore
  isEnabled?: () => Promise<boolean>
  /** ETF 行的陈旧窗口；由装配侧传 `marketPulsePolicy.etfStaleAfterMs`，契约里不写默认值。 */
  etfStaleAfterMs: number
}) {
  return {
    async query(input: CapitalConditionsSnapshotQueryInput): Promise<CapitalConditionsSnapshotQueryResult> {
      if (!isExactInput(input)) return unavailable()
      // ETF 投影**独立于稳定币那半**：两份数据、两个库，稳定币读不到不代表 ETF 没有。
      // 2026-12-13 之前它挂在稳定币快照的成败后面，稳定币一失败，ETF 两行就被判成 capital-gate。
      // 它仍**在同一个 try 里**：`projectEtfOf` 自己已经不会抛，但这层再兜一次——装配改错时不许
      // 让「ETF 那一侧出错」把整次资金面查询带死（2026-12-14 Chief 的口径：任何一侧都不许连坐）。
      let etf: EtfProjection | undefined
      try {
        const projection = await projectEtfOf(deps, input)
        etf = projection
        if (deps.isEnabled && !await deps.isEnabled()) return unavailable(projection)
        const state = await deps.store.read()
        const history = await deps.store.readHistory?.() ?? []
        const currentSnapshot = state?.snapshot
        const historical = input.asOf < (currentSnapshot?.verifiedAt ?? '')
          ? newestSnapshotAtOrBefore(history, input.asOf)
          : undefined
        const snapshot = historical ?? currentSnapshot
        const lastSuccessAt = snapshot?.verifiedAt ?? state?.health.lastSuccessAt
        if (!snapshot || !lastSuccessAt || !isCanonicalCapitalConditionsSnapshotTime(snapshot.observedAt) || !isCanonicalCapitalConditionsSnapshotTime(snapshot.verifiedAt) || !isCanonicalCapitalConditionsSnapshotTime(lastSuccessAt) || snapshot.observedAt > snapshot.verifiedAt || snapshot.verifiedAt !== lastSuccessAt) {
          return state ? unavailable(projection) : Object.freeze({ state: 'empty' as const, asOf: input.asOf, etf: projection })
        }
        if (input.asOf < snapshot.verifiedAt) return Object.freeze({ state: 'empty' as const, asOf: input.asOf, etf: projection })
        if (snapshot.dailyFlows && snapshot.dailyFlows.length > 0 && input.asOf.slice(0, 10) < snapshot.dailyFlows[0]!.tradingDate) {
          return Object.freeze({ state: 'empty' as const, asOf: input.asOf, etf: projection })
        }
        const ageMs = Date.parse(input.asOf) - Date.parse(lastSuccessAt)
        if (!Number.isFinite(ageMs) || ageMs < 0) return unavailable(projection)
        if (!input.allowStale && ageMs > capitalConditionsSafeQueryPolicy.maximumAgeMs) return unavailable(projection)
        if (!isValidSnapshot(snapshot)) return unavailable(projection)

        const result = Object.freeze({
          state: 'available' as const,
          asOf: input.asOf,
          etf: projection,
          coreStablecoins: Object.freeze({
            observedAt: snapshot.observedAt,
            verifiedAt: snapshot.verifiedAt,
            currentUsd: snapshot.coreCurrentUsd,
            // 盘中总供给（读者要看「今天」）。它不参与结算口径与变更判断，拿不到就缺席。
            ...(snapshot.todayTotalUsd === undefined ? {} : { todayTotalUsd: snapshot.todayTotalUsd }),
            // 窗口不足就**缺席**：缺席在界面上的意思是「暂时读不到」，不是 0。
            ...(snapshot.change1dUsd === undefined ? {} : { change1dUsd: snapshot.change1dUsd }),
            ...(snapshot.change1dPercent === undefined ? {} : { change1dPercent: snapshot.change1dPercent }),
            ...(snapshot.change7dUsd === undefined ? {} : { change7dUsd: snapshot.change7dUsd }),
            ...(snapshot.change7dPercent === undefined ? {} : { change7dPercent: snapshot.change7dPercent }),
            ...(snapshot.change30dUsd === undefined ? {} : { change30dUsd: snapshot.change30dUsd }),
            ...(snapshot.change30dPercent === undefined ? {} : { change30dPercent: snapshot.change30dPercent }),
            ...(snapshot.dailyFlows ? { dailyFlows: snapshot.dailyFlows.filter((row) => row.tradingDate <= input.asOf.slice(0, 10)) } : {})
          }),
          conclusion: snapshot.change30dUsd === 0 ? 'unavailable' as const : 'partial' as const
        })
        return isWithinCapitalConditionsSnapshotDtoBudget(result) ? result : unavailable(projection)
      } catch {
        // ETF 投影已经拿到就带上它；连投影都没走到（入参被拒之外的意外）就只报这次读失败。
        return unavailable(etf)
      }
    }
  }
}

/** ETF 投影不许把整次查询带崩：它自己失败就是「ETF 这次没读到」，稳定币那半照旧回答。 */
async function projectEtfOf(
  deps: { etfStore?: EtfCurrentStateStore; etfStaleAfterMs: number },
  input: CapitalConditionsSnapshotQueryInput
): Promise<EtfProjection> {
  if (!deps.etfStore) return Object.freeze({ state: 'unavailable' as const })
  try {
    return await projectEtf(deps.etfStore, input.asOf, deps.etfStaleAfterMs, input.allowStale === true)
  } catch {
    return Object.freeze({ state: 'unavailable' as const })
  }
}

async function projectEtf(
  store: EtfCurrentStateStore,
  asOf: string,
  etfStaleAfterMs: number,
  allowStale = false
): Promise<EtfPublicSnapshot | { state: 'unavailable' }> {
  const available = await store.readAvailable({ asOf, allowStale })
  if (available.state !== 'available') return Object.freeze({ state: 'unavailable' as const })
  const { window, verifiedAt } = available
  const dto: EtfPublicSnapshot = Object.freeze({
    state: 'available', schemaVersion: etfPublicSnapshotPolicy.schemaVersion, sourceId: etfWindowSource(window),
    windowEnd: window.windowEnd, verifiedAt,
    btc: Object.freeze({ asset: 'BTC', rows: Object.freeze(window.btc.map(({ tradingDate, netFlowUsd, observedAt }) => Object.freeze({ tradingDate, netFlowUsd, observedAt }))) }),
    eth: Object.freeze({ asset: 'ETH', rows: Object.freeze(window.eth.map(({ tradingDate, netFlowUsd, observedAt }) => Object.freeze({ tradingDate, netFlowUsd, observedAt }))) })
  })
  return isValidEtfPublicSnapshot(dto, etfStaleAfterMs) ? dto : Object.freeze({ state: 'unavailable' as const })
}

function isExactInput(value: unknown): value is CapitalConditionsSnapshotQueryInput {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length !== 0) return false
    const names = Object.getOwnPropertyNames(value)
    if (!names.every((name) => capitalConditionsSafeQueryPolicy.exactInputFields.includes(name))) return false
    const descriptor = Object.getOwnPropertyDescriptor(value, 'asOf')
    const stale = Object.getOwnPropertyDescriptor(value, 'allowStale')
    return Boolean(descriptor?.enumerable && 'value' in descriptor && isCanonicalCapitalConditionsSnapshotTime(descriptor.value) && (!stale || (stale.enumerable && 'value' in stale && typeof stale.value === 'boolean')))
  } catch {
    return false
  }
}

/**
 * The newest retained point that was already known at the instant.
 *
 * A point may answer for an instant only when it was observed and verified by then, so both
 * timestamps are checked and an entry carrying a malformed one is skipped rather than allowed to
 * win the comparison. Retention is age-based, so the winner can be a thinned point hours older than
 * the instant; the caller's freshness gate decides whether that age is acceptable.
 */
function newestSnapshotAtOrBefore(history: readonly CapitalConditionsSnapshotState[], asOf: string): CapitalConditionsSnapshotState | undefined {
  let newest: CapitalConditionsSnapshotState | undefined
  for (const entry of history) {
    if (!isCanonicalCapitalConditionsSnapshotTime(entry.verifiedAt) || !isCanonicalCapitalConditionsSnapshotTime(entry.observedAt)) continue
    if (entry.verifiedAt > asOf || entry.observedAt > asOf) continue
    if (!newest || entry.verifiedAt > newest.verifiedAt || (entry.verifiedAt === newest.verifiedAt && entry.observedAt > newest.observedAt)) newest = entry
  }
  return newest
}

function isValidSnapshot(snapshot: CapitalConditionsSnapshotState): boolean {
  return [
    snapshot.coreCurrentUsd,
    snapshot.change1dUsd,
    snapshot.change1dPercent,
    snapshot.change7dUsd,
    snapshot.change7dPercent,
    snapshot.change30dUsd,
    snapshot.change30dPercent
  ].every((value) => value === undefined || (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER))
}

function unavailable(etf?: EtfProjection): Extract<CapitalConditionsSnapshotQueryResult, { state: 'unavailable' }> {
  return Object.freeze({
    state: 'unavailable',
    failureCode: capitalConditionsSafeQueryPolicy.unavailableFailureCode,
    ...(etf === undefined ? {} : { etf })
  })
}
