import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import {
  isMacroMarketSnapshotQuery, macroMarketSnapshotPublicPolicy, parseMacroMarketSnapshot,
  type MacroMarketSnapshotView
} from '../contracts/macroMarketSnapshotContracts'
import {
  dashboardFeedStatusPublicPolicy, isDashboardFeedStatusQuery, parseDashboardFeedStatus,
  type DashboardFeedStatusView
} from '../contracts/dashboardFeedStatusContracts'
import type { MacroMarketSnapshot } from '../macro-market/macroMarketSnapshotQuery'
import type { DashboardFeedStatusQuery } from '../macro-market/dashboardFeedStatusQuery'

/**
 * 美元/黄金市场快照与看板来源状态两条 IPC 的 handler（§4.1.19 ① 的 `ipc` 声明）。
 *
 * 这两条原先与宏观利率/政策路径一起长在别的能力的注册函数里，读口与契约却都归本能力；
 * 这里按方法逐个导出的 handler 供平台生成装配登记，旧注册壳由原线撤除。
 */
export type MacroMarketSnapshotIpcQuery = Readonly<{
  snapshot: (input?: { dollarSourceId?: string }) => MacroMarketSnapshot
  readiness: () => Promise<Readonly<{ enabled: boolean; hasCredential: boolean }>>
}>

export type MarketReadIpcHandler = (payload: unknown) => Promise<unknown>

/** 这条 handler 先校验空请求、再用同一份边界解析器复核快照，任何失败都收成 unavailable。 */
export function createMacroMarketSnapshotIpcHandler(query: MacroMarketSnapshotIpcQuery): MarketReadIpcHandler {
  return async payload => {
    try {
      if (!isMacroMarketSnapshotQuery(payload)) return unavailableSnapshot()
      const snapshot = query.snapshot(payload)
      // 源的启用/凭据状态只是读数旁的一行注记：读不到它不能把已经存在的水平一起抹成
      // unavailable。读失败时按未启用交出快照，读数本身仍由契约校验。
      let readiness: Readonly<{ enabled: boolean; hasCredential: boolean }> | undefined
      try {
        readiness = await query.readiness()
      } catch {
        readiness = undefined
      }
      return parseMacroMarketSnapshot({
        ...snapshot,
        source: { enabled: readiness?.enabled === true, hasCredential: readiness?.hasCredential === true }
      }) ?? unavailableSnapshot()
    } catch {
      return unavailableSnapshot()
    }
  }
}

export function createDashboardFeedStatusIpcHandler(
  query: Pick<DashboardFeedStatusQuery, 'status'>
): MarketReadIpcHandler {
  return async payload => {
    try {
      if (!isDashboardFeedStatusQuery(payload)) return unavailableFeedStatus()
      return parseDashboardFeedStatus({ state: 'available', sources: await query.status() }) ?? unavailableFeedStatus()
    } catch {
      return unavailableFeedStatus()
    }
  }
}

/** 两条读 IPC 的注册入口（仍由装配调用；handler 本体可单独登记）。 */
export function registerMacroMarketReadIpc(
  productId: string,
  register: ProductIpcRegistrar,
  query: MacroMarketSnapshotIpcQuery,
  feedStatus?: Pick<DashboardFeedStatusQuery, 'status'>
): void {
  register(productId, macroMarketSnapshotPublicPolicy.method, createMacroMarketSnapshotIpcHandler(query))
  if (feedStatus !== undefined) {
    register(productId, dashboardFeedStatusPublicPolicy.method, createDashboardFeedStatusIpcHandler(feedStatus))
  }
}

function unavailableSnapshot(): MacroMarketSnapshotView {
  return Object.freeze({ state: 'unavailable' as const })
}

function unavailableFeedStatus(): DashboardFeedStatusView {
  return Object.freeze({ state: 'unavailable' as const, reason: 'notes-unreadable' as const })
}
