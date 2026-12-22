import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'
import {
  dashboardFeedStatusPublicPolicy,
  parseDashboardFeedStatus,
  type DashboardFeedStatusView
} from '../../contracts/dashboardFeedStatusContracts'

/** The request carries no arguments; the answer is re-validated on arrival, never trusted. */
export function createDashboardFeedStatusClient() {
  return {
    async query(): Promise<DashboardFeedStatusView> {
      try {
        const result = await invokeRegisteredMethod(dashboardFeedStatusPublicPolicy.method, {})
        return parseDashboardFeedStatus(result) ?? unavailable('parse-failed')
      } catch { return unavailable('ipc-failed') }
    }
  }
}

function unavailable(reason: 'ipc-failed' | 'parse-failed'): DashboardFeedStatusView {
  // `reason` 只用于诊断（DevTools / 日志），渲染层不做任何判断。
  return Object.freeze({ state: 'unavailable' as const, reason })
}

export type DashboardFeedStatusClient = ReturnType<typeof createDashboardFeedStatusClient>
