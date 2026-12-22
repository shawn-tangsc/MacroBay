import { describe, expect, it } from 'vitest'

import { dailyBriefingDocumentSchemas, dailyBriefingPolicy, dailyBriefingPolicyVersions, type DailyBriefingDocument } from '@capabilities/briefing/browser'
import { isDocument } from '@capabilities/briefing/browser'

/**
 * The renderer refuses a document it does not fully understand. Schema 13 adds the period identity,
 * so the guard has to do two things at once: require the three fields on a 13 document, and keep
 * accepting the older rows that never had them — refusing those would erase every edition already
 * stored on the reader's machine.
 */
const document = (overrides: Partial<DailyBriefingDocument['edition']> = {}): DailyBriefingDocument => ({
  schemaVersion: 13,
  policyVersion: 'daily-briefing.v23',
  edition: {
    date: '2026-10-30',
    locale: 'zh-CN',
    generatedAt: '2026-10-30T00:30:00.000Z',
    windowStart: '2026-10-29T00:30:00.000Z',
    windowEnd: '2026-10-30T00:30:00.000Z',
    timeZone: 'Asia/Shanghai',
    windowHours: 24,
    periodId: 'default',
    periodTime: '2026-10-30T00:30:00.000Z',
    periodKind: 'scheduled',
    runTrigger: 'scheduled',
    ...overrides
  },
  status: {
    readings: [
      { id: 'fear-greed', state: 'available' },
      { id: 'funding', state: 'available' },
      { id: 'capital', state: 'available' },
      { id: 'calendar', state: 'available' }
    ],
    readingsAvailable: 4,
    readingsTotal: 4
  },
  lede: { source: 'template', text: '今日要点。', generatedAt: '2026-10-30T00:30:00.000Z' },
  news: { items: [], macro: [], notes: {} },
  data: {
    market: [],
    funds: [],
    sentiment: { fearGreed: null, news: { state: 'empty' } }
  },
  conclusion: null,
  next: { items: [] },
  citations: [],
  provenance: { summaryId: null, readAt: '2026-10-30T00:30:00.000Z' }
})

const withoutPeriod = (): DailyBriefingDocument => {
  const value = document()
  const { periodId: _id, periodTime: _time, periodKind: _kind, runTrigger: _trigger, ...edition } = value.edition
  return { ...value, edition }
}

/**
 * 跨端守卫：写侧改字段，读侧必须同笔跟。
 *
 * 2026-12-08 真机：`5bf7e9d73` 把 `BriefingNewsItem.confidence` 改成可缺席（评分链不问置信），
 * 同笔改了三处服务侧，**漏了这里的 `isNewsItem`**。于是当天那期要闻 6 条里有 4 条没有 confidence，
 * 整份文档被判非法——页面、导出、复制、海报窗口一起打不开。
 *
 * 这条用例的形状就是那天库里的文档（要闻条目逐字取自 12-08 那期），它守的是**两侧契约一致**，
 * 不是某一侧的取值口味：以后写侧再动字段、读侧没跟，这里先红。
 */
describe('写侧把 confidence 改成可缺席之后，读侧必须跟着接受（2026-12-08）', () => {
  const newsItem = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    itemId: 'item-binance-square-news:396471411456813',
    title: 'Ionic Digital Sells 2,991 Bitcoin, Nets $175 Million',
    translatedTitle: 'Ionic Digital售出2991枚比特币，获利1.75亿美元',
    sourceName: 'Binance Square news',
    publishedAt: '2026-12-07T23:26:18.000Z',
    polarity: 'bearish',
    strength: 4,
    symbols: [],
    why: '又有一家持币主体在卖出比特币并兑现盈利。',
    visibility: 'shown',
    ...overrides
  })
  const withNews = (items: readonly Record<string, unknown>[]): DailyBriefingDocument =>
    ({ ...document(), news: { items: items as never, macro: [], notes: {} } })

  it('真实 writer 形状（要闻没有 confidence）是合法文档 —— 今天这期正是被它拒掉的', () => {
    expect(isDocument(withNews([newsItem()]))).toBe(true)
    // 四条都没有，也一样合法：缺席是形态的一部分，不是「少写了一个字段」。
    expect(isDocument(withNews([newsItem(), newsItem({ itemId: 'item-b' }), newsItem({ itemId: 'item-c' })]))).toBe(true)
  })

  it('给了 confidence 就必须是数字：字符串仍是坏文档（可缺席 ≠ 什么都可以）', () => {
    expect(isDocument(withNews([newsItem({ confidence: 82 })]))).toBe(true)
    expect(isDocument(withNews([newsItem({ confidence: '82' })]))).toBe(false)
    expect(isDocument(withNews([newsItem({ confidence: null })]))).toBe(false)
  })
})

describe('daily briefing document guard at schema 13', () => {
  it('accepts a 13 document that carries the full period identity', () => {
    expect(isDocument(document())).toBe(true)
    expect(isDocument(document({ periodKind: 'manual', periodId: 'period_01J8Z6Q4T3', runTrigger: 'manual' }))).toBe(true)
    for (const trigger of ['scheduled', 'catch-up', 'retry', 'auto-retry', 'manual'] as const) {
      expect(isDocument(document({ runTrigger: trigger })), trigger).toBe(true)
    }
  })

  it('refuses a 13 document that is missing any of the four fields', () => {
    for (const field of ['periodId', 'periodTime', 'periodKind', 'runTrigger'] as const) {
      const value = document()
      const edition = { ...value.edition }
      delete (edition as Record<string, unknown>)[field]
      expect(isDocument({ ...value, edition }), field).toBe(false)
    }
    expect(isDocument(document({ periodKind: undefined as unknown as 'scheduled' }))).toBe(false)
  })

  it('refuses an unknown period kind and an empty opaque id', () => {
    expect(isDocument(document({ periodKind: 'retro' as unknown as 'scheduled' }))).toBe(false)
    expect(isDocument(document({ runTrigger: 'catchup' as unknown as 'scheduled' }))).toBe(false)
    expect(isDocument(document({ periodId: '' }))).toBe(false)
  })

  it('refuses a nominal cutoff that is not an ISO instant with milliseconds', () => {
    // A11.4 is about the stored precision, so the guard has to be the judge: a second-precision
    // value must not pass just because it is a non-empty string.
    for (const periodTime of [
      '2026-11-05T07:00:00Z',
      '2026-11-05T07:00:00.00Z',
      '2026-11-05T07:00:00.000+00:00',
      '2026-11-05 07:00:00.000Z',
      '2026-13-05T07:00:00.000Z'
    ]) {
      expect(isDocument(document({ periodTime })), periodTime).toBe(false)
    }
    expect(isDocument(document({ periodTime: '2026-11-05T07:00:00.000Z' }))).toBe(true)
  })

  it('keeps accepting rows written before 13, which never had the fields', () => {
    const old = { ...withoutPeriod(), schemaVersion: 12 as const }
    expect(isDocument(old)).toBe(true)
  })

  it('refuses a pre-13 row with only part of the identity, instead of guessing the rest', () => {
    const old = withoutPeriod()
    expect(isDocument({ ...old, schemaVersion: 12, edition: { ...old.edition, periodId: 'default' } })).toBe(false)
  })

  it('accepts the current schema row and refuses only a version past it', () => {
    // 文档落库后必须被自己读回来：守卫只拒绝「比现在更新」的版本。
    // 16 起宏观/「接下来」两栏可带「官方没公布发布时刻」的日期与标记；17 起结论可带「推翻条件」。
    // 18 起页头可带「今天开不开市」那一句（`session`），行册多出通胀补偿与三格利率。
    // 20 起读数行可带近 20 个采样日的分位与极值标记。
    const currentSchema = dailyBriefingDocumentSchemas.at(-1)!
    const currentPolicy = dailyBriefingPolicyVersions.at(-1)!
    const current = { ...document(), schemaVersion: currentSchema, policyVersion: currentPolicy }
    expect(isDocument(current)).toBe(true)
    // 读上一版写的行：没有「推翻条件」的 16 版、没有 `session` 的 17 版照旧可读，不因升版把历史文档判成损坏。
    expect(isDocument({ ...current, schemaVersion: 16 as unknown as typeof currentSchema })).toBe(true)
    expect(isDocument({ ...current, schemaVersion: 17 as unknown as typeof currentSchema })).toBe(true)
    expect(isDocument({ ...current, schemaVersion: 21 as unknown as typeof currentSchema })).toBe(false)
  })

  it('policies.ts 的当前版本必须落在闭集里（升了版本却没加集合，这条红）', () => {
    expect(dailyBriefingDocumentSchemas).toContain(dailyBriefingPolicy.schemaVersion)
    expect(dailyBriefingPolicyVersions).toContain(dailyBriefingPolicy.policyVersion)
  })

  it('carries the news-source list a schema-15 edition froze, and refuses an unknown state', () => {
    const current = { ...document(), schemaVersion: 15 as const, policyVersion: 'daily-briefing.v25' as const }
    const silent = { sourceId: 'coindesk-rss', name: 'CoinDesk RSS', state: 'silent', lastNewItemAt: '2026-10-29T01:30:00.000Z', silentHours: 25 }
    const withSources = { ...current, news: { ...current.news, sources: [silent] } }
    expect(isDocument(withSources)).toBe(true)
    // 状态是闭集：猜出来的第三种状态一律拒绝，不让它混进来。
    expect(isDocument({ ...withSources, news: { ...withSources.news, sources: [{ ...silent, state: 'quiet' }] } })).toBe(false)
  })

  it('carries the not-published release time as a date plus a marker, and refuses half of the pair', () => {
    // 16 起：官方没公布时刻时，`scheduledAt` 只是排序位，正文印 `releaseDate` + 那一个词。
    // 只带标记不带日期（或反过来）就是读不懂的文档——宁可整份拒，也不许猜一个日期去印。
    const base = document()
    const marked = { ...base.news.macro[0], eventKey: 'US.CPI', title: 'CPI', scheduledAt: '2026-10-29T00:00:00.000Z', releaseTimeNotPublished: true as const, releaseDate: '2026-10-29', importance: 'high' as const, surprise: { direction: 'consensus-unavailable' as const } }
    expect(isDocument({ ...base, news: { ...base.news, macro: [marked] } })).toBe(true)
    expect(isDocument({ ...base, news: { ...base.news, macro: [{ ...marked, releaseDate: undefined }] } })).toBe(false)
    expect(isDocument({ ...base, news: { ...base.news, macro: [{ ...marked, releaseTimeNotPublished: 'yes' as unknown as true }] } })).toBe(false)
  })

  it('ignores unknown fields instead of rejecting the whole document', () => {
    // `02` v2.129 `G5`：服务端加字段不许把"成功"显示成"失败"。未知字段一律忽略；
    // 只有版本号比当前更高才拒（那是真的读不懂）。
    const current = { ...document(), schemaVersion: 15 as const, policyVersion: 'daily-briefing.v24' as const }
    expect(isDocument({
      ...current,
      edition: { ...current.edition, readAt: '2026-11-06T00:00:00.000Z', generatedAs: '2026-11-06T00:00:00.000Z', isBackfill: false, futureField: 1 }
    })).toBe(true)
  })
})

// 用户 2026-11-15：`importance` 改成可缺省之后，校验器还在强制要求它——`String(undefined)` 是
// `'undefined'`，于是**带宏观条目的中文版整份文档被判非法**，界面只剩「读取失败」；英文那版
// `news.macro = []` 所以能看。校验器必须跟数据层一起放松，非法值仍然要拒。
describe('an absent importance is legal, an invalid one is not', () => {
  const withMacro = (macro: readonly Record<string, unknown>[]) => ({
    ...document(),
    news: { items: [], macro, notes: {} }
  })

  it('accepts a macro item whose importance is absent', () => {
    const value = withMacro([{
      eventKey: 'EV.NO.IMPORTANCE', title: '央行讲话', scheduledAt: '2026-10-29T12:30:00.000Z',
      lifecycleState: 'scheduled', category: 'central-bank-activity',
      surprise: { direction: 'consensus-unavailable' }
    }])
    expect(isDocument(value as never)).toBe(true)
  })

  it('still rejects a macro item with an invalid importance', () => {
    const value = withMacro([{
      eventKey: 'EV.BAD', title: '坏值', scheduledAt: '2026-10-29T12:30:00.000Z', importance: 'bogus',
      lifecycleState: 'scheduled', category: 'central-bank-activity',
      surprise: { direction: 'consensus-unavailable' }
    }])
    expect(isDocument(value as never)).toBe(false)
  })
})
