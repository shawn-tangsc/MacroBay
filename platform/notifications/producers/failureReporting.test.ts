import { describe, expect, it } from 'vitest'

import {
  createNotificationEventCatalog
} from '../contracts/notificationEventCatalog'
import {
  PLATFORM_NOTIFICATION_APPROVALS,
  PLATFORM_NOTIFICATION_EVENTS
} from '../contracts/platformNotificationEvents'
import { planNotificationSubmit } from '../runtime/notificationSubmitPlan'
import type { InterfaceFailureKind } from './failureReporting'
import {
  interfaceFailureRequest,
  modelCallFailureRequest,
  shouldReportInterfaceFailure,
  shouldReportModelCallFailure
} from './failureReporting'

/**
 * 两条新异常事件的生产者口径（Chief 2026-12-11 定的五条）。
 * 这里只判「该不该发、发出去长什么样」，接在调用点的是这些函数本身。
 */
const at = '2026-12-11T21:00:00.000Z'

describe('AI 模型调用失败：只在最终失败时报一次', () => {
  it('does not report while retries are still running', () => {
    expect(shouldReportModelCallFailure({ final: false, kind: 'no-result', provider: 'P', model: 'M' })).toBe(false)
    expect(modelCallFailureRequest({ final: false, kind: 'no-result', provider: 'P', model: 'M', occurredAt: at })).toBeNull()
  })

  it('never reports auth or quota errors: those have their own events', () => {
    expect(shouldReportModelCallFailure({ final: true, kind: 'auth', provider: 'P', model: 'M' })).toBe(false)
    expect(shouldReportModelCallFailure({ final: true, kind: 'quota', provider: 'P', model: 'M' })).toBe(false)
  })

  it('treats an empty output as a failure', () => {
    expect(shouldReportModelCallFailure({ final: true, kind: 'empty-output', provider: 'P', model: 'M' })).toBe(true)
  })

  it('carries only display names, never an endpoint', () => {
    const request = modelCallFailureRequest({ final: true, kind: 'no-result', provider: '示例供应商', model: '示例模型', occurredAt: at })
    expect(request).not.toBeNull()
    expect(request?.eventTypeId).toBe('platform.ai.model-call-failed')
    expect(request?.titleParams).toEqual({ service: '示例供应商' })
    expect(request?.bodyParams).toEqual({ model: '示例模型' })
    // 键里带日期：一天一条、次数由平台合并累加。
    expect(request?.dedupeVars).toEqual({ builder: 'template', vars: { service: '示例供应商', date: '2026-12-11' } })
    expect(JSON.stringify(request)).not.toContain('http')
  })
})

describe('接口调用失败：真实失败才算，没有新内容不算', () => {
  it('does not report a quiet source', () => {
    expect(shouldReportInterfaceFailure({ final: true, kind: 'no-new-content', endpoint: '某接口' })).toBe(false)
    expect(interfaceFailureRequest({ final: true, kind: 'no-new-content', endpoint: '某接口', occurredAt: at })).toBeNull()
  })

  it('reports network, timeout, non-2xx and unparsable results once final', () => {
    const kinds: InterfaceFailureKind[] = ['network', 'timeout', 'non-2xx', 'unparseable']
    for (const kind of kinds) {
      expect(shouldReportInterfaceFailure({ final: true, kind, endpoint: '某接口' })).toBe(true)
      expect(shouldReportInterfaceFailure({ final: false, kind, endpoint: '某接口' })).toBe(false)
    }
  })

  it('carries the human interface name and a day-scoped dedupe key', () => {
    const request = interfaceFailureRequest({ final: true, kind: 'timeout', endpoint: '新加坡零售销售', occurredAt: at })
    expect(request?.eventTypeId).toBe('platform.interface.call-failed')
    expect(request?.titleParams).toEqual({ endpoint: '新加坡零售销售' })
    expect(request?.dedupeVars).toEqual({ builder: 'template', vars: { endpoint: '新加坡零售销售', date: '2026-12-11' } })
    expect(JSON.stringify(request)).not.toMatch(/https?:|\b\d{3}\b/)
  })
})

describe('两条失败事件不被提交计划器拒收', () => {
  // 实测缺陷：声明写了 requiresUserAction: true，两个 producer 却交 actions: []，
  // 计划器按 missing-action 整条拒收，读者永远收不到这两类失败通知。
  const catalog = createNotificationEventCatalog({
    sources: [{ productId: 'platform', events: PLATFORM_NOTIFICATION_EVENTS, approval: PLATFORM_NOTIFICATION_APPROVALS }]
  })
  const settings = {
    desktopEnabled: true, toastEnabled: true, popupEnabled: false,
    push: { channelId: 'channel-1' }, retentionDays: 30, defaultSnoozeMinutes: 60
  }

  it('submits both through the real catalog and lands as new records with a named open action', () => {
    const requests = [
      modelCallFailureRequest({ final: true, kind: 'no-result', provider: '示例供应商', model: '示例模型', occurredAt: at }),
      interfaceFailureRequest({ final: true, kind: 'network', endpoint: 'example.test', occurredAt: at })
    ]
    for (const request of requests) {
      expect(request).not.toBeNull()
      if (request === null) continue
      const plan = planNotificationSubmit({
        catalog, settings, desktopSupported: true, now: at, timeZone: 'UTC', request
      })
      expect(plan.kind, request.eventTypeId).toBe('new')
      expect(request.actions).toHaveLength(1)
      expect(request.actions[0]).toMatchObject({ kind: 'open', labelKey: 'notification.action.open-settings' })
      expect(request.actions[0]?.deeplink?.settingsSectionId).toBeTruthy()
    }
  })
})
