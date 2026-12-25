import { describe, expect, it, vi } from 'vitest'

import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type { BloggerValueVisibility } from '../blogger-value/bloggerValueVisibility'
import { createBloggerMetricsStore } from '../store/bloggerMetricsStore'
import { runBloggerHighGrowth, type BloggerHighGrowthSources } from './bloggerHighGrowthJob'
import { INTELLIGENCE_BLOGGER_GROWTH_JOB } from '../jobs/jobIds'
import { registerBloggerHighGrowthRuntime } from './bloggerHighGrowthWiring'

function observation(observedAt: string, views: number, postedAt = '2026-12-25T06:00:00.000Z') {
  return {
    postKey: 'x-post:100', postId: '100', handle: 'EmberCN',
    url: 'https://x.com/EmberCN/status/100', postedAt,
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
  rawPost?: Readonly<{ text: string; textState: 'available' | 'unreadable'; url: string }>
}) {
  const submit = vi.fn(options.submit ?? (async (request: NotificationSubmitRequest) => ({
    kind: 'accepted' as const, recordId: 'rec-1', levels: ['center', 'channel'] as const,
    suppressedLevels: [], _request: request
  }) as never))
  const deps: BloggerHighGrowthSources = {
    now: () => options.now,
    metricsStore: () => store,
    visibility: () => visibility(options.keep ?? true),
    submitNotification: submit as never,
    ...(options.rawPost === undefined ? {} : { readRawBloggerPost: () => options.rawPost }),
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
      body: '@EmberCN 的帖子浏览增速约 6,000 次/小时',
      reason: '有一条博主帖的浏览增速达到了推送门槛。',
      reasonKind: 'internal'
    })
    expect(request.rendered?.['en-US']).toEqual({
      title: '🐵 Monkey · Blogger post view-growth alert',
      body: "@EmberCN's post is gaining about 6,000 views per hour",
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
      rawPost: { text: rawText, textState: 'available', url: 'https://x.com/EmberCN/status/100' }
    })
    await runBloggerHighGrowth(withRaw.deps)
    const request = withRaw.submit.mock.calls[0]![0] as NotificationSubmitRequest
    expect(request.rendered?.['zh-CN']?.body).toBe(
      '@EmberCN 的帖子浏览增速约 6,000 次/小时\n\nEmberCN says the new ETF approval clears the way.'
    )
    expect(request.rendered?.['en-US']?.body).toBe(
      "@EmberCN's post is gaining about 6,000 views per hour\n\nEmberCN says the new ETF approval clears the way."
    )
    expect(request.rendered?.['zh-CN']?.body).not.toContain('Second paragraph')
    expect(request.rendered?.['zh-CN']?.body).not.toContain('https://x.com')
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
})
