import { afterEach, describe, expect, it } from 'vitest'

import {
  configurePosterPublish,
  type PosterPublishOutcome
} from '@platform/channels/channelPosterPublishRegistry'

import { createNotificationEventCatalog } from '@platform/notifications/contracts/notificationEventCatalog'
import type { NotificationDeliveryContent } from '@platform/notifications/runtime/notificationRouting'
import type { NotificationRuntimeSettings } from '@platform/notifications/contracts/notificationContracts'
import { PLATFORM_NOTIFICATION_APPROVALS, PLATFORM_NOTIFICATION_EVENTS } from '@platform/notifications/contracts/platformNotificationEvents'
import { createNotificationRuntime, type NotificationStorage } from '@platform/notifications/runtime/notificationRuntime'

import { briefingTimeLabel, notifyDailyBriefing } from '@capabilities/briefing'
import { briefingNotificationEvents } from '../notifications/events'

/** 测试夹具：与产品签署表同值的简报事件批准（产品签署表在 `notificationApprovals.signedTable.test.ts` 另钉）。 */
const briefingNotificationApproval = {
  'market-intelligence.briefing.failed': { approvedDisruptionLevels: ['center', 'toast', 'desktop'], approvedBypassQuietHours: false },
  'market-intelligence.briefing.ready': { approvedDisruptionLevels: ['center', 'channel', 'desktop'], approvedBypassQuietHours: false },
  'market-intelligence.timezone.invalid': { approvedDisruptionLevels: ['center', 'toast', 'desktop'], approvedBypassQuietHours: false },
  'market-intelligence.analysis.conclusion': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false },
  'market-intelligence.analysis.failed': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false }
} as const
import { briefingPushEditionId, publishBriefingToPhone } from '@capabilities/briefing'

/**
 * 「发布这一版」的两步：**先写/更新当天的完成记录，再推那一条**。
 *
 * 这就是用户 2026-11-05 看到的那个失败的真因：库里根本没有 `briefing.ready` 记录（生产装配后来才接上），
 * 于是平台回 `redeliver-target-missing`，读者看到一句「这一版还没进通知」。所以第一条用例从
 * **空库**开始：点一次，记录出现、手机收到一次；第二次点不再多一行，也不再重发（通道已是终态）。
 *
 * 2026-12-04 20:0x 用户拿真机截图对比后定：**手动这条发出去的文字必须与自动那条逐字相同**
 * （同一个 `readyCopy` 的 title / body / reason），图跟在文字后面、图上不写字。所以这里的判据是
 * 「两个入口喂同一期 → 推到手机的那份内容逐字相等」，不是「都包含标题」。
 */

const NOW = '2026-11-05T09:30:00.000Z'
const DATE = '2026-11-05'
const input = Object.freeze({ date: DATE, locale: 'zh-CN' as const, periodId: 'default' })
const WINDOW_END = '2026-11-05T12:00:00.000Z'
const TIME_ZONE = 'Asia/Shanghai'
const LEDE = '今天的主导事件是…'

/** 一期版次的形状：`edition` 那三个字段是「这一期自己的截止与时区」，正文里那个时刻从它算。 */
const edition = Object.freeze({
  document: {
    lede: { text: LEDE },
    edition: { windowEnd: WINDOW_END, timeZone: TIME_ZONE }
  }
})

const settings: NotificationRuntimeSettings = {
  desktopEnabled: true,
  toastEnabled: false,
  popupEnabled: false,
  push: { channelId: 'telegram' },
  retentionDays: 30,
  defaultSnoozeMinutes: 60
}

type StoreState = { records: Array<Record<string, unknown>>; dailyCounters: Record<string, unknown>; subscriptions: Record<string, unknown>; pushBackoff: Record<string, unknown> }
type Pushed = Readonly<{ title: string; body: string; reason: string }>

function runtimeWithPush(options: { channels?: 'one' | 'none' } = {}) {
  let state: StoreState = { records: [], dailyCounters: {}, subscriptions: {}, pushBackoff: {} }
  let pushes = 0
  const delivered: Pushed[] = []
  const storage: NotificationStorage = {
    read: async () => JSON.parse(JSON.stringify(state)),
    write: async (next) => { state = JSON.parse(JSON.stringify(next)) as StoreState }
  }
  const runtime = createNotificationRuntime({
    storage,
    catalog: createNotificationEventCatalog({
      // 产品事件（日报已生成）的批准值：各读各的。
      sources: [
        { productId: 'platform', events: PLATFORM_NOTIFICATION_EVENTS, approval: PLATFORM_NOTIFICATION_APPROVALS },
        { productId: 'market-intelligence', events: briefingNotificationEvents, approval: briefingNotificationApproval }
      ]
    }),
    diagnostics: () => undefined,
    // 目标通道由唯一派生入口给出（技术方案 §1）：夹具给「恰好一条 runtime-ready」，与生产同形。
    resolvePushChannels: async () => (options.channels === 'none'
      ? { ok: false as const, reason: 'push-unavailable' as const, enabledChannelCount: 0, states: { 'runtime-ready': 0 }, requestedCount: 0 }
      : { ok: true as const, channels: [{ id: 'telegram', name: 'Telegram · test' }] }),
    getSettings: async () => settings,
    clock: { now: () => new Date(NOW), timeZone: () => TIME_ZONE },
    productIds: ['market-intelligence'],
    deliveryHooks: {
      // 扇出：一次调用点名 N 条通道，逐条回执（多通道方案 §2）。
      push: async (_record, content: NotificationDeliveryContent, targets) => {
        pushes += 1
        delivered.push({ title: content.title, body: content.body, reason: content.reason })
        return targets.map((target) => ({
          channelId: target.channelId,
          channelName: target.channelName,
          result: { ok: true, messageId: `m-${pushes}` }
        }))
      }
    }
  })
  return {
    submit: (request: Parameters<typeof runtime.submit>[0]) => runtime.submit(request),
    redeliver: (payload: { recordId: string; editionId: string; locale: string }) => runtime.redeliverPush(payload),
    records: () => state.records,
    pushes: () => pushes,
    delivered: () => delivered
  }
}

/** 自动那条：生产里 `dailyBriefingPublish` 提交的就是这一份（`deliver` 缺省＝真投递）。 */
function notifyAutomatic(runtime: ReturnType<typeof runtimeWithPush>) {
  return notifyDailyBriefing(runtime.submit, {
    kind: 'ready',
    date: DATE,
    periodId: 'default',
    editionId: briefingPushEditionId({ date: DATE, locale: 'zh-CN', periodId: 'default' }),
    locale: 'zh-CN',
    lede: LEDE,
    timeLabel: briefingTimeLabel(WINDOW_END, TIME_ZONE)
  }, NOW)
}

describe('publish to phone: write the record first, then push it', () => {
  it('fails closed with no runtime-ready channel: rejected, reason push-unavailable', async () => {
    const bare = runtimeWithPush({ channels: 'none' })
    const outcome = await publishBriefingToPhone({
      readEdition: async () => edition,
      submit: bare.submit,
      redeliver: bare.redeliver,
      now: () => NOW
    }, input)
    // 0 条 runtime-ready 通道 = 配置事实：这条发布入口自己先拦（`channel-missing`），
    // 运行时那一层的 `push-unavailable` 由 `pushTargetDerivation.test.ts` 钉住。
    expect(outcome).toMatchObject({ kind: 'rejected', reason: 'channel-missing' })
    expect(bare.pushes()).toBe(0)
  })

  it('publishes from an empty library: one record appears and the phone receives it once', async () => {
    const runtime = runtimeWithPush()
    const outcome = await publishBriefingToPhone({
      readEdition: async () => edition, submit: runtime.submit, redeliver: runtime.redeliver, now: () => NOW
    }, input)

    expect(outcome).toMatchObject({ kind: 'accepted', delivery: { state: 'sent-accepted' } })
    expect(runtime.pushes()).toBe(1)
    expect(runtime.records()).toHaveLength(1)
    expect(runtime.records()[0]).toMatchObject({
      eventTypeId: 'market-intelligence.briefing.ready',
      dedupeKey: `market-intelligence|briefing-ready:${DATE}:default:zh-CN`,
      edition: { editionId: `${DATE}:zh-CN:default`, locale: 'zh-CN' },
      // 手动那条也带导读：从这一版的 document 取，不是只写一条空记录。
      rendered: { 'zh-CN': { body: expect.stringContaining(LEDE) } }
    })
  })

  it('pressing again keeps one row and does not resend an already delivered channel', async () => {
    const runtime = runtimeWithPush()
    const deps = { readEdition: async () => edition, submit: runtime.submit, redeliver: runtime.redeliver, now: () => NOW }
    await publishBriefingToPhone(deps, input)
    const first = runtime.records()[0]
    const again = await publishBriefingToPhone(deps, input)

    expect(again).toMatchObject({ kind: 'accepted' })
    expect(runtime.records()).toHaveLength(1)
    // 通道已经是 delivered 终态：不再重发（多通道方案 §3：「重推只对没到终态的通道发起」）。
    expect(runtime.pushes()).toBe(1)
    // 只动投递；次数与创建时间不动。
    expect(runtime.records()[0]).toMatchObject({
      id: first?.id,
      createdAt: first?.createdAt,
      occurrenceCount: first?.occurrenceCount
    })
  })

  it('refuses an edition that is not generated: no record, no push', async () => {
    const runtime = runtimeWithPush()
    const outcome = await publishBriefingToPhone({
      readEdition: async () => undefined, submit: runtime.submit, redeliver: runtime.redeliver, now: () => NOW
    }, input)

    expect(outcome).toEqual({ kind: 'rejected', reason: 'edition-missing' })
    expect(runtime.records()).toHaveLength(0)
    expect(runtime.pushes()).toBe(0)
  })

  it('does not write a record when the platform cannot re-push it', async () => {
    const runtime = runtimeWithPush()
    const outcome = await publishBriefingToPhone({
      readEdition: async () => edition, submit: runtime.submit, redeliver: undefined, now: () => NOW
    }, input)

    expect(outcome).toEqual({ kind: 'rejected', reason: 'runtime-unavailable' })
    expect(runtime.records()).toHaveLength(0)
  })

  it('does not claim a push when the submit gave back no record', async () => {
    // 没有回执就没有可推的东西：这一档必须落「没推出去」，不许假装推了（用户 11-05 的原症状）。
    const runtime = runtimeWithPush()
    const outcome = await publishBriefingToPhone({
      readEdition: async () => edition, submit: undefined, redeliver: runtime.redeliver, now: () => NOW
    }, input)

    expect(outcome).toEqual({ kind: 'rejected', reason: 'runtime-unavailable' })
    expect(runtime.pushes()).toBe(0)
  })
})

describe('手动那条的文字与自动那条逐字相同（用户 2026-12-04 20:0x）', () => {
  it('两个入口喂同一期：推到手机的 title / body / reason 逐字相等', async () => {
    const auto = runtimeWithPush()
    await notifyAutomatic(auto)
    const byAuto = auto.delivered()[0]!

    const manual = runtimeWithPush()
    await publishBriefingToPhone({
      readEdition: async () => edition, submit: manual.submit, redeliver: manual.redeliver, now: () => NOW
    }, input)
    const byManual = manual.delivered()[0]!

    // 三件一起比：手动侧若另拼一句（只有徽记行 + 导读、或少了时刻），这里立刻不同。
    expect(byManual).toEqual(byAuto)
    // 也是读者要看到的那一句：标题是本期名字，正文里带本期自己的时刻与导读。
    expect(byManual.title).toBe('🐰 卯兔 每日简报')
    expect(byManual.body).toContain('11/05 20:00')
    expect(byManual.body).toContain(LEDE)
  })

  it('手动改语言：英文那期发的是英文那一份，不是中文', async () => {
    const auto = runtimeWithPush()
    await notifyDailyBriefing(auto.submit, {
      kind: 'ready', date: DATE, periodId: 'default', editionId: briefingPushEditionId({ date: DATE, locale: 'en-US', periodId: 'default' }),
      locale: 'en-US', lede: 'ETF flows stay negative.', timeLabel: briefingTimeLabel(WINDOW_END, TIME_ZONE)
    }, NOW)

    const manual = runtimeWithPush()
    await publishBriefingToPhone({
      readEdition: async () => ({
        document: {
          lede: { text: 'ETF flows stay negative.' },
          edition: { windowEnd: WINDOW_END, timeZone: TIME_ZONE }
        }
      }),
      submit: manual.submit, redeliver: manual.redeliver, now: () => NOW
    }, { date: DATE, locale: 'en-US', periodId: 'default' })

    expect(manual.delivered()[0]).toEqual(auto.delivered()[0])
  })
})

describe('poster route: 文字先发，图跟在后面且图上不写字', () => {
  const readEdition = async () => edition
  afterEach(() => { configurePosterPublish(null) })

  it('publishes the text first, then the poster with no caption', async () => {
    const runtime = runtimeWithPush()
    const calls: unknown[] = []
    configurePosterPublish(async (value) => {
      calls.push(value)
      return {
        kind: 'published',
        delivery: { state: 'failed', at: NOW, channels: [
          { channelId: 'channel-a', kind: 'image', state: 'sent-accepted', at: NOW },
          { channelId: 'channel-b', kind: 'image', state: 'failed', reason: 'channel-rejected', at: NOW }
        ] },
        channels: []
      } satisfies PosterPublishOutcome
    })

    const outcome = await publishBriefingToPhone({ readEdition, submit: runtime.submit, redeliver: runtime.redeliver, now: () => NOW }, { ...input, withPoster: true })

    // 文字那条先走了，而且是**自动那条的同一份字**（不是手动另拼的「徽记行 + 导读」）。
    expect(runtime.pushes()).toBe(1)
    expect(runtime.delivered()[0]!.title).toBe('🐰 卯兔 每日简报')
    expect(runtime.delivered()[0]!.body).toContain(LEDE)
    // 图那一路只发图：caption 为空——图再带一遍字，读者的聊天里就有两条一样的正文。
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ edition: input, caption: '', mode: 'image' })
    expect(outcome.kind).toBe('accepted')
    // 记录仍是那一条（额度按记录算）。
    expect(runtime.records()).toHaveLength(1)
  })

  it('sends text only when this request carried no poster, even if one is staged for the edition', async () => {
    // 路由看**本次意图**，不看暂存区里有什么：读者点「只发文字」时不许把旧海报发出去。
    const runtime = runtimeWithPush()
    let posterCalls = 0
    configurePosterPublish(async () => {
      posterCalls += 1
      return { kind: 'published', delivery: { state: 'sent-accepted', at: NOW }, channels: [] }
    })
    const outcome = await publishBriefingToPhone({ readEdition, submit: runtime.submit, redeliver: runtime.redeliver, now: () => NOW }, input)
    expect(posterCalls).toBe(0)
    expect(runtime.pushes()).toBe(1)
    expect(outcome.kind).toBe('accepted')
  })

  it('同一版第二次点：平台没有要补的通道 → 「已发过」，不是失败（用户 2026-12-04 08:45 连点三次）', async () => {
    const runtime = runtimeWithPush()
    configurePosterPublish(async () => ({ kind: 'published', nothingToSend: true, delivery: { state: 'sent-accepted', at: NOW }, channels: [] }))
    const outcome = await publishBriefingToPhone({ readEdition, submit: runtime.submit, redeliver: runtime.redeliver, now: () => NOW }, { ...input, withPoster: true })
    expect(outcome).toMatchObject({ kind: 'accepted', alreadySent: true })
  })

  it('refuses the poster instead of quietly adding it to the text when the poster was refused', async () => {
    const runtime = runtimeWithPush()
    configurePosterPublish(async () => ({ kind: 'refused', code: 'delivery-image-unavailable' }))
    const outcome = await publishBriefingToPhone({ readEdition, submit: runtime.submit, redeliver: runtime.redeliver, now: () => NOW }, { ...input, withPoster: true })
    // 原因码必须带出来：界面靠它分句（图不合规 → 劝降级；通道拒收 → 劝重试）。
    expect(outcome).toEqual({ kind: 'rejected', reason: 'poster-refused', failureCode: 'delivery-image-unavailable' })
    // 文字已经先走了（这是顺序带来的事实，记录里能查到），图这一条没发。
    expect(runtime.pushes()).toBe(1)
    expect(runtime.records()).toHaveLength(1)
  })
})
