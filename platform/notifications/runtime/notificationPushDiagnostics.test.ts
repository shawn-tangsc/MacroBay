import { describe, expect, it } from 'vitest'
import { singleResultHook } from '../delivery/pushHookTestSupport'

import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { createDefaultNotificationRuntimeSettings } from '../contracts/notificationContracts'
import type { NotificationDiagnosticsEntry, NotificationSubmitRequest } from '../contracts/notificationContracts'
import type { PushChannelsResolution } from '../delivery/pushChannelResolution'
import { createNotificationRuntime, type NotificationStorage } from './notificationRuntime'
import { attemptChannelPush } from './pushFanout'

/**
 * 推送失败**四种处境必须可分**（2026-11-08）。以前它们都长成读者侧一个 `push-unavailable`、
 * 日志里一行都不记：装配漏了钩子、漏了派生入口、一条通道都没配、配了但没有 `runtime-ready`。
 *
 * 读者可见的闭集不在这里扩张：这四个是**诊断码**，只进日志。
 */
const catalog = createNotificationEventCatalog({
  sources: [{
    productId: 'platform',
    events: [{
      id: 'platform.demo-push',
      titleKey: 'notification.event.platform.demo-push.title',
      reasonKey: 'notification.event.platform.demo-push.reason',
      bodyKey: 'notification.event.platform.demo-push.body',
      requiresUserAction: false,
      category: 'reminder',
      requestedDisruptionLevels: ['channel'],
      dedupeKeyTemplate: 'demo:{id}',
      dedupeUnit: 'occurrence'
    }],
    approval: { 'platform.demo-push': { approvedDisruptionLevels: ['center', 'channel'] as const, approvedBypassQuietHours: false } }
  }]
})

function request(): NotificationSubmitRequest {
  return { eventTypeId: 'platform.demo-push', actions: [], dedupeVars: { builder: 'template', vars: { id: 'one' } }, occurredAt: '2026-11-08T12:00:00.000Z' }
}

function harness(input: {
  resolution?: () => Promise<PushChannelsResolution>
  withHook?: boolean
}) {
  const diagnostics: NotificationDiagnosticsEntry[] = []
  let state: any = { records: [], dailyCounters: {}, subscriptions: {}, pushBackoff: {} }
  const storage: NotificationStorage = {
    read: async () => JSON.parse(JSON.stringify(state)),
    write: async (next) => { state = JSON.parse(JSON.stringify(next)) }
  }
  const runtime = createNotificationRuntime({
    storage,
    catalog,
    diagnostics: (entry) => diagnostics.push(entry),
    ...(input.resolution === undefined ? {} : { resolvePushChannels: input.resolution }),
    ...(input.withHook === false ? {} : { deliveryHooks: { push: singleResultHook(async () => ({ ok: true, messageId: 'm-1' })) } }),
    getSettings: async () => createDefaultNotificationRuntimeSettings(),
    clock: { now: () => new Date('2026-11-08T12:00:00.000Z'), timeZone: () => 'Asia/Shanghai' },
    getLanguage: async () => 'zh-CN'
  })
  return { runtime, diagnostics }
}

describe('push diagnostics say which of the four situations it is', () => {
  it('names a missing resolver', async () => {
    const { runtime, diagnostics } = harness({})
    await runtime.submit(request())
    expect(diagnostics.map((entry) => entry.code)).toContain('push-resolver-missing')
  })

  it('names an empty channel list, separately from a channel that is merely not ready', async () => {
    const { runtime, diagnostics } = harness({
      resolution: async () => ({ ok: false, reason: 'push-unavailable', enabledChannelCount: 0, states: {}, requestedCount: 0 })
    })
    await runtime.submit(request())
    expect(diagnostics.map((entry) => entry.code)).toContain('push-target-none')
  })

  it('names a channel that exists but is not runtime-ready, with the state histogram', async () => {
    const { runtime, diagnostics } = harness({
      resolution: async () => ({
        ok: false,
        reason: 'push-unavailable',
        enabledChannelCount: 0,
        states: { 'credential-missing': 1, 'runtime-ready': 0 },
        requestedCount: 0
      })
    })
    await runtime.submit(request())
    const entry = diagnostics.find((candidate) => candidate.code === 'push-target-not-ready')
    expect(entry).toBeDefined()
    expect(entry?.count).toBe(0)
    // 只有状态词与条数，**不含通道名与凭据**。
    expect(entry?.states).toEqual({ 'credential-missing': 1, 'runtime-ready': 0 })
  })

  it('names a missing push hook (assembly forgot the outbound port)', async () => {
    const { runtime, diagnostics } = harness({
      withHook: false,
      resolution: async () => ({ ok: true, channels: [{ id: 'channel-a', name: 'Telegram · test' }] })
    })
    await runtime.submit(request())
    expect(diagnostics.map((entry) => entry.code)).toContain('push-hook-missing')
  })
})

/**
 * 每一次手机投递都必须留下一行，**成功也留**（2026-12-08）。
 *
 * 由来：一次分析结论投递成功、库里 `delivery.push` 有回执，但日志里只有 `push-payload` 一行，
 * 没有结果行——「发出去了」与「根本没发」在终端上长得一模一样，排障只能翻库。
 * 判据是「有没有这一行」，而不是「有没有失败」：所以成功那条也必须红得起来（删掉日志行即红）。
 */
describe('push delivery leaves one line per channel, including the successful case', () => {
  it('records a sent-accepted line with the receipt id', async () => {
    const { runtime, diagnostics } = harness({
      resolution: async () => ({ ok: true, channels: [{ id: 'channel-a', name: 'Telegram · test' }] })
    })
    await runtime.submit(request())
    const line = diagnostics.find((entry) => entry.code === 'push-delivery')
    expect(line).toMatchObject({
      code: 'push-delivery',
      eventTypeId: 'platform.demo-push',
      channelId: 'channel-a',
      state: 'sent-accepted',
      attemptId: 'm-1'
    })
  })

  it('records why nothing was sent when the reader switched this event off for the phone', async () => {
    const diagnostics: NotificationDiagnosticsEntry[] = []
    // 规划层在关掉时压根不排手机，所以这一支要直调投递（严重度升级与手动重投都走这里）。
    await attemptChannelPush({
      record: {
        id: 'notification-1',
        owner: 'platform',
        sourceId: 'platform.demo-push',
        eventTypeId: 'platform.demo-push',
        state: 'unread',
        createdAt: '2026-11-08T12:00:00.000Z',
        updatedAt: '2026-11-08T12:00:00.000Z',
        severity: 'info',
        priority: 'normal',
        titleParams: { id: 'one' },
        appliedLevels: ['center', 'channel'],
        channels: ['center'],
        delivery: { push: { state: 'queued', at: '2026-11-08T12:00:00.000Z' } }
      } as any,
      delivery: { push: { state: 'queued', at: '2026-11-08T12:00:00.000Z' } },
      settings: { ...createDefaultNotificationRuntimeSettings(), channelEvents: { 'platform.demo-push': false } },
      pushBackoff: {},
      content: { title: 't', body: 'b', reason: 'r', actionLabels: {} },
      signalSeverity: undefined,
      now: () => '2026-11-08T12:00:00.000Z',
      resolvePushChannels: async () => ({ ok: true, channels: [{ id: 'channel-a', name: 'Telegram · test' }] }),
      pushHook: singleResultHook(async () => ({ ok: true, messageId: 'm-1' })),
      diagnostics: (entry) => diagnostics.push(entry)
    })
    const line = diagnostics.find((entry) => entry.code === 'push-delivery')
    expect(line).toMatchObject({ reason: 'event-channel-disabled', recordId: 'notification-1' })
  })
})
