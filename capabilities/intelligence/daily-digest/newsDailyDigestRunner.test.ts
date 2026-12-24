import { describe, expect, it, vi } from 'vitest'

import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import { formatPushText } from '@platform/notifications/delivery/channelPushPort'

import type { NewsMaterialRow } from '../contracts/newsMaterialFields'
import { EMPTY_NEWS_INTEREST_PROFILE } from '../contracts/newsInterestProfile'
import type { MonkeyHandoffRecord } from '../contracts/monkeyHandoff'
import type { WorthyTopicItem } from '../contracts/postCandidateSource'
import { createNewsMaterialStore, readNewsMaterialsOf } from '../store/newsMaterialStore'
import { createNewsDailyDigestStore } from '../store/newsDailyDigestStore'
import { localDateTimeOf, readBriefingListedNewsSafely, runNewsDailyDigest } from './newsDailyDigestRunner'
import type { NewsDailyDigestSources, NewsSentimentDigestHead } from './newsDailyDigestRunTypes'

const NOW = '2026-12-25T12:00:00.000Z' // Asia/Shanghai = 2026-12-25 20:00
const JUDGED_AT = '2026-12-25T10:00:00.000Z'
const LOCAL_DATE = '2026-12-25'

const accepted = (recordId = 'rec-1'): NotificationSubmitOutcome => ({
  kind: 'accepted',
  recordId,
  levels: ['center', 'channel'],
  suppressedLevels: []
})

function addJudgedNews(materialStore: ReturnType<typeof createNewsMaterialStore>, input: {
  itemId: string
  judgedAt?: string
  title: string
  titleZh?: string
  magnitude?: 'high' | 'low'
  interestRelevance?: number
}): void {
  const judgedAt = input.judgedAt ?? JUDGED_AT
  const high = input.magnitude !== 'low'
  const parts = high
    ? { s1: 3, s2: 3, s3: 2, s4: 2, s5: 3 }
    : { s1: 1, s2: 1, s3: 1, s4: 1, s5: 1 }
  const rows: NewsMaterialRow[] = [
    { itemId: input.itemId, field: 'title', source: 'scoring', textValue: input.title, at: judgedAt },
    ...(input.titleZh === undefined
      ? []
      : [{ itemId: input.itemId, field: 'title_zh', source: 'scoring' as const, textValue: input.titleZh, at: judgedAt }]),
    { itemId: input.itemId, field: 'sensitivity', source: 'interpretation', textValue: high ? 'high' : 'low', at: judgedAt },
    { itemId: input.itemId, field: 'magnitude_s1', source: 'interpretation', numValue: parts.s1, at: judgedAt },
    { itemId: input.itemId, field: 'magnitude_s2', source: 'interpretation', numValue: parts.s2, at: judgedAt },
    { itemId: input.itemId, field: 'magnitude_s3', source: 'interpretation', numValue: parts.s3, at: judgedAt },
    { itemId: input.itemId, field: 'magnitude_s4', source: 'interpretation', numValue: parts.s4, at: judgedAt },
    { itemId: input.itemId, field: 'magnitude_s5', source: 'interpretation', numValue: parts.s5, at: judgedAt },
    { itemId: input.itemId, field: 'magnitude_score', source: 'interpretation', numValue: high ? 35 : 13, at: judgedAt },
    { itemId: input.itemId, field: 'magnitude', source: 'interpretation', numValue: high ? 9 : 4, at: judgedAt },
    ...(input.interestRelevance === undefined
      ? []
      : [{ itemId: input.itemId, field: 'interest_relevance', source: 'interpretation' as const, numValue: input.interestRelevance, at: judgedAt }])
  ]
  materialStore.append(rows)
}

function leadRecord(statusId: string, handle: string, postedAt: string): MonkeyHandoffRecord {
  return {
    handoffId: `x-post:${statusId}`,
    handoffKind: 'lead',
    eventKey: `monkey:x-post:${statusId}`,
    title: `@${handle} 的观点帖`,
    subject: `@${handle}`,
    firstSeenAt: postedAt,
    dataCutoff: postedAt,
    affectedInstruments: [],
    revision: 1,
    createdAt: postedAt,
    updatedAt: postedAt,
    deliveries: { reader: 'delivered', yishe: 'delivered', chenlong: 'lead' },
    sourceKind: 'x-post',
    sourceRef: { handle: `@${handle}`, postId: statusId, postedAt },
    reason: '可能影响价格交易',
    fact: '原帖正文'
  }
}

function setup(overrides: Partial<NewsDailyDigestSources> = {}) {
  const materialStore = createNewsMaterialStore(':memory:')
  const digestStore = createNewsDailyDigestStore(':memory:')
  const sentiments = new Map<string, NewsSentimentDigestHead>()
  const submit = vi.fn(async (_request: NotificationSubmitRequest): Promise<NotificationSubmitOutcome> => accepted())
  const log = vi.fn()
  const sources: NewsDailyDigestSources = {
    now: () => NOW,
    getTimeZone: () => 'Asia/Shanghai',
    readJudgedNews: (query) => materialStore.listJudgedItems(query),
    readMaterials: (itemId) => readNewsMaterialsOf(materialStore, itemId),
    sentimentOf: (itemId) => sentiments.get(itemId),
    sourceNameOf: (sourceId) => sourceId === 'fed-rss' ? '美联储新闻稿' : undefined,
    readWorthyTopics: () => ({ state: 'available', capturedAt: NOW, stale: false, items: [] }),
    listLeadJudgments: () => [],
    handoffLeadOf: () => undefined,
    isBloggerPostKeep: () => true,
    readInterestProfile: () => EMPTY_NEWS_INTEREST_PROFILE,
    readBriefingListedNews: async () => ({ state: 'none', date: LOCAL_DATE, readAt: NOW }),
    store: digestStore,
    submitNotification: submit,
    log,
    ...overrides
  }
  return { materialStore, digestStore, sentiments, submit, log, sources }
}

describe('每日申猴情报摘要运行器', () => {
  it('三组齐：提交成品句（事件/去重键/无动作/发生时刻），按读者时区日期记 sent', async () => {
    const { materialStore, digestStore, sentiments, submit, sources } = setup({
      readWorthyTopics: () => ({
        state: 'available',
        capturedAt: NOW,
        stale: false,
        items: [{
          slug: 'fed', topicTag: '#美联储全票加息25基点', topicUrl: 'https://example.test/fed', rank: 1,
          seenCount: 1, firstSeenAt: JUDGED_AT, lastSeenAt: JUDGED_AT, newlyListed: true, rising: false,
          importance: 5, discussingCount: 990412, postReason: '重要性高、市场影响明确、处在上升期',
          interpretedAt: '2026-12-25T11:00:00.000Z'
        }]
      }),
      listLeadJudgments: () => [{
        key: 'x-post:p1', contentSig: 'p1', affects: true, reason: '利率路径仍是市场主线',
        affectedSymbols: [], gaps: [], judgedAt: '2026-12-25T10:30:00.000Z'
      }],
      handoffLeadOf: (statusId) => statusId === 'p1' ? leadRecord('p1', 'hasufl', '2026-12-25T10:00:00.000Z') : undefined
    })
    addJudgedNews(materialStore, { itemId: 'n1', title: 'Fed hikes', titleZh: '美联储全票加息 25 基点', magnitude: 'high' })
    sentiments.set('n1', {
      title: 'Fed hikes', titleZh: '美联储全票加息 25 基点', sourceId: 'fed-rss',
      publishedAt: '2026-12-25T09:00:00.000Z', storyKey: 'story-1'
    })

    const result = await runNewsDailyDigest(sources)
    expect(result).toMatchObject({ state: 'sent', localDate: LOCAL_DATE, timeZone: 'Asia/Shanghai', recordId: 'rec-1' })
    expect(submit).toHaveBeenCalledTimes(1)
    const request = submit.mock.calls[0]![0]
    expect(request).toMatchObject({
      eventTypeId: 'market-intelligence.monkey.daily-digest',
      dedupeVars: { builder: 'template', vars: { localDate: LOCAL_DATE } },
      actions: [],
      occurredAt: NOW
    })
    expect(request.rendered?.['zh-CN']?.title).toBe('🐵 申猴 · 今日情报摘要')
    expect(request.rendered?.['zh-CN']?.body).toContain('今日要闻\n1. 美联储全票加息 25 基点 · 美联储新闻稿')
    expect(request.rendered?.['zh-CN']?.body).toContain('今日热点\n1. #美联储全票加息25基点（第1 · 浏览 990,412）：重要性高、市场影响明确、处在上升期')
    expect(request.rendered?.['zh-CN']?.body).toContain('博主观点\n1. @hasufl：利率路径仍是市场主线')
    expect(request.rendered?.['en-US']?.title).toBe("🐵 Monkey · Today's intelligence digest")
    expect(digestStore.get(LOCAL_DATE, 'Asia/Shanghai')).toMatchObject({
      state: 'sent', notificationRecordId: 'rec-1', counts: { news: 1, hotTopics: 1, bloggerViews: 1 }
    })
  })

  it('博主观点只取 keep 的 x-post lead（价值门槛）；drop/未判不进摘要', async () => {
    const { materialStore, sentiments, submit, sources } = setup({
      listLeadJudgments: () => [
        {
          key: 'x-post:p1', contentSig: 'p1', affects: true, reason: '圣诞盲盒推广',
          affectedSymbols: [], gaps: [], judgedAt: '2026-12-25T10:30:00.000Z'
        },
        {
          key: 'x-post:p2', contentSig: 'p2', affects: true, reason: '利率路径仍是市场主线',
          affectedSymbols: [], gaps: [], judgedAt: '2026-12-25T10:20:00.000Z'
        }
      ],
      handoffLeadOf: (statusId) => statusId === 'p1'
        ? leadRecord('p1', 'promo', '2026-12-25T10:00:00.000Z')
        : statusId === 'p2' ? leadRecord('p2', 'hasufl', '2026-12-25T10:10:00.000Z') : undefined,
      isBloggerPostKeep: (statusId) => statusId === 'p2'
    })
    addJudgedNews(materialStore, { itemId: 'n1', title: 'Fed hikes', magnitude: 'high' })
    sentiments.set('n1', { title: 'Fed hikes', sourceId: 'fed-rss', publishedAt: '2026-12-25T09:00:00.000Z' })
    const result = await runNewsDailyDigest(sources)
    expect(result.state).toBe('sent')
    const body = submit.mock.calls[0]![0].rendered?.['zh-CN']?.body ?? ''
    expect(body).toContain('博主观点\n1. @hasufl：利率路径仍是市场主线')
    expect(body).not.toContain('promo')
    expect(body).not.toContain('圣诞盲盒推广')
  })

  it('reason 标 internal：手机实发只含 title+空行+body、不印理由句；中心/留档仍有 reason', async () => {
    const { materialStore, sentiments, submit, sources } = setup()
    addJudgedNews(materialStore, { itemId: 'n1', title: 'Fed hikes', magnitude: 'high' })
    sentiments.set('n1', { title: 'Fed hikes', sourceId: 'fed-rss', publishedAt: '2026-12-25T09:00:00.000Z' })
    const result = await runNewsDailyDigest(sources)
    expect(result.state).toBe('sent')
    const request = submit.mock.calls[0]![0]
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const content = request.rendered?.[locale]
      expect(content?.reasonKind).toBe('internal')
      expect(content?.reason.trim().length).toBeGreaterThan(0)
      // 平台按声明把 reasonInternal 置真；手机实发 = title + 空行 + body，不含理由句。
      const phone = formatPushText({
        title: content!.title,
        body: content!.body,
        reason: content!.reason,
        reasonInternal: content!.reasonKind === 'internal',
        actionLabels: {}
      })
      expect(phone).toBe(`${content!.title}\n\n${content!.body}`)
      expect(phone).not.toContain(content!.reason)
    }
    // 中心/留档：rendered 里 reason 句原样还在（记录面要能解释「为什么推了」）。
    expect(request.rendered?.['zh-CN']?.reason).toBe('这是今天申猴情报的小结。')
    expect(request.rendered?.['en-US']?.reason).toBe("A short roundup of today's intelligence from Monkey.")
  })

  it('关注画像读取失败：记内部 warn 日志、按未启用继续出摘要（不静默当空画像）', async () => {
    const { materialStore, sentiments, submit, log, sources } = setup({
      readInterestProfile: () => { throw new Error('news-interest-profile-read-failed:invalid-json') }
    })
    addJudgedNews(materialStore, { itemId: 'n1', title: 'Fed hikes', magnitude: 'high', interestRelevance: 1 })
    sentiments.set('n1', {
      title: 'Fed hikes', sourceId: 'fed-rss', publishedAt: '2026-12-25T09:00:00.000Z', storyKey: 'story-1'
    })
    const result = await runNewsDailyDigest(sources)
    expect(result).toMatchObject({ state: 'sent', localDate: LOCAL_DATE, timeZone: 'Asia/Shanghai' })
    expect(submit).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith('warn', 'Monkey daily digest interest profile read failed', expect.objectContaining({
      marker: 'mi.monkey-daily-digest',
      localDate: LOCAL_DATE,
      timeZone: 'Asia/Shanghai',
      state: 'degraded',
      reason: expect.stringContaining('invalid-json')
    }))
  })

  it('无内容不发：不提交、记 skipped/no-content', async () => {
    const { digestStore, submit, sources } = setup()
    const result = await runNewsDailyDigest(sources)
    expect(result).toEqual({ state: 'skipped', localDate: LOCAL_DATE, timeZone: 'Asia/Shanghai', reasonCode: 'no-content' })
    expect(submit).not.toHaveBeenCalled()
    expect(digestStore.get(LOCAL_DATE, 'Asia/Shanghai')).toMatchObject({ state: 'skipped', reasonCode: 'no-content' })
  })

  it('卯兔读不到（unavailable）：整组不启用，只发热点/博主；两组都空则不发', async () => {
    const { materialStore, sentiments, submit, sources } = setup({
      readBriefingListedNews: async () => ({ state: 'unavailable', date: LOCAL_DATE, reason: 'timeout', readAt: NOW })
    })
    addJudgedNews(materialStore, { itemId: 'n1', title: 'Fed hikes', magnitude: 'high' })
    sentiments.set('n1', { title: 'Fed hikes', sourceId: 'fed-rss', publishedAt: '2026-12-25T09:00:00.000Z' })
    const skipped = await runNewsDailyDigest(sources)
    expect(skipped).toMatchObject({ state: 'skipped', reasonCode: 'no-content' })
    expect(submit).not.toHaveBeenCalled()

    const withHot = setup({
      readBriefingListedNews: async () => ({ state: 'unavailable', date: LOCAL_DATE, reason: 'timeout', readAt: NOW }),
      readWorthyTopics: () => ({
        state: 'available',
        capturedAt: NOW,
        stale: false,
        items: [{
          slug: 'hot', topicTag: '#热点', topicUrl: 'https://example.test/hot', rank: 2,
          seenCount: 1, firstSeenAt: JUDGED_AT, lastSeenAt: JUDGED_AT, newlyListed: true, rising: false,
          importance: 4, interpretedAt: '2026-12-25T11:00:00.000Z'
        }]
      })
    })
    addJudgedNews(withHot.materialStore, { itemId: 'n1', title: 'Fed hikes', magnitude: 'high' })
    withHot.sentiments.set('n1', { title: 'Fed hikes', sourceId: 'fed-rss', publishedAt: '2026-12-25T09:00:00.000Z' })
    const sent = await runNewsDailyDigest(withHot.sources)
    expect(sent.state).toBe('sent')
    const body = withHot.submit.mock.calls[0]![0].rendered?.['zh-CN']?.body ?? ''
    expect(body).not.toContain('今日要闻')
    expect(body).toContain('今日热点')
  })

  it('卯兔可读：排除已列新闻（按 itemId 与 storyKey）；确认无简报时不去重', async () => {
    const listed = setup({
      readBriefingListedNews: async () => ({ state: 'available', date: LOCAL_DATE, editionCount: 1, itemIds: ['n1', 'n2'], readAt: NOW })
    })
    addJudgedNews(listed.materialStore, { itemId: 'n1', title: 'Fed hikes', magnitude: 'high' })
    listed.sentiments.set('n1', { title: 'Fed hikes', sourceId: 'fed-rss', publishedAt: '2026-12-25T09:00:00.000Z', storyKey: 'story-listed' })
    addJudgedNews(listed.materialStore, { itemId: 'n2', title: 'Same story', magnitude: 'high' })
    listed.sentiments.set('n2', { title: 'Same story', sourceId: 'coindesk-rss', publishedAt: '2026-12-25T09:30:00.000Z', storyKey: 'story-listed' })
    addJudgedNews(listed.materialStore, { itemId: 'n3', title: 'Fresh news', magnitude: 'high' })
    listed.sentiments.set('n3', { title: 'Fresh news', sourceId: 'coindesk-rss', publishedAt: '2026-12-25T10:00:00.000Z', storyKey: 'story-fresh' })
    const sent = await runNewsDailyDigest(listed.sources)
    expect(sent.state).toBe('sent')
    const body = listed.submit.mock.calls[0]![0].rendered?.['zh-CN']?.body ?? ''
    expect(body).not.toContain('Fed hikes')
    expect(body).not.toContain('Same story')
    expect(body).toContain('Fresh news')

    const none = setup()
    addJudgedNews(none.materialStore, { itemId: 'n1', title: 'Fed hikes', magnitude: 'high' })
    none.sentiments.set('n1', { title: 'Fed hikes', sourceId: 'fed-rss', publishedAt: '2026-12-25T09:00:00.000Z' })
    await runNewsDailyDigest(none.sources)
    expect(none.submit.mock.calls[0]![0].rendered?.['zh-CN']?.body).toContain('今日要闻')
  })

  it('同一读者时区日期重跑：already-handled，不第二次提交', async () => {
    const { materialStore, sentiments, submit, sources } = setup()
    addJudgedNews(materialStore, { itemId: 'n1', title: 'Fed hikes', magnitude: 'high' })
    sentiments.set('n1', { title: 'Fed hikes', sourceId: 'fed-rss', publishedAt: '2026-12-25T09:00:00.000Z' })
    await runNewsDailyDigest(sources)
    const second = await runNewsDailyDigest(sources)
    expect(second).toMatchObject({ state: 'already-handled', localDate: LOCAL_DATE })
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('提交被拒：记 failed/submit-rejected，同日不再重试', async () => {
    const submit = vi.fn(async (): Promise<NotificationSubmitOutcome> => ({
      kind: 'rejected', reason: 'copy-missing', message: 'copy missing'
    }))
    const { materialStore, digestStore, sentiments, sources } = setup({ submitNotification: submit })
    addJudgedNews(materialStore, { itemId: 'n1', title: 'Fed hikes', magnitude: 'high' })
    sentiments.set('n1', { title: 'Fed hikes', sourceId: 'fed-rss', publishedAt: '2026-12-25T09:00:00.000Z' })
    const first = await runNewsDailyDigest(sources)
    expect(first).toMatchObject({ state: 'failed', reasonCode: 'submit-rejected' })
    expect(digestStore.get(LOCAL_DATE, 'Asia/Shanghai')).toMatchObject({ state: 'failed', reasonCode: 'submit-rejected' })
    const second = await runNewsDailyDigest(sources)
    expect(second).toMatchObject({ state: 'already-handled' })
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('卯兔读超时归 unavailable（不当成 none），新闻组不启用', async () => {
    const { materialStore, sentiments, submit, sources } = setup({
      readBriefingListedNews: () => new Promise(() => undefined),
      briefingReadTimeoutMs: 5
    })
    addJudgedNews(materialStore, { itemId: 'n1', title: 'Fed hikes', magnitude: 'high' })
    sentiments.set('n1', { title: 'Fed hikes', sourceId: 'fed-rss', publishedAt: '2026-12-25T09:00:00.000Z' })
    const result = await runNewsDailyDigest(sources)
    expect(result).toMatchObject({ state: 'skipped', reasonCode: 'no-content' })
    expect(submit).not.toHaveBeenCalled()
  })

  it('localDateTimeOf：按读者时区给出本地日与钟点；非法时区返回 undefined', () => {
    expect(localDateTimeOf('2026-12-25T12:00:00.000Z', 'Asia/Shanghai')).toEqual({ date: '2026-12-25', hour: 20, minute: 0 })
    expect(localDateTimeOf('2026-12-25T12:00:00.000Z', 'America/New_York')).toEqual({ date: '2026-12-25', hour: 7, minute: 0 })
    expect(localDateTimeOf('2026-12-25T12:00:00.000Z', 'Bad/Zone')).toBeUndefined()
    expect(localDateTimeOf('not-a-date', 'UTC')).toBeUndefined()
  })

  it('readBriefingListedNewsSafely：未接/抛错/形状不符/日期不符/超时都归 unavailable', async () => {
    const input = { date: LOCAL_DATE }
    await expect(readBriefingListedNewsSafely(undefined, input, 10, () => NOW)).resolves.toMatchObject({ state: 'unavailable', reason: 'port-unwired' })
    await expect(readBriefingListedNewsSafely(async () => { throw new Error('boom') }, input, 10, () => NOW))
      .resolves.toMatchObject({ state: 'unavailable', reason: 'read-failed' })
    await expect(readBriefingListedNewsSafely(async () => ({ state: 'available', date: LOCAL_DATE } as never), input, 10, () => NOW))
      .resolves.toMatchObject({ state: 'unavailable', reason: 'shape-mismatch' })
    await expect(readBriefingListedNewsSafely(async () => ({ state: 'none', date: '2026-12-24', readAt: NOW }), input, 10, () => NOW))
      .resolves.toMatchObject({ state: 'unavailable', reason: 'shape-mismatch' })
    await expect(readBriefingListedNewsSafely(() => new Promise(() => undefined), input, 5, () => NOW))
      .resolves.toMatchObject({ state: 'unavailable', reason: 'timeout' })
  })
})
