import { describe, expect, it, vi } from 'vitest'

import { createNotificationEventCatalog } from '@platform/notifications/contracts/notificationEventCatalog'
import type { NotificationRuntimeSettings } from '@platform/notifications/contracts/notificationContracts'
import { PLATFORM_NOTIFICATION_APPROVALS, PLATFORM_NOTIFICATION_EVENTS } from '@platform/notifications/contracts/platformNotificationEvents'
import { createNotificationRuntime, type NotificationStorage } from '@platform/notifications/runtime/notificationRuntime'

import { notificationEventBodyKey } from '@platform/notifications/contracts/platformNotificationEvents'
import { BRIEFING_RABBIT_AGENT_ID, briefingAgentRoles, briefingNotificationCopy, buildBriefingNoticeRequest, monthDay, notifyDailyBriefing } from '@capabilities/briefing'
import { briefingNotificationEvents } from '../notifications/events'

/** 测试夹具：与产品签署表同值的简报事件批准（产品签署表在 `notificationApprovals.signedTable.test.ts` 另钉）。 */
const briefingNotificationApproval = {
  'market-intelligence.briefing.failed': { approvedDisruptionLevels: ['center', 'toast', 'desktop'], approvedBypassQuietHours: false },
  'market-intelligence.briefing.ready': { approvedDisruptionLevels: ['center', 'channel', 'desktop'], approvedBypassQuietHours: false },
  'market-intelligence.timezone.invalid': { approvedDisruptionLevels: ['center', 'toast', 'desktop'], approvedBypassQuietHours: false },
  'market-intelligence.analysis.conclusion': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false },
  'market-intelligence.analysis.failed': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false }
} as const
const expectedAuthor = briefingAgentRoles.find((role) => role.zodiacKey === 'dailyBriefing')?.agentId

const NOW = '2026-11-03T00:30:00.000Z'
const DATE = '2026-11-03'
/** 读者翻案恢复的完成类事件（2026-11-04）：它现在在表里，只进中心，读者在情报页勾了才推手机。 */
const READY_EVENT_ID = 'market-intelligence.briefing.ready'

const settings: NotificationRuntimeSettings = {
  desktopEnabled: true,
  toastEnabled: false,
  popupEnabled: false,
  push: { channelId: null },
  retentionDays: 30,
  defaultSnoozeMinutes: 60
}

type StoreState = {
  records: Array<Record<string, unknown>>
  dailyCounters: Record<string, unknown>
  subscriptions: Record<string, unknown>
  pushBackoff: Record<string, unknown>
}

function createRuntime(subscriptions: Record<string, unknown> = {}) {
  let state: StoreState = { records: [], dailyCounters: {}, subscriptions, pushBackoff: {} }
  const storage: NotificationStorage = {
    read: async () => JSON.parse(JSON.stringify(state)),
    write: async (next) => { state = JSON.parse(JSON.stringify(next)) as StoreState }
  }
  const runtime = createNotificationRuntime({
    storage,
    catalog: createNotificationEventCatalog({
      // 断的是产品的批准值 → 读产品自己的签署文件（平台侧只给自己的）。
      sources: [
        { productId: 'platform', events: PLATFORM_NOTIFICATION_EVENTS, approval: PLATFORM_NOTIFICATION_APPROVALS },
        { productId: 'market-intelligence', events: briefingNotificationEvents, approval: briefingNotificationApproval }
      ]
    }),
    diagnostics: () => undefined,
    getSettings: async () => settings,
    clock: { now: () => new Date(NOW), timeZone: () => 'UTC' },
    productIds: ['market-intelligence']
  })
  return { runtime, records: () => state.records }
}

describe('daily briefing notifier', () => {
  it('declares the completion notice the reader asked back, keyed by edition, and allowed on the desktop', () => {
    // 声明在表里才是可提交的前提；键带日期、期号与语言——同一天两期各一条。
    // 版本号或生成时刻仍不许混进去，否则同一版次重新生成会被当成新事件重推。
    const ready = briefingNotificationEvents.find((event) => event.id === READY_EVENT_ID)
    expect(ready).toMatchObject({
      dedupeKeyTemplate: 'briefing-ready:{date}:{periodId}:{locale}',
      dedupeUnit: 'occurrence',
      // 读者 2026-11-04 翻案恢复「完成推手机」，11-06 加桌面档；两档都申请，中心始终在。
      requestedDisruptionLevels: ['channel', 'desktop']
    })

    const catalog = createNotificationEventCatalog({
      sources: [{ productId: 'market-intelligence', events: briefingNotificationEvents, approval: briefingNotificationApproval }]
    })
    expect(catalog.has(READY_EVENT_ID)).toBe(true)
    expect(catalog.get(READY_EVENT_ID)?.approvedDisruptionLevels).toContain('center')
    expect(catalog.get(READY_EVENT_ID)?.approvedDisruptionLevels).toContain('desktop')
  })

  it('carries the poster hash outside the dedupe key, so the same day never reminds twice', async () => {
    // 海报进记录、**不进键**：掺进键里，同一天重生成就会多提醒一次（那正是这条键存在的理由）。
    const withPoster = buildBriefingNoticeRequest({
      kind: 'ready', date: DATE, periodId: 'period_x', editionId: `${DATE}:en-US:period_x`, locale: 'en-US',
      editionPoster: { contentHash: 'abcdef0123456789' }
    }, NOW)
    expect(withPoster.editionPoster).toEqual({ contentHash: 'abcdef0123456789' })
    expect(JSON.stringify(withPoster.dedupeVars)).not.toMatch(/abcdef0123456789/)
    // 海报行（#46）跟着提交走，也同样不进键；`null`（没有行）与「没传」（不知道）是两件事。
    const rows = buildBriefingNoticeRequest({
      kind: 'ready', date: DATE, periodId: 'period_x', editionId: `${DATE}:en-US:period_x`, locale: 'en-US',
      editionPosterRow: { status: 'timeout', contentHash: null, failureCode: 'poster-render-timeout' }
    }, NOW)
    expect(rows.editionPosterRow).toEqual({ status: 'timeout', contentHash: null, failureCode: 'poster-render-timeout' })
    expect(buildBriefingNoticeRequest({
      kind: 'ready', date: DATE, periodId: 'period_x', editionId: `${DATE}:en-US:period_x`, locale: 'en-US',
      editionPosterRow: null
    }, NOW).editionPosterRow).toBeNull()
    expect(buildBriefingNoticeRequest({
      kind: 'ready', date: DATE, periodId: 'period_x', editionId: `${DATE}:en-US:period_x`, locale: 'en-US'
    }, NOW)).not.toHaveProperty('editionPosterRow')
  })

  it('accepts a completion submission and keeps one row a day, so a same-day regeneration does not repeat it', async () => {
    const { runtime, records } = createRuntime()
    const request = buildBriefingNoticeRequest({ kind: 'ready', date: DATE, periodId: 'period_x', editionId: `${DATE}:en-US:period_x`, locale: 'en-US' }, NOW)

    // 键带日期 + 期号 + 语言：同一天两期各一条；版本号、生成时刻、内容哈希仍不许混进去。
    expect(request).toMatchObject({
      eventTypeId: READY_EVENT_ID,
      producerId: 'market-intelligence.dailyBriefing',
      dedupeVars: { builder: 'template', vars: { date: DATE, periodId: 'period_x', locale: 'en-US' } },
      deeplink: { scope: 'product', productId: 'market-intelligence', pageId: 'daily-briefing' },
      occurredAt: NOW
    })
    expect(JSON.stringify(request.dedupeVars)).not.toMatch(/revision|documentId|hash|generatedAt/)

    await expect(runtime.submit(request)).resolves.toMatchObject({ kind: 'accepted' })
    expect(records()).toHaveLength(1)
    expect(records()[0]).toMatchObject({
      eventTypeId: READY_EVENT_ID,
      dedupeKey: `market-intelligence|briefing-ready:${DATE}:period_x:en-US`,
      occurrenceCount: 1
    })
    // 桌面不弹：声明没有申请桌面档，批准表也不给完成类。
    expect(records()[0]?.delivery ?? {}).not.toHaveProperty('desktop')

    // 同一天重新生成：并入同一条记录（同一次「今天这一期好了」），不新增第二行、不重推。
    const firstRecordId = records()[0]?.id
    await expect(runtime.submit({ ...request, occurredAt: '2026-11-03T01:30:00.000Z' }))
      .resolves.toMatchObject({ kind: 'merged', recordId: firstRecordId })
    expect(records()).toHaveLength(1)
    expect(records()[0]).toMatchObject({
      id: firstRecordId,
      dedupeKey: `market-intelligence|briefing-ready:${DATE}:period_x:en-US`,
      // `occurrence` 粒度：同一条键的重复提交算同一次事件，次数不累加。
      occurrenceCount: 1
    })

    // 同一版次再提交一次仍并进同一行；换成同一天另一期或另一种语言，则是另一条记录。
    expect(runtime.submit({ ...request, occurredAt: '2026-11-03T01:40:00.000Z' }))
      .resolves.toMatchObject({ kind: 'merged', recordId: firstRecordId })
    await runtime.submit(buildBriefingNoticeRequest({ kind: 'ready', date: DATE, periodId: 'period_y', editionId: `${DATE}:en-US:period_y`, locale: 'en-US' }, NOW))
    await runtime.submit(buildBriefingNoticeRequest({ kind: 'ready', date: DATE, periodId: 'period_x', editionId: `${DATE}:zh-CN:period_x`, locale: 'zh-CN' }, NOW))
    expect(records()).toHaveLength(3)
  })

  it('names the two failure bodies by the declared variant and gives the reader the open action', () => {
    // N5 ②：同一 `briefing.failed` 两种文案，不是两个事件；变体名与声明的 `bodyKeyByVariant` 逐字一致。
    const notGenerated = buildBriefingNoticeRequest(
      { kind: 'failed', variant: 'not-generated', date: DATE, periodId: 'default' }, NOW)
    const editorial = buildBriefingNoticeRequest(
      { kind: 'failed', variant: 'editorial-missing', date: DATE, periodId: 'default' }, NOW)

    expect(notGenerated).toMatchObject({
      eventTypeId: 'market-intelligence.briefing.failed',
      producerId: 'market-intelligence.dailyBriefing',
      dedupeVars: { builder: 'template', vars: { date: DATE, period: 'default' } }
    })
    // 成品句子（契约 v2.56）：变体体现在**正文文字**里，不再有 bodyVariant。
    for (const request of [notGenerated, editorial]) expect(request).not.toHaveProperty('bodyVariant')
    expect(notGenerated.rendered?.['zh-CN']?.body).toContain('这一期没有生成出来')
    expect(editorial.rendered?.['zh-CN']?.body).toContain('这一期数据齐了')
    expect(editorial.rendered?.['en-US']?.body).toContain('no interpretation')
    for (const request of [notGenerated, editorial]) {
      expect(request).not.toHaveProperty('dedupeKey')
      expect(request.actions).toEqual([
        expect.objectContaining({
          // 产品动作的标签是**引用**（v2.58）：读取时按当前语言解析，切语言历史记录跟着变。
          labelRef: {
            scope: 'product',
            productId: 'market-intelligence',
            key: 'notification.action.market-intelligence.open-briefing'
          },
          kind: 'open',
          // 动作与整行都指向日报页：壳层按 pageId 解析，产品不自己拼路由。
          deeplink: { scope: 'product', productId: 'market-intelligence', pageId: 'daily-briefing' }
        })
      ])
      expect(request.deeplink).toEqual({ scope: 'product', productId: 'market-intelligence', pageId: 'daily-briefing' })
    }
  })

  it('sends the timezone notice to the settings panel the reader can actually open', () => {
    const request = buildBriefingNoticeRequest({ kind: 'timezone-invalid', date: DATE }, NOW)

    expect(request).toMatchObject({
      eventTypeId: 'market-intelligence.timezone.invalid',
      producerId: 'market-intelligence.dailyBriefing',
      dedupeVars: { builder: 'template', vars: { date: DATE } },
      deeplink: { scope: 'platform', settingsSectionId: 'preferences' },
      actions: [{
        id: 'open-time-zone-settings',
        labelKey: 'notification.action.open-settings',
        kind: 'open',
        deeplink: { scope: 'platform', settingsSectionId: 'preferences' }
      }]
    })
  })

  it('每条推送都报「我是哪个角色」：完成与失败都落到卯兔（用户 2026-12-06）', () => {
    // 手机里「回复某条推送」据此把问题交给那条推送的角色。键取自产品清单，不是中文标题——
    // 标题是展示文案会改，反解出来迟早指错人。
    const ready = buildBriefingNoticeRequest(
      { kind: 'ready', date: DATE, periodId: 'default', editionId: `${DATE}:zh-CN:default`, locale: 'zh-CN' }, NOW)
    const failures = (['not-generated', 'editorial-missing'] as const).map((variant) => buildBriefingNoticeRequest(
      { kind: 'failed', variant, date: DATE, periodId: 'default' }, NOW))

    // 2026-12-10：旧 `daily-brief-editor` 已退役，改署产出这条内容的角色——卯兔。
    const expected = expectedAuthor
    expect(expected).toBe(BRIEFING_RABBIT_AGENT_ID)
    expect(ready.sourceAgentId).toBe(expected)
    for (const request of failures) expect(request.sourceAgentId).toBe(expected)
    expect(ready.sourceAgentId).not.toMatch(/[^\x00-\x7F]/u)
  })

  it('提交之后记录上真的带着这个角色键：手机回复就是按它查人', async () => {
    const { runtime, records } = createRuntime()
    await notifyDailyBriefing((request) => runtime.submit(request), {
      kind: 'ready', date: DATE, periodId: 'default', editionId: `${DATE}:zh-CN:default`, locale: 'zh-CN'
    }, NOW)
    expect(records()[0]?.sourceAgentId).toBe(expectedAuthor)
  })

  it('不带 sourceAgentId 的提交照常被接受：缺这个字段不是失败（老调用方不受影响）', async () => {
    const { runtime } = createRuntime()
    const request = buildBriefingNoticeRequest(
      { kind: 'ready', date: DATE, periodId: 'default', editionId: `${DATE}:zh-CN:default`, locale: 'zh-CN' }, NOW)
    const { sourceAgentId: _omitted, ...withoutRole } = request
    await expect(runtime.submit(withoutRole)).resolves.toMatchObject({ kind: 'accepted' })
  })

  it('N5: two failures of one edition stay one row, and the body follows the latest run', async () => {
    const { runtime, records } = createRuntime()
    const submit = (request: Parameters<typeof runtime.submit>[0]) => runtime.submit(request)

    const first = await notifyDailyBriefing(submit, { kind: 'failed', variant: 'not-generated', date: DATE, periodId: 'default' }, NOW)
    const second = await notifyDailyBriefing(submit, { kind: 'failed', variant: 'editorial-missing', date: DATE, periodId: 'default' }, '2026-11-03T01:30:00.000Z')

    expect(first).toMatchObject({ kind: 'accepted' })
    expect(second).toMatchObject({ kind: 'merged' })
    expect(records()).toHaveLength(1)
    expect(records()[0]).toMatchObject({
      eventTypeId: 'market-intelligence.briefing.failed',
      dedupeKey: 'market-intelligence|brief-failed:2026-11-03:default',
      occurrenceCount: 2,
      // 正文取最新一次：合并后记录里的成品句子换成第二次提交的那一版。
      rendered: { 'zh-CN': { body: expect.stringContaining('这一期数据齐了') } }
    })
  })

  it('N5: a second day starts a second row — 「only one row per edition」 only means something if two editions give two', async () => {
    // 「同一天只有一行」在通知根本没发出去时也成立，所以必须配这条正向用例：
    // 换一个日期必须出现第 2 行，否则那条断言证明的只是「什么都没发生」。
    const { runtime, records } = createRuntime()
    const submit = (request: Parameters<typeof runtime.submit>[0]) => runtime.submit(request)

    await notifyDailyBriefing(submit, { kind: 'failed', variant: 'not-generated', date: '2026-11-02', periodId: 'default' }, NOW)
    await notifyDailyBriefing(submit, { kind: 'failed', variant: 'not-generated', date: DATE, periodId: 'default' }, NOW)

    expect(records()).toHaveLength(2)
    // 记录按最近时间倒序排列，所以这里排序后比键本身，不依赖存储顺序。
    expect(records().map((record) => record.dedupeKey).sort()).toEqual([
      'market-intelligence|brief-failed:2026-11-02:default',
      'market-intelligence|brief-failed:2026-11-03:default'
    ])
    for (const record of records()) expect(record.occurrenceCount).toBe(1)
  })

  it('N14: repeated detections of an unusable zone stay one centre row and never pop a desktop', async () => {
    const { runtime, records } = createRuntime()

    for (let index = 0; index < 3; index += 1) {
      await notifyDailyBriefing((request) => runtime.submit(request), { kind: 'timezone-invalid', date: DATE }, NOW)
    }

    expect(records()).toHaveLength(1)
    expect(records()[0]).toMatchObject({
      eventTypeId: 'market-intelligence.timezone.invalid',
      dedupeKey: `market-intelligence|timezone-invalid:${DATE}`,
      occurrenceCount: 1
    })
    expect(records()[0]?.delivery ?? {}).not.toHaveProperty('desktop')
  })

  it('does not fail generation when the notification port throws', async () => {
    const notified = await notifyDailyBriefing(() => { throw new Error('notification store unavailable') },
      { kind: 'failed', variant: 'not-generated', date: DATE, periodId: 'default' }, NOW)

    expect(notified).toBeNull()
  })
})

describe('the completion notice names the edition date, never "today"', () => {
  // `02` v2.129 G3：凌晨收到的"今天这一期已经生成"，读者按日历今天去列表里找，找不到。
  // 通知说的必须是**版次日期**：11/06 这一期。
  it('passes the edition day to the copy and keeps the word "today" out of it', () => {
    const request = buildBriefingNoticeRequest(
      { kind: 'ready', date: '2026-11-06', periodId: 'default', editionId: '2026-11-06:zh-CN:default', locale: 'zh-CN' }, NOW)
    // 日期 + 时刻 + 语言：读者按这三样能在列表里精确找到那一版。
    expect(request.rendered?.['zh-CN']?.body).toContain('11/06')
    expect(request.rendered?.['zh-CN']?.body).toContain('中文这一期已经生成')
    // 只交这一期自己的语言一份（契约 v2.56 的例外）；平台按 edition.locale 挑。
    expect(Object.keys(request.rendered ?? {})).toEqual(['zh-CN'])
    expect(request).not.toHaveProperty('bodyParams')
  })

  it('writes the day the way a reader reads a day', () => {
    expect(monthDay('2026-11-06')).toBe('11/06')
    // 不是 ISO 就原样透传，不许在这里编一个日期出来。
    expect(monthDay('not-a-date')).toBe('not-a-date')
  })

  it('says the same for both interface languages: a date, not "today"', () => {
    const key = notificationEventBodyKey(READY_EVENT_ID)
    const zh = briefingNotificationCopy['zh-CN'][key]
    const en = briefingNotificationCopy['en-US'][key]
    expect(zh).toContain('{date}')
    expect(zh).not.toContain('今天')
    expect(en).toContain('{date}')
    expect(en).not.toContain('Today')
  })
})

describe('the completion notice carries the edition’s own lede', () => {
  const ready = (locale: 'zh-CN' | 'en-US', lede?: string) => buildBriefingNoticeRequest({
    kind: 'ready', date: '2026-11-06', periodId: 'default',
    editionId: `2026-11-06:${locale}:default`, locale, ...(lede === undefined ? {} : { lede })
  }, NOW)

  it('puts the lede after the fact sentence, in the edition’s language, with a blank line between', () => {
    const zh = ready('zh-CN', '今天的主导事件是…')
    expect(zh.rendered?.['zh-CN']?.body).toContain('这一期已经生成。\n\n今天的主导事件是…')
    expect(Object.keys(zh.rendered ?? {})).toEqual(['zh-CN'])

    const en = ready('en-US', 'Today is led by…')
    expect(en.rendered?.['en-US']?.body).toContain('edition is ready.\n\nToday is led by…')
    expect(Object.keys(en.rendered ?? {})).toEqual(['en-US'])
  })

  it('drops the whole paragraph when the lede is empty — no blank line and no placeholder', () => {
    for (const lede of [undefined, '', '   ']) {
      const body = ready('zh-CN', lede).rendered?.['zh-CN']?.body ?? ''
      expect(body).not.toMatch(/\n\n$|暂无导读|无导读/)
      expect(body.trim()).toBe(body)
    }
  })

  it('withholds a lede that carries an action point, and records which sentence was dropped', async () => {
    // 手机上没有可点的地方：命中就整段不发。判定用平台唯一词表。
    const calls: Array<{ level: string; event: string; fields: Record<string, unknown> }> = []
    const { runtime, records } = createRuntime()
    const submit = (request: Parameters<typeof runtime.submit>[0]) => runtime.submit(request)
    await notifyDailyBriefing(submit, {
      kind: 'ready', date: DATE, periodId: 'default',
      editionId: `${DATE}:zh-CN:default`, locale: 'zh-CN', lede: '数据齐了，点开看全文。'
    }, NOW, (level, event, fields) => { calls.push({ level, event, fields: fields ?? {} }) })

    const record = records()[0] as { rendered?: { 'zh-CN'?: { body: string } } } | undefined
    expect(record?.rendered?.['zh-CN']?.body).not.toContain('点开看全文')
    expect(record?.rendered?.['zh-CN']?.body).toContain('这一期已经生成')
    expect(calls).toHaveLength(1)
    expect(calls[0]?.event).toBe('MI_DAILY_BRIEF_LEDE_WITHHELD')
    expect(calls[0]?.fields).toMatchObject({ hit: '点开', editionId: `${DATE}:zh-CN:default` })
  })
  it('the completion notice actually reaches the channel, not only the centre', async () => {
    // 2026-11-08 用户报「日报那条没推到」。在 HEAD 上复跑这条路径：真正的原因不是这条通知
    // 没排手机，而是运行时拿不到派生入口（`61dfc2d`），于是每条推送都写 `push-unavailable`。
    // 这条用例钉的是「日报完成会真的调用通道」——把那根线再剪断一次，它必须红。
    // 扇出口径：一次调用点名本次可用通道，逐条回执（多通道方案 §2）。
    const push = vi.fn(async (_record: unknown, _content: unknown, targets: readonly { channelId: string; channelName: string }[]) =>
      targets.map((target) => ({ channelId: target.channelId, channelName: target.channelName, result: { ok: true, messageId: 'm-1' } })))
    let state: StoreState = { records: [], dailyCounters: {}, subscriptions: {}, pushBackoff: {} }
    const runtime = createNotificationRuntime({
      storage: {
        read: async () => JSON.parse(JSON.stringify(state)),
        write: async (next) => { state = JSON.parse(JSON.stringify(next)) as StoreState }
      },
      catalog: createNotificationEventCatalog({
        sources: [
          { productId: 'platform', events: PLATFORM_NOTIFICATION_EVENTS, approval: PLATFORM_NOTIFICATION_APPROVALS },
          { productId: 'market-intelligence', events: briefingNotificationEvents, approval: briefingNotificationApproval }
        ]
      }),
      diagnostics: () => undefined,
      getSettings: async () => ({ ...settings, desktopEnabled: true }),
      clock: { now: () => new Date(NOW), timeZone: () => 'UTC' },
      productIds: ['market-intelligence'],
      resolvePushChannels: async () => ({ ok: true, channels: [{ id: 'channel-a', name: 'Telegram' }] }),
      deliveryHooks: { push }
    })
    const outcome = await runtime.submit(
      buildBriefingNoticeRequest({ kind: 'ready', date: DATE, periodId: 'period_x', editionId: `${DATE}:zh-CN:period_x`, locale: 'zh-CN' }, NOW)!
    )
    expect(outcome.kind).toBe('accepted')
    expect(push).toHaveBeenCalledTimes(1)
    expect((outcome as { delivery?: { push?: { state?: string } } }).delivery?.push?.state).toBe('sent-accepted')
  })
})
