import { snapshotFromStablecoinSeries } from '../../../contracts/stablecoinDailySeries'

import { settledSegmentDrift, type SettledSegmentDrift } from './settledSegmentDrift'
import { parseStablecoinCapitalSnapshot, parseStablecoinDailyHistory, parseStablecoinTodayTotal, type StablecoinCapitalSnapshot } from './stablecoinCapitalParser'
import type { CapitalConditionsCurrentStateStore } from './stablecoinCapitalCurrentStateStore'

/**
 * 一轮刷新的结果：状态，加上**这一轮读到的是哪一版**（2026-12-02）。
 *
 * 后三格只是给采集作业写那行日志用的，不参与任何判定：
 * - `verifiedAt`：这一轮读完的时刻。判成无变化时它也前进，而快照的 `observedAt` 不前进——
 *   2026-12-02 那天「01:50 成功了却判无变化」正是这么被看出来的。
 * - `lastDays`：序列末两天（交易日 + 那天的总供给）。卡片与源端对不上时，这两格是最快的对照。
 * - `drift`：已结算那段与上一份相比改了多少（`settledSegmentDrift`）。只记账，不进闸门、不挡写库。
 *
 * 缺席的意思是「这一轮没有可比的东西」（首轮建档、序列不足两天），不是「没有变化」。
 */
export type CapitalConditionsRefreshResult = Readonly<{
  state: 'updated' | 'unchanged' | 'unavailable'
  verifiedAt?: string
  lastDays?: readonly Readonly<{ tradingDate: string; totalUsd: number }>[]
  drift?: SettledSegmentDrift
}>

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
      // 上一份快照要在写之前读：写完就换成了这一份，比较的对象没了。
      // 读失败不挡这一轮——记不了「改了多少」，仍然要知道写没写。
      const previous = await deps.store.read().catch(() => null)
      const recorded = await deps.store.recordSuccess({ snapshot: result.snapshot, verifiedAt: attemptedAt })
      if (recorded.state === 'unavailable') return recorded
      const lastDays = lastSettledDays(result.snapshot.dailyFlows)
      return Object.freeze({
        ...recorded,
        verifiedAt: attemptedAt,
        ...(lastDays === undefined ? {} : { lastDays }),
        ...(previous?.snapshot === undefined
          ? {}
          : {
              drift: settledSegmentDrift(
                previous.snapshot.dailyFlows ?? [],
                result.snapshot.dailyFlows ?? []
              )
            })
      })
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

/** 末两天（旧→新）；不足两天就没有——一天的序列没有「末两天」可言，也不许拿同一天顶两次。 */
function lastSettledDays(flows: readonly Readonly<{ tradingDate: string; totalUsd: number }>[] | undefined): readonly Readonly<{ tradingDate: string; totalUsd: number }>[] | undefined {
  if (flows === undefined || flows.length < 2) return undefined
  return Object.freeze(flows.slice(-2).map((row) => Object.freeze({ tradingDate: row.tradingDate, totalUsd: row.totalUsd })))
}
