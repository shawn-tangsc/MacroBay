import { describe, expect, it, vi } from 'vitest'

import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type { BloggerValueVisibility } from '../blogger-value/bloggerValueVisibility'
import { contentSigOfText } from '../contracts/bloggerValueVerdict'
import type { XBloggerWhitelistResolved } from '../contracts/xBloggerWhitelist'
import { createBloggerMetricsStore } from '../store/bloggerMetricsStore'
import { runBloggerHighGrowth, type BloggerHighGrowthSources } from './bloggerHighGrowthJob'
import { INTELLIGENCE_BLOGGER_GROWTH_JOB } from '../jobs/jobIds'
import { registerBloggerHighGrowthRuntime } from './bloggerHighGrowthWiring'

function observation(
  observedAt: string,
  views: number,
  postedAt = '2026-12-25T06:00:00.000Z',
  handle = 'EmberCN',
  postId = '100'
) {
  return {
    postKey: `x-post:${postId}`, postId, handle,
    url: `https://x.com/${handle}/status/${postId}`, postedAt,
    observedAt, source: 'media' as const, counts: { views, likes: 1 }
  }
}

function visibility(keep: boolean): BloggerValueVisibility {
  return {
    isPostKeep: () => keep,
    verdictOf: () => (keep ? 'keep' : 'drop'),
    stateOf: () => (keep ? 'keep' : 'drop')
  }
}

function sources(store: ReturnType<typeof createBloggerMetricsStore>, options: {
  now: string
  keep?: boolean
  submit?: (request: NotificationSubmitRequest) => Promise<never>
  rawPost?: Readonly<{ text: string; textState: 'available' | 'unreadable'; url: string; displayName?: string }>
  whitelist?: XBloggerWhitelistResolved | (() => XBloggerWhitelistResolved | undefined)
}) {
  const submit = vi.fn(options.submit ?? (async (request: NotificationSubmitRequest) => ({
    kind: 'accepted' as const, recordId: 'rec-1', levels: ['center', 'channel'] as const,
    suppressedLevels: [], _request: request
  }) as never))
  const defaultWhitelist: XBloggerWhitelistResolved = {
    state: 'ok',
    accounts: [{ restId: '1499656309565657089', handle: 'EmberCN', label: 'EmberCN', description: '链上数据分析博主', tier: 'kol' }],
    isDefault: false
  }
  const whitelistOption = options.whitelist
  const readWhitelist: () => XBloggerWhitelistResolved | undefined = typeof whitelistOption === 'function'
    ? whitelistOption
    : () => (whitelistOption === undefined ? defaultWhitelist : whitelistOption)
  const deps: BloggerHighGrowthSources = {
    now: () => options.now,
    metricsStore: () => store,
    visibility: () => visibility(options.keep ?? true),
    submitNotification: submit as never,
    ...(options.rawPost === undefined ? {} : { readRawBloggerPost: () => options.rawPost }),
    readWhitelist,
    log: vi.fn()
  }
  return { deps, submit }
}

describe('博主帖高增速提醒判定与手机通道', () => {
  it('6h 内达到两档阈值：手机提交终审句一次、we-media 写 triggered 账本；第二轮不重推', async () => {
    const store = createBloggerMetricsStore(':memory:')
    store.recordObservation(observation('2026-12-25T06:10:00.000Z', 0))
    store.recordObservation(observation('2026-12-25T06:20:00.000Z', 1_000))
    const { deps, submit } = sources(store, { now: '2026-12-25T06:30:00.000Z' })
    const first = await runBloggerHighGrowth(deps)
    expect(first).toMatchObject({ evaluated: 1, phoneSent: 1, weMediaTriggered: 1 })
    expect(submit).toHaveBeenCalledTimes(1)
    const request = submit.mock.calls[0]![0] as NotificationSubmitRequest
    expect(request).toMatchObject({
      eventTypeId: 'market-intelligence.x-bloggers.high-growth',
      dedupeVars: { builder: 'template', vars: { postId: '100' } },
      actions: [{
        id: 'open-blogger-post',
        kind: 'open-external',
        url: 'https://x.com/EmberCN/status/100',
        labelRef: {
          scope: 'product',
          productId: 'market-intelligence',
          key: 'notification.action.market-intelligence.open-blogger-post'
        }
      }],
      occurredAt: '2026-12-25T06:30:00.000Z'
    })
    expect(store.growthPushOf('x-post:100', 'phone')?.actionsJson).toBe(JSON.stringify(request.actions))
    expect(request.rendered?.['zh-CN']).toEqual({
      title: '🐵 申猴 · 博主帖浏览增速提醒',
      body: '链上数据分析博主的帖子浏览增速约 6,000 次/小时',
      reason: '有一条博主帖的浏览增速达到了推送门槛。',
      reasonKind: 'internal'
    })
    expect(request.rendered?.['en-US']).toEqual({
      title: '🐵 Monkey · Blogger post view-growth alert',
      body: "链上数据分析博主's post is gaining about 6,000 views per hour",
      reason: "A blogger post's view growth reached the alert threshold.",
      reasonKind: 'internal'
    })
    expect(store.growthPushOf('x-post:100', 'phone')).toMatchObject({
      state: 'sent', speedPerHour: 6_000, ageBand: '30-60m', thresholdPerHour: 4_000, notificationRecordId: 'rec-1'
    })
    expect(store.growthPushOf('x-post:100', 'we-media')).toMatchObject({
      state: 'triggered', speedPerHour: 6_000, ageBand: '30-60m', thresholdPerHour: 2_000
    })

    const second = await runBloggerHighGrowth(deps)
    expect(second).toMatchObject({ phoneSent: 0, weMediaTriggered: 0 })
    expect(submit).toHaveBeenCalledTimes(1)
    expect(store.growthPushOf('x-post:100', 'phone')?.state).toBe('sent')
    expect(store.growthPushOf('x-post:100', 'we-media')?.state).toBe('triggered')
  })

  it('身份句：CZ 用身份+名字；无 description 只用名字；白名单读失败回退 raw.displayName/泛称且不阻断；全程不含 @handle', async () => {
    const runCase = async (input: {
      handle: string
      postId: string
      whitelist: XBloggerWhitelistResolved | (() => XBloggerWhitelistResolved | undefined)
      rawPost?: Readonly<{ text: string; textState: 'available' | 'unreadable'; url: string; displayName?: string }>
    }) => {
      const store = createBloggerMetricsStore(':memory:')
      const postedAt = '2026-12-25T06:00:00.000Z'
      store.recordObservation(observation('2026-12-25T06:10:00.000Z', 0, postedAt, input.handle, input.postId))
      store.recordObservation(observation('2026-12-25T06:20:00.000Z', 1_000, postedAt, input.handle, input.postId))
      const run = sources(store, {
        now: '2026-12-25T06:30:00.000Z',
        whitelist: input.whitelist,
        ...(input.rawPost === undefined ? {} : { rawPost: input.rawPost })
      })
      expect(await runBloggerHighGrowth(run.deps)).toMatchObject({ phoneSent: 1 })
      const request = run.submit.mock.calls[0]![0] as NotificationSubmitRequest
      return { request, log: run.deps.log as ReturnType<typeof vi.fn> }
    }

    const cz = await runCase({
      handle: 'cz_binance',
      postId: '200',
      whitelist: {
        state: 'ok',
        accounts: [{ restId: '902926941413453824', handle: 'cz_binance', label: 'CZ', description: '币安创始人', tier: 'kol' }],
        isDefault: false
      }
    })
    expect(cz.request.rendered?.['zh-CN']?.body).toBe('币安创始人 CZ的帖子浏览增速约 6,000 次/小时')
    expect(cz.request.rendered?.['en-US']?.body).toBe("币安创始人 CZ's post is gaining about 6,000 views per hour")

    const noDescription = await runCase({
      handle: 'saylor',
      postId: '300',
      whitelist: {
        state: 'ok',
        accounts: [{ restId: '244647486', handle: 'saylor', label: 'Michael Saylor', tier: 'kol' }],
        isDefault: false
      }
    })
    expect(noDescription.request.rendered?.['zh-CN']?.body).toBe('Michael Saylor的帖子浏览增速约 6,000 次/小时')
    expect(noDescription.request.rendered?.['en-US']?.body).toBe("Michael Saylor's post is gaining about 6,000 views per hour")

    const errorState = await runCase({
      handle: 'EmberCN',
      postId: '400',
      whitelist: { state: 'error', reason: 'unreadable' },
      rawPost: { text: '', textState: 'unreadable', url: 'https://x.com/EmberCN/status/400', displayName: '余烬' }
    })
    expect(errorState.request.rendered?.['zh-CN']?.body).toBe('余烬的帖子浏览增速约 6,000 次/小时')

    const readThrows = await runCase({
      handle: 'EmberCN',
      postId: '500',
      whitelist: () => { throw new Error('disk down') }
    })
    expect(readThrows.request.rendered?.['zh-CN']?.body).toBe('一位博主的帖子浏览增速约 6,000 次/小时')
    expect(readThrows.request.rendered?.['en-US']?.body).toBe("A blogger's post is gaining about 6,000 views per hour")
    expect(readThrows.log).toHaveBeenCalledWith(
      'warn',
      'Blogger high-growth whitelist read failed',
      expect.objectContaining({ marker: 'mi.blogger-growth-push', reason: 'disk down' })
    )

    const cases = [
      { handle: 'cz_binance', request: cz.request },
      { handle: 'saylor', request: noDescription.request },
      { handle: 'EmberCN', request: errorState.request },
      { handle: 'EmberCN', request: readThrows.request }
    ]
    for (const { handle, request } of cases) {
      for (const language of ['zh-CN', 'en-US'] as const) {
        const body = request.rendered?.[language]?.body ?? ''
        expect(body).not.toContain('@')
        expect(body).not.toContain(`@${handle}`)
      }
    }
  })

  it('两通道互不阻塞：先触发 we-media，手机未达阈值；之后手机达线仍独立推一次', async () => {
    const store = createBloggerMetricsStore(':memory:')
    store.recordObservation(observation('2026-12-25T06:10:00.000Z', 0))
    store.recordObservation(observation('2026-12-25T06:20:00.000Z', 500))
    const first = sources(store, { now: '2026-12-25T06:30:00.000Z' })
    const one = await runBloggerHighGrowth(first.deps)
    expect(one).toMatchObject({ phoneSent: 0, weMediaTriggered: 1 })
    expect(store.growthPushOf('x-post:100', 'phone')).toBeUndefined()
    expect(store.growthPushOf('x-post:100', 'we-media')?.state).toBe('triggered')

    store.recordObservation(observation('2026-12-25T06:30:00.000Z', 1_250))
    const second = sources(store, { now: '2026-12-25T06:40:00.000Z' })
    const two = await runBloggerHighGrowth(second.deps)
    expect(two).toMatchObject({ phoneSent: 1, weMediaTriggered: 0 })
    expect(second.submit).toHaveBeenCalledTimes(1)
    expect(store.growthPushOf('x-post:100', 'phone')?.state).toBe('sent')
    expect(store.growthPushOf('x-post:100', 'we-media')?.state).toBe('triggered')
  })

  it('drop/未判、缺样本、T1 过旧都不推送也不写账本', async () => {
    const store = createBloggerMetricsStore(':memory:')
    store.recordObservation(observation('2026-12-25T06:10:00.000Z', 0))
    store.recordObservation(observation('2026-12-25T06:20:00.000Z', 1_000))
    const dropped = sources(store, { now: '2026-12-25T06:30:00.000Z', keep: false })
    expect(await runBloggerHighGrowth(dropped.deps)).toMatchObject({ phoneSent: 0, weMediaTriggered: 0 })
    expect(dropped.submit).not.toHaveBeenCalled()
    expect(store.growthPushOf('x-post:100', 'phone')).toBeUndefined()
    expect(store.growthPushOf('x-post:100', 'we-media')).toBeUndefined()

    const stale = sources(store, { now: '2026-12-25T06:50:00.000Z' })
    expect(await runBloggerHighGrowth(stale.deps)).toMatchObject({ phoneSent: 0, weMediaTriggered: 0 })
    expect(stale.submit).not.toHaveBeenCalled()
  })

  it('手机提交瞬态失败保持 pending 并重试同一句；成功后 sent，不重复 claim', async () => {
    const store = createBloggerMetricsStore(':memory:')
    store.recordObservation(observation('2026-12-25T06:10:00.000Z', 0))
    store.recordObservation(observation('2026-12-25T06:20:00.000Z', 1_000))
    let calls = 0
    const flaky = sources(store, {
      now: '2026-12-25T06:30:00.000Z',
      submit: async () => {
        calls += 1
        if (calls === 1) throw new Error('network reset')
        return {
          kind: 'accepted', recordId: 'rec-2', levels: ['center', 'channel'], suppressedLevels: []
        } as never
      }
    })
    expect(await runBloggerHighGrowth(flaky.deps)).toMatchObject({ phonePending: 1, phoneSent: 0 })
    expect(store.growthPushOf('x-post:100', 'phone')).toMatchObject({ state: 'pending', attempts: 1 })
    const firstBody = (flaky.submit.mock.calls[0]![0] as NotificationSubmitRequest).rendered?.['zh-CN']?.body
    expect(await runBloggerHighGrowth(flaky.deps)).toMatchObject({ phoneSent: 1 })
    expect(store.growthPushOf('x-post:100', 'phone')).toMatchObject({ state: 'sent', attempts: 1, notificationRecordId: 'rec-2' })
    expect(flaky.submit).toHaveBeenCalledTimes(2)
    expect((flaky.submit.mock.calls[1]![0] as NotificationSubmitRequest).rendered?.['zh-CN']?.body).toBe(firstBody)
    expect((flaky.submit.mock.calls[1]![0] as NotificationSubmitRequest).actions)
      .toEqual((flaky.submit.mock.calls[0]![0] as NotificationSubmitRequest).actions)
  })

  it('手机成句取首段摘要与空行；两语各按 60/120 截断；重试复用同一摘要与同一动作不重算；旧 pending 无 actions_json 重试传 []', async () => {
    const store = createBloggerMetricsStore(':memory:')
    store.recordObservation(observation('2026-12-25T06:10:00.000Z', 0))
    store.recordObservation(observation('2026-12-25T06:20:00.000Z', 1_000))
    const rawText = 'EmberCN says the   new   ETF approval clears the way.\n\nSecond paragraph must not appear.'
    const withRaw = sources(store, {
      now: '2026-12-25T06:30:00.000Z',
      rawPost: { text: rawText, textState: 'available', url: 'https://x.com/EmberCN/status/100', displayName: '余烬' }
    })
    await runBloggerHighGrowth(withRaw.deps)
    const request = withRaw.submit.mock.calls[0]![0] as NotificationSubmitRequest
    expect(request.rendered?.['zh-CN']?.body).toBe(
      '链上数据分析博主 余烬的帖子浏览增速约 6,000 次/小时\n\nEmberCN says the new ETF approval clears the way.'
    )
    expect(request.rendered?.['en-US']?.body).toBe(
      "链上数据分析博主 余烬's post is gaining about 6,000 views per hour\n\nEmberCN says the new ETF approval clears the way."
    )
    expect(request.rendered?.['zh-CN']?.body).not.toContain('Second paragraph')
    expect(request.rendered?.['zh-CN']?.body).not.toContain('https://x.com')
    expect(request.rendered?.['zh-CN']?.body).not.toContain('@EmberCN')
    expect(request.rendered?.['en-US']?.body).not.toContain('@EmberCN')
    expect(request.actions).toHaveLength(1)

    // 旧 pending 行（actions_json 缺失）：重试传 actions: []，rendered_json 原样不重算。
    const legacy = createBloggerMetricsStore(':memory:')
    legacy.recordObservation(observation('2026-12-24T20:10:00.000Z', 10, '2026-12-24T20:00:00.000Z'))
    const legacyRendered = { 'zh-CN': { title: '旧标题', body: '旧句子', reason: '旧理由', reasonKind: 'internal' as const }, 'en-US': { title: 'Old', body: 'Old body', reason: 'Old reason', reasonKind: 'internal' as const } }
    legacy.claimGrowthPush({
      postKey: 'x-post:100', channel: 'phone', state: 'pending',
      speedPerHour: 5_000, ageBand: '0-30m', thresholdPerHour: 1_500,
      t0ObservedAt: '2026-12-24T20:05:00.000Z', t1ObservedAt: '2026-12-24T20:10:00.000Z',
      renderedJson: JSON.stringify(legacyRendered), now: '2026-12-24T20:10:00.000Z'
    })
    const legacySources = sources(legacy, { now: '2026-12-24T20:20:00.000Z' })
    await runBloggerHighGrowth(legacySources.deps)
    const legacyRequest = legacySources.submit.mock.calls[0]![0] as NotificationSubmitRequest
    expect(legacyRequest.rendered).toEqual(legacyRendered)
    expect(legacyRequest.actions).toEqual([])
  })

  it('同一段原帖正文：zh 摘要截到 60 码点含省略号，en 保留到 120 码点', async () => {
    const store = createBloggerMetricsStore(':memory:')
    store.recordObservation(observation('2026-12-25T06:10:00.000Z', 0))
    store.recordObservation(observation('2026-12-25T06:20:00.000Z', 1_000))
    const rawText = `${'长'.repeat(70)}\n\n第二段不出现`
    const withRaw = sources(store, {
      now: '2026-12-25T06:30:00.000Z',
      rawPost: { text: rawText, textState: 'available', url: 'https://x.com/EmberCN/status/100' }
    })
    await runBloggerHighGrowth(withRaw.deps)
    const request = withRaw.submit.mock.calls[0]![0] as NotificationSubmitRequest
    const zhExcerpt = request.rendered?.['zh-CN']?.body.split('\n\n')[1]
    const enExcerpt = request.rendered?.['en-US']?.body.split('\n\n')[1]
    expect(Array.from(zhExcerpt ?? '')).toHaveLength(60)
    expect(zhExcerpt?.endsWith('…')).toBe(true)
    expect(enExcerpt).toBe('长'.repeat(70))
    expect(request.rendered?.['zh-CN']?.body).not.toContain('第二段')
  })

  it('actions_json 形状非法（单形/混合/多于一个）整体回落 [] 并 warn，通知仍按原句发出', async () => {
    const validAction = {
      id: 'open-blogger-post',
      kind: 'open-external',
      url: 'https://x.com/EmberCN/status/100',
      labelRef: {
        scope: 'product',
        productId: 'market-intelligence',
        key: 'notification.action.market-intelligence.open-blogger-post'
      }
    }
    const cases: readonly unknown[] = [
      [{ id: 'open-blogger-post', kind: 'open-external', url: 'http://x.com/a', labelRef: validAction.labelRef }],
      [{ id: 'missing-url', kind: 'open-external', labelRef: validAction.labelRef }],
      [{ ...validAction, labelRef: { ...validAction.labelRef, productId: 'other-product' } }],
      [{ ...validAction, extra: true }],
      [validAction, validAction],
      [validAction, { id: 'other', kind: 'open' }]
    ]
    for (const actionsJson of cases) {
      const store = createBloggerMetricsStore(':memory:')
      store.recordObservation(observation('2026-12-25T06:10:00.000Z', 0))
      store.recordObservation(observation('2026-12-25T06:20:00.000Z', 1_000))
      const rendered = {
        'zh-CN': { title: 'T', body: '冻结的句子', reason: '理由', reasonKind: 'internal' as const },
        'en-US': { title: 'T', body: 'Frozen body', reason: 'Reason', reasonKind: 'internal' as const }
      }
      store.claimGrowthPush({
        postKey: 'x-post:100', channel: 'phone', state: 'pending',
        speedPerHour: 6_000, ageBand: '30-60m', thresholdPerHour: 4_000,
        t0ObservedAt: '2026-12-25T06:10:00.000Z', t1ObservedAt: '2026-12-25T06:20:00.000Z',
        renderedJson: JSON.stringify(rendered), actionsJson: JSON.stringify(actionsJson),
        now: '2026-12-25T06:20:00.000Z'
      })
      const retry = sources(store, { now: '2026-12-25T06:30:00.000Z' })
      const result = await runBloggerHighGrowth(retry.deps)
      expect(result, JSON.stringify(actionsJson)).toMatchObject({ phoneSent: 1, phoneFailed: 0 })
      const request = retry.submit.mock.calls[0]![0] as NotificationSubmitRequest
      expect(request.actions, JSON.stringify(actionsJson)).toEqual([])
      expect(request.rendered).toEqual(rendered)
      expect(retry.deps.log).toHaveBeenCalledWith(
        'warn',
        'Blogger high-growth actions_json malformed',
        expect.objectContaining({ postKey: 'x-post:100', reason: 'invalid-action-shape' })
      )
      expect(store.growthPushOf('x-post:100', 'phone')?.state).toBe('sent')
    }
  })

  it('pending 手机行超过 6h 置 failed(expired-6h) 不补推', async () => {
    const store = createBloggerMetricsStore(':memory:')
    store.recordObservation(observation('2026-12-24T20:10:00.000Z', 10, '2026-12-24T20:00:00.000Z'))
    store.claimGrowthPush({
      postKey: 'x-post:100', channel: 'phone', state: 'pending',
      speedPerHour: 5_000, ageBand: '0-30m', thresholdPerHour: 1_500,
      t0ObservedAt: '2026-12-24T20:05:00.000Z', t1ObservedAt: '2026-12-24T20:10:00.000Z',
      renderedJson: JSON.stringify({ 'zh-CN': { title: 't', body: 'b', reason: 'r' }, 'en-US': { title: 't', body: 'b', reason: 'r' } }),
      now: '2026-12-24T20:10:00.000Z'
    })
    const expired = sources(store, { now: '2026-12-25T03:00:00.000Z' })
    expect(await runBloggerHighGrowth(expired.deps)).toMatchObject({ phoneFailed: 1, phoneSent: 0 })
    expect(store.growthPushOf('x-post:100', 'phone')).toMatchObject({ state: 'failed', lastError: 'expired-6h' })
    expect(expired.submit).not.toHaveBeenCalled()
  })
})

describe('registerBloggerHighGrowthRuntime 装配守卫', () => {
  it('registers the growth handler and 5-minute interval schedule; dispose removes the schedule', () => {
    const handlers = new Map<string, unknown>()
    const schedules = new Map<string, unknown>()
    const jobRuntime = {
      registerHandler: (id: string, handler: unknown) => { handlers.set(id, handler) },
      setSchedule: (definition: { id: string }) => { schedules.set(definition.id, definition) },
      removeSchedule: (id: string) => { schedules.delete(id) }
    }
    const handle = registerBloggerHighGrowthRuntime({
      jobRuntime: jobRuntime as never,
      ports: { now: () => '2026-12-25T06:30:00.000Z', log: vi.fn() } as never,
      self: () => undefined
    })
    expect(handlers.has(INTELLIGENCE_BLOGGER_GROWTH_JOB)).toBe(true)
    expect(schedules.get(INTELLIGENCE_BLOGGER_GROWTH_JOB)).toMatchObject({
      id: INTELLIGENCE_BLOGGER_GROWTH_JOB,
      owner: 'capability',
      capabilityId: 'intelligence',
      handlerId: INTELLIGENCE_BLOGGER_GROWTH_JOB,
      audience: 'internal',
      trigger: { kind: 'interval', intervalMs: 5 * 60 * 1000, anchor: 'lastComplete' },
      payload: {}
    })
    handle.dispose()
    expect(schedules.has(INTELLIGENCE_BLOGGER_GROWTH_JOB)).toBe(false)
  })

  it('wiring 读当前有效白名单与 raw displayName：白名单文件缺失走默认名单，推送句带身份与名字且不含 @handle', async () => {
    const store = createBloggerMetricsStore(':memory:')
    const postedAt = '2026-12-25T06:00:00.000Z'
    store.recordObservation(observation('2026-12-25T06:10:00.000Z', 0, postedAt))
    store.recordObservation(observation('2026-12-25T06:20:00.000Z', 1_000, postedAt))
    const text = 'EmberCN says the ETF approval clears the way.'
    const rawRecord = {
      rawRecordId: 'raw-1',
      externalId: '100',
      sourceUrl: 'https://x.com/EmberCN/status/100',
      publishedAt: postedAt,
      payloadMetaJson: JSON.stringify({ handle: 'EmberCN', displayName: '余烬' })
    }
    const rawStore = {
      listBySourceId: () => [rawRecord],
      findBySourceDedupeKey: () => rawRecord,
      readPayloadBody: () => ({
        state: 'inline' as const,
        body: JSON.stringify({
          kind: 'x-blogger-post',
          id: '100',
          handle: 'EmberCN',
          displayName: '余烬',
          url: 'https://x.com/EmberCN/status/100',
          postedAt,
          text
        })
      })
    }
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({
      kind: 'accepted' as const, recordId: 'rec-wiring', levels: ['center', 'channel'] as const, suppressedLevels: []
    }))
    const handle = registerBloggerHighGrowthRuntime({
      jobRuntime: { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn() } as never,
      ports: { now: () => '2026-12-25T06:30:00.000Z', log: vi.fn(), notifications: { submit } } as never,
      self: () => ({
        bloggerMetricsStore: store,
        bloggerValueStore: { getVerdict: () => ({ verdict: 'keep', contentSig: contentSigOfText(text) }) },
        rawRecordStore: rawStore,
        ipc: {
          xBloggerWhitelist: {
            readResult: () => ({ state: 'missing' as const }),
            defaults: () => [{
              restId: '1499656309565657089', handle: 'EmberCN', label: 'EmberCN', description: '链上数据分析博主', tier: 'kol' as const
            }],
            resolve: vi.fn(),
            save: vi.fn()
          }
        }
      }) as never
    })
    expect(await handle.run()).toMatchObject({ evaluated: 1, phoneSent: 1 })
    const request = submit.mock.calls[0]![0] as NotificationSubmitRequest
    expect(request.rendered?.['zh-CN']?.body).toBe(
      `链上数据分析博主 余烬的帖子浏览增速约 6,000 次/小时\n\n${text}`
    )
    expect(request.rendered?.['zh-CN']?.body).not.toContain('@EmberCN')
    expect(request.rendered?.['en-US']?.body).not.toContain('@EmberCN')
    expect(request.actions).toEqual([expect.objectContaining({ url: 'https://x.com/EmberCN/status/100' })])
  })
})
