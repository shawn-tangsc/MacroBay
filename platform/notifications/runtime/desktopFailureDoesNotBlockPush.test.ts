import { describe, expect, it, vi } from 'vitest'

import { createDefaultNotificationRuntimeSettings } from '../contracts/notificationContracts'
import type { NotificationSubmitRequest } from '../contracts/notificationContracts'
import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { PLATFORM_NOTIFICATION_APPROVALS, PLATFORM_NOTIFICATION_EVENTS } from '../contracts/platformNotificationEvents'
import { createDefaultNotificationStoreState } from '../store/notificationStore'
import type { ChannelPushHook, ChannelPushTarget } from '../delivery/channelPushPort'
import type { DesktopNotificationShowResult } from '../desktop/desktopNotificationAdapter'
import { createNotificationRuntime } from './notificationRuntime'
import type { NotificationStorage } from './notificationRuntime'

/**
 * 2026-12-06 21:1x：读者报「自动生成的日报，怎么不会给我触发推送手机了」。
 *
 * 库里那条 `briefing.ready`（20:44:52）只有 `desktop: failed / system-rejected: 未能完成操作。
 * （UNErrorDomain错误1。）`，**没有 `push` 字段**——桌面这一跳失败，手机那一跳连记录都没有。
 *
 * 这里钉住三件（任一处被改坏就红）：
 * 1. **桌面失败不连累手机**：同一份三档都批的通知，桌面 `system-rejected` 时手机照样被点名发送；
 * 2. **各档各自记结果**：`delivery.desktop=failed` 与 `delivery.push=sent-accepted` 同时存在，
 *    不许把三档压成一个 `delivery.failed`；
 * 3. **桌面被系统拦下有可见痕迹**：提交一条 `platform.desktop.blocked`，读者在应用内看得到。
 */
const catalog = createNotificationEventCatalog({
  sources: [{
    productId: 'platform',
    events: PLATFORM_NOTIFICATION_EVENTS,
    approval: PLATFORM_NOTIFICATION_APPROVALS
  }, {
    productId: 'platform',
    events: [{
      id: 'platform.push-with-desktop',
      titleKey: 'notification.event.platform.demo-push.title',
      reasonKey: 'notification.event.platform.demo-push.reason',
      bodyKey: 'notification.event.platform.demo-push.body',
      requiresUserAction: false,
      category: 'reminder',
      requestedDisruptionLevels: ['desktop', 'channel'],
      dedupeKeyTemplate: 'desk:{key}',
      dedupeUnit: 'occurrence'
    }],
    approval: {
      'platform.push-with-desktop': { approvedDisruptionLevels: ['center', 'desktop', 'channel'], approvedBypassQuietHours: false }
    }
  }]
})

const NOW = '2026-12-06T12:44:52.000Z'

function request(key = 'one'): NotificationSubmitRequest {
  return {
    eventTypeId: 'platform.push-with-desktop',
    actions: [],
    dedupeVars: { builder: 'template', vars: { key } },
    occurredAt: NOW
  }
}

function harness(desktop: (text: unknown) => Promise<DesktopNotificationShowResult>) {
  let state = createDefaultNotificationStoreState()
  const storage: NotificationStorage = {
    read: async () => JSON.parse(JSON.stringify(state)),
    write: async (next) => { state = JSON.parse(JSON.stringify(next)) as typeof state }
  }
  const push: ChannelPushHook = vi.fn(async (_record, _content, targets: readonly ChannelPushTarget[]) => targets.map((target: ChannelPushTarget) => ({
    channelId: target.channelId,
    channelName: target.channelName,
    result: { ok: true as const, messageId: `m-${target.channelId}` }
  }))) as unknown as ChannelPushHook
  const runtime = createNotificationRuntime({
    storage,
    catalog,
    diagnostics: () => undefined,
    resolvePushChannels: async () => ({
      ok: true as const,
      channels: [{ id: 'channel-a', name: 'CHANNEL-A' }]
    }),
    getSettings: async () => ({ ...createDefaultNotificationRuntimeSettings(), desktopEnabled: true, toastEnabled: true }),
    clock: { now: () => new Date(NOW), timeZone: () => 'Asia/Shanghai' },
    getLanguage: async () => 'zh-CN',
    deliveryHooks: { push, desktop: desktop as never }
  })
  return { runtime, push, records: () => state.records }
}

const REJECTED: DesktopNotificationShowResult = { ok: false, reason: 'system-rejected: 未能完成操作。（UNErrorDomain错误1。）' }

describe('桌面这一跳失败时，手机那一跳照发', () => {
  it('still calls the push hook and records both outcomes separately', async () => {
    const { runtime, push, records } = harness(async () => REJECTED)
    const outcome = await runtime.submit(request())
    expect(outcome.kind).toBe('accepted')

    const record = records().find((item) => item.eventTypeId === 'platform.push-with-desktop')!
    // 1）桌面：如实记失败，原因原样留着（读者/支持能看见是系统拦的）。
    expect(record.delivery.desktop).toMatchObject({ state: 'failed' })
    expect(record.delivery.desktop?.reason).toContain('system-rejected')
    // 2）手机：照样被点名、照样记结果——**不许因为桌面失败就跳过**。
    expect(push).toHaveBeenCalledTimes(1)
    expect(record.delivery.push).toMatchObject({ state: 'sent-accepted' })
    // 3）三档不许压成一个：desktop 与 push 两条证据同时存在。
    expect(Object.keys(record.delivery).sort()).toEqual(['desktop', 'push'])
  })

  it('leaves a visible in-app trace when the system refuses the desktop notice', async () => {
    const { runtime, records } = harness(async () => REJECTED)
    await runtime.submit(request('two'))
    // P7：桌面没弹出来要留一条读者看得到的事实（不是只进日志）。
    const blocked = records().filter((item) => item.eventTypeId === 'platform.desktop.blocked')
    expect(blocked).toHaveLength(1)
  })
})
