/**
 * 产品侧薄装配（application 第九批）：来源事件接线已迁入
 * `capabilities/data-sources/application/sourceIssueWiring.ts`；这里注入本产品 id 与
 * macro-research 的新鲜度窗口。
 */
import {
  createSourceIssueWiring as createBase,
  type SourceIssueNotifier
} from '@capabilities/data-sources'
import type { RuntimeStateRecord } from '@platform/jobs'
import type {
  NotificationSubmitOutcome,
  NotificationSubmitRequest
} from '@platform/notifications/contracts/notificationContracts'
import { resolveMacroFreshnessWindowMs } from '@capabilities/macro-research'

const PRODUCT_ID = 'market-intelligence'

export function createSourceIssueWiring(deps: Readonly<{
  submit?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  defaultFreshnessMs: number
  timeZone: () => string
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>): Readonly<{
  notifier?: SourceIssueNotifier
  bindRuntimeStates: (read: () => readonly RuntimeStateRecord[]) => void
}> {
  return createBase({
    ...deps,
    productId: PRODUCT_ID,
    resolveFreshnessWindowMs: (sourceId, adapterConfig) =>
      resolveMacroFreshnessWindowMs(sourceId, adapterConfig as Record<string, unknown> | undefined)
  })
}
