import { snapshotFromStablecoinSeries } from '../../../contracts/stablecoinDailySeries'
import { parseStablecoinCapitalSnapshot, parseStablecoinDailyHistory, parseStablecoinTodayTotal, type StablecoinCapitalSnapshot } from './stablecoinCapitalParser'
import type { CapitalConditionsCurrentStateStore } from './stablecoinCapitalCurrentStateStore'

export type CapitalConditionsRefreshResult = Readonly<{ state: 'updated' | 'unchanged' | 'unavailable' }>

type CapitalConditionsTransportResult =
  | Readonly<{ state: 'available'; payload: unknown; acceptedBytes: number }>
  | Readonly<{ state: 'unavailable'; reason: 'response-body-too-large' | 'response-unavailable' }>

export function createCapitalConditionsRefreshService(deps: {
  isEnabled: () => Promise<boolean>
  /**
   * 两条请求：当前快照，和可选的已完成日流水。
   *
   * 实现里早就在读 `requestStablecoinHistoryPayload`（见下面 `refresh`），但类型只写了第一条——
   * 于是那条历史分支在编译期不存在：测试把这条依赖传进来会被判成「未知属性」，
   * 而真正的调用点也不可能被类型检查。补上它，让分支和类型说的是同一件事。
   */
  http: {
    requestStablecoinPayload: () => Promise<CapitalConditionsTransportResult>
    requestStablecoinHistoryPayload?: () => Promise<CapitalConditionsTransportResult>
  }
  store: CapitalConditionsCurrentStateStore
  now: () => string
}) {
  return {
    async refresh(): Promise<CapitalConditionsRefreshResult> {
      if (!await enabled(deps)) return unavailable()
      const attemptedAt = deps.now()
      const result = await requestAndParse(deps, attemptedAt)
      if (!result) {
        await deps.store.recordFailure({ attemptedAt, bodyTooLarge: false })
        return unavailable()
      }
      if (result.state === 'transport-unavailable') {
        await deps.store.recordFailure({ attemptedAt, bodyTooLarge: result.bodyTooLarge })
        return unavailable()
      }
      return deps.store.recordSuccess({ snapshot: result.snapshot, verifiedAt: attemptedAt })
    },
    async probe(): Promise<Readonly<{ state: 'available' | 'unavailable' }>> {
      if (!await enabled(deps)) return unavailable()
      const result = await requestAndParse(deps, deps.now())
      return result?.state === 'available' ? Object.freeze({ state: 'available' as const }) : unavailable()
    }
  }
}

async function enabled(deps: { isEnabled: () => Promise<boolean> }): Promise<boolean> {
  try {
    return await deps.isEnabled()
  } catch {
    return false
  }
}

async function requestAndParse(deps: {
  http: { requestStablecoinPayload: () => Promise<CapitalConditionsTransportResult>; requestStablecoinHistoryPayload?: () => Promise<CapitalConditionsTransportResult> }
}, now: string): Promise<
  | Readonly<{ state: 'available'; snapshot: StablecoinCapitalSnapshot }>
  | Readonly<{ state: 'transport-unavailable'; bodyTooLarge: boolean }>
  | undefined
> {
  try {
    const response = await deps.http.requestStablecoinPayload()
    if (response.state === 'unavailable') {
      return Object.freeze({ state: 'transport-unavailable' as const, bodyTooLarge: response.reason === 'response-body-too-large' })
    }
    const parsed = parseStablecoinCapitalSnapshot(response.payload)
    if (parsed.state !== 'available') return undefined
    // 没有逐日序列就构造不出这一版读数：宁可这一轮不可用，也不拿源端的 circulating / prev* 顶。
    if (!deps.http.requestStablecoinHistoryPayload) return undefined
    const history = await deps.http.requestStablecoinHistoryPayload()
    if (history.state === 'unavailable') return Object.freeze({ state: 'transport-unavailable' as const, bodyTooLarge: history.reason === 'response-body-too-large' })
    const dailyFlows = parseStablecoinDailyHistory(history.payload, now)
    // 「今天」那一格来自**同一条序列**（用户 2026-11-29 方案 2）：源方当天没发布就没有，不另算。
    const todayTotalUsd = parseStablecoinTodayTotal(history.payload, now)
    if (!dailyFlows) return undefined
    // 总供给与三格**全部**由这条序列派生（用户 2026-11-25/26）：源端的 circulating 与三个 prev 字段一个都不用。
    const derived = snapshotFromStablecoinSeries(dailyFlows)
    if (!derived) return undefined
    return Object.freeze({
      state: 'available' as const,
      snapshot: Object.freeze({ ...derived, ...(todayTotalUsd === undefined ? {} : { todayTotalUsd }), dailyFlows })
    })
  } catch {
    return undefined
  }
}

function unavailable(): Readonly<{ state: 'unavailable' }> {
  return Object.freeze({ state: 'unavailable' as const })
}
