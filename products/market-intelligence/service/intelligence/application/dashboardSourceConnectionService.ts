/**
 * 产品侧薄装配（application 第五批）：站点连接测试机制在
 * `capabilities/data-sources/application/dashboardSourceConnectionService.ts`；
 * 这里只注入 event-watch 的传输策略与 funds-ledger 的稳定币容器解析，并保留旧导出形状。
 */
import {
  createDashboardSourceConnectionService as createBase,
  dashboardSourceConnectionPolicy as basePolicy,
  type DashboardSourceConnectionService as BaseService
} from '@capabilities/data-sources'
import { macroCalendarTransportPolicy } from '@capabilities/event-watch/browser'
import { parseStablecoinCapitalSnapshot } from '@capabilities/funds-ledger'

export type DashboardSourceConnectionService = BaseService

export const dashboardSourceConnectionPolicy = {
  ...basePolicy,
  requestTimeoutMs: macroCalendarTransportPolicy.requestTimeoutMs,
  responseAcceptedMaxBytes: macroCalendarTransportPolicy.responseAcceptedMaxBytes,
  redirectMode: macroCalendarTransportPolicy.redirectMode
} as const

export function createDashboardSourceConnectionService(): DashboardSourceConnectionService {
  return createBase({
    transportPolicy: {
      requestTimeoutMs: macroCalendarTransportPolicy.requestTimeoutMs,
      responseAcceptedMaxBytes: macroCalendarTransportPolicy.responseAcceptedMaxBytes,
      redirectMode: macroCalendarTransportPolicy.redirectMode
    },
    parseStablecoinCore: parseStablecoinCapitalSnapshot
  })
}
