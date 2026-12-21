import { describe, expect, it, vi } from 'vitest'

import { createNotificationEventCatalog } from '@platform/notifications/contracts/notificationEventCatalog'
import type { NotificationRuntimeSettings } from '@platform/notifications/contracts/notificationContracts'
import { planNotificationSubmit } from '@platform/notifications/runtime/notificationSubmitPlan'
import { marketIntelligenceProductNotifications } from '@products/generated/productNotificationCatalogs'
import { MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS } from '@products/market-intelligence/catalogs/notificationApprovals'

import {
  buildSourceRefusalRequest,
  isPermanentRefusal,
  notifySourceRefusal,
  SOURCE_REFUSAL_SOURCE_NAME
} from '@capabilities/market-watch'

const notice = Object.freeze({ sourceId: 'realmarketapi-market', symbols: Object.freeze(['DXY']) })
const occurredAt = '2026-11-16T11:20:00.000Z'

describe('the source refusal notice', () => {
  it('is only for permanent refusals', () => {
    // 永久错误才发这条：临时失败走 source.consecutive-failed，两件事的动作不同。
    expect(isPermanentRefusal('symbol-not-supported')).toBe(true)
    for (const code of ['response-invalid', 'rate-limited', 'plan-restricted', 'transport-unavailable'] as const) {
      expect(isPermanentRefusal(code)).toBe(false)
    }
  })

  it('builds a request whose key, variant-free body and params all come from one place', () => {
    const request = buildSourceRefusalRequest(notice, occurredAt)
    expect(request).toEqual({
      eventTypeId: 'market-intelligence.source.symbol-not-supported',
      producerId: 'realmarketapi-market',
      bodyParams: { sourceName: SOURCE_REFUSAL_SOURCE_NAME, symbols: 'DXY' },
      // 键由平台展开：这里只给参数，拼法只有平台一处。
      dedupeVars: { builder: 'sourceIssue', sourceId: 'realmarketapi-market' },
      // 声明是 `requiresUserAction`：读者要做的是去数据源设置里换源或续费，与来源陈旧那条同一个动作。
      actions: [{
        id: 'open-source-settings',
        labelKey: 'notification.action.open-settings',
        kind: 'open',
        deeplink: {
          scope: 'product', productId: 'market-intelligence',
          settingsDrawer: { productId: 'market-intelligence', menuId: 'sources' },
          entityType: 'source', entityId: 'realmarketapi-market'
        }
      }],
      occurredAt
    })
  })

  /**
   * 真正的判据：这条通知**能不能被平台收下**。
   *
   * 从前这里写 `actions: []`，而声明里是 `requiresUserAction: true`——每一次提交都被平台以
   * `missing-action` 拒掉，读者一条也收不到，只有日志里每 5 分钟一条错误。所以这条用例走平台的提交
   * 计划、用产品自己的事件表与批准值，断「收下」，而不是断「字段长什么样」。
   */
  it('is accepted by the platform plan instead of being refused for a missing action', () => {
    const catalog = createNotificationEventCatalog({
      sources: [{
        productId: 'market-intelligence',
        events: marketIntelligenceProductNotifications.events,
        approval: MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS
      }]
    })
    const settings: NotificationRuntimeSettings = {
      desktopEnabled: true, toastEnabled: true, popupEnabled: false,
      push: { channelId: null }, retentionDays: 30, defaultSnoozeMinutes: 60
    }
    const plan = planNotificationSubmit({
      catalog, settings, desktopSupported: true,
      request: buildSourceRefusalRequest(notice, occurredAt),
      now: occurredAt, timeZone: 'UTC'
    })
    // 收下 = 会落一条新记录；被拒那支是 `rejected`（原因 `missing-action`）。
    expect(plan.kind).toBe('new')
  })

  it('merges several refused instruments into one sentence', () => {
    const request = buildSourceRefusalRequest({ sourceId: 'realmarketapi-market', symbols: ['DXY', 'USTEC'] }, occurredAt)
    expect(request.bodyParams?.symbols).toBe('DXY、USTEC')
    // 一条事件一条键：多只品种合并进同一条，不按品种拆成两条提醒。
    expect(request.dedupeVars).toEqual({ builder: 'sourceIssue', sourceId: 'realmarketapi-market' })
  })

  it('does nothing without a port or without a refused instrument, and never lets a submit failure reach the tick', async () => {
    expect(await notifySourceRefusal(undefined, notice, occurredAt)).toBeNull()
    expect(await notifySourceRefusal(vi.fn(), { sourceId: 'realmarketapi-market', symbols: [] }, occurredAt)).toBeNull()

    const submit = vi.fn(async () => { throw new Error('notification-center-down') })
    await expect(notifySourceRefusal(submit, notice, occurredAt)).resolves.toBeNull()
    expect(submit).toHaveBeenCalledTimes(1)
  })
})
