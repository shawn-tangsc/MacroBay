import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import type { NewsDocumentRecord, NewsSentimentRecord } from '@capabilities/intelligence'
import { newsSentimentStorageReasonOfMessage } from '../../../contracts/newsSentimentStorage'
import { createNewsSentimentSqliteStore, newsSentimentStoragePolicy } from '@capabilities/intelligence'
import { decideNewsSentimentTrigger } from '../analysis/newsSentimentTriggerPolicy'

const BASE: NewsDocumentRecord = {
  itemId: 'item-a',
  sourceId: 'coindesk-rss',
  url: 'https://example.com/a',
  fetchedAt: '2026-10-24T12:01:00.000Z',
  bodyText: 'body',
  bodyChars: 4,
  state: 'available'
}

function sentiment(overrides: Partial<NewsSentimentRecord>): NewsSentimentRecord {
  return {
    itemId: 'item-a',
    sourceId: 'coindesk-rss',
    publishedAt: '2026-10-24T12:00:00.000Z',
    scoredAt: '2026-10-24T12:01:00.000Z',
    polarity: 'bullish',
    strength: 3,
    confidence: 70,
    symbols: ['BTC'],
    reasonCode: 'news.listing.v1',
    evidenceQuote: 'quote',
    caveats: [],
    engine: 'model',
    modelRef: 'p:m',
    ruleId: 'news.listing.v1',
    ...overrides
  }
}

describe('newsSentimentStore', () => {
  it('stores and reads a document', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertDocument(BASE)
    expect(store.getDocument('item-a')).toMatchObject({ state: 'available', bodyChars: 4 })
  })

  it('appends judgments and reads the one visible at asOf', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({}))
    store.upsertSentiment(
      sentiment({
        scoredAt: '2026-10-24T12:30:00.000Z',
        polarity: 'bearish',
        promptVersion: 'news-polarity-v2',
        engine: 'model',
        modelRef: 'p:m'
      })
    )

    expect(store.getLatestSentiment('item-a', '2026-10-24T12:15:00.000Z')?.polarity).toBe('bullish')
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')?.polarity).toBe('bearish')
  })

  it('returns the latest judgment per item inside the window', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({}))
    store.upsertSentiment(sentiment({ itemId: 'item-b', publishedAt: '2026-10-24T11:00:00.000Z', polarity: 'bearish' }))
    store.upsertSentiment(sentiment({ itemId: 'item-c', publishedAt: '2026-10-24T08:00:00.000Z', polarity: 'neutral' }))

    const rows = store.listLatestSentiment({ from: '2026-10-24T09:00:00.000Z', to: '2026-10-24T13:00:00.000Z' })
    expect(rows.map((row) => row.itemId).sort()).toEqual(['item-a', 'item-b'])
  })

  it('reads the latest judgment by merge key, never falling back to another story', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    const storyA = 'story:2026-10-24:item-a'
    store.upsertSentiment(sentiment({ storyKey: storyA, strength: 3, engine: 'model', ruleId: undefined, modelRef: 'p:m' }))
    store.upsertSentiment(sentiment({
      itemId: 'item-a2', storyKey: storyA, publishedAt: '2026-10-24T12:20:00.000Z',
      scoredAt: '2026-10-24T12:21:00.000Z', strength: 5, engine: 'model', ruleId: undefined, modelRef: 'p:m'
    }))
    store.upsertSentiment(sentiment({ itemId: 'item-z', storyKey: 'story:2026-10-24:item-z', strength: 1 }))

    expect(store.getLatestSentimentByStoryKey(storyA, '2026-10-24T12:30:00.000Z'))
      .toMatchObject({ itemId: 'item-a2', strength: 5 })
    // 时间窗与别的归并键都不许漏进来：闸门只判这一件事。
    expect(store.getLatestSentimentByStoryKey(storyA, '2026-10-24T12:10:00.000Z'))
      .toMatchObject({ itemId: 'item-a', strength: 3 })
    expect(store.getLatestSentimentByStoryKey('story:2026-10-24:nothing', '2026-10-24T12:30:00.000Z'))
      .toBeUndefined()
    expect(store.getLatestSentimentByStoryKey('   ', '2026-10-24T12:30:00.000Z')).toBeUndefined()
  })

  it('judges the newest published report in a story, not the earliest one', () => {
    // 真实事故（2026-11-27 重启后唯一一行账本）：同一归并键下四篇报道，最早的 04:45 在基线前，
    // 最晚的 11:45 在基线后且强度到档，本该触发，却被判成「发布早于启用」——判定取了簇里最早那条。
    // 这里把「先发布、后评分」这一种也钉住：按评分时间取最新会正好取到最早发布的那条。
    const store = createNewsSentimentSqliteStore(':memory:')
    const storyKey = 'story:2026-11-27:item-rss:guid:old'
    store.upsertSentiment(sentiment({
      itemId: 'item-old', storyKey, strength: 4,
      // 闸门 2026-12-13 起判 GDELT 量级（`entersList`：magnitude ≥3），不再读 strength 三档。
      // 这条用例钉的是「取哪一条」，所以两条都给它同样的合格量级。
      impactGrade: { score: 15, magnitude: 5 },
      publishedAt: '2026-11-27T04:45:47.000Z', scoredAt: '2026-11-27T11:50:00.000Z',
      engine: 'model', ruleId: undefined, modelRef: 'p:m'
    }))
    // 两条都取 4 档：这条用例钉的是「取哪一条」，不是门槛——2026-12-02 门槛收到「只认高强度」
    // （`7d35fdf18`）之后，3 档那条会按 `sentiment-below-strength` 被拒，判据就测不出来了。
    store.upsertSentiment(sentiment({
      itemId: 'item-new', storyKey, strength: 4,
      impactGrade: { score: 15, magnitude: 5 },
      publishedAt: '2026-11-27T11:45:47.000Z', scoredAt: '2026-11-27T11:46:00.000Z',
      engine: 'model', ruleId: undefined, modelRef: 'p:m'
    }))

    const latest = store.getLatestSentimentByStoryKey(storyKey, '2026-11-27T12:11:13.000Z')
    expect(latest?.itemId).toBe('item-new')
    expect(decideNewsSentimentTrigger({
      record: latest!,
      asOf: '2026-11-27T12:11:13.000Z',
      enabledAt: '2026-11-27T11:41:11.000Z'
    }).decision).toBe('queued')
  })

  it('reads a story whose judgment was written after its publication', () => {
    // 2026-11-29 事故：闸门拿的是这条信号的**发布时刻**（payload 的 `asOf`），而判定总在发布之后
    // 几分钟才写下来。旧谓词 `scored_at <= asOf` 于是把每一条都筛掉，冻结作业两次以
    // `analysis-news-sentiment-unavailable` 失败，账本那两行却已经算过一次额度。
    const store = createNewsSentimentSqliteStore(':memory:')
    const storyKey = 'story:2026-11-29:item-binance-square-news:393302583828535'
    store.upsertSentiment(sentiment({
      itemId: 'item-x', storyKey, strength: 4,
      publishedAt: '2026-11-29T00:32:18.000Z', scoredAt: '2026-11-29T00:40:28.931Z',
      engine: 'model', ruleId: undefined, modelRef: 'p:m'
    }))

    // 同一个发布时刻：判定晚 8 分钟，仍必须读到。
    expect(store.getLatestSentimentByStoryKey(storyKey, '2026-11-29T00:32:18.000Z')?.strength).toBe(4)
    // 而发布晚于 asOf 的那条不许漏进来：那一篇在闸门判定的时点还不存在。
    store.upsertSentiment(sentiment({
      itemId: 'item-y', storyKey, strength: 2,
      publishedAt: '2026-11-29T07:15:47.000Z', scoredAt: '2026-11-29T07:17:23.837Z',
      engine: 'model', ruleId: undefined, modelRef: 'p:m'
    }))
    expect(store.getLatestSentimentByStoryKey(storyKey, '2026-11-29T00:32:18.000Z')?.itemId).toBe('item-x')
  })

  it('is idempotent for the same engine version of an item', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    expect(store.upsertSentiment(sentiment({}))).toBe('inserted')
    expect(
      store.upsertSentiment(sentiment({ scoredAt: '2026-10-24T12:05:00.000Z' }))
    ).toBe('unchanged')
  })

  it('round-trips entities, story key and why', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(
      sentiment({
        engine: 'model',
        ruleId: undefined,
        entities: [
          { name: 'democrats', kind: 'org' },
          { name: 'bitcoin', kind: 'asset' }
        ],
        storyKey: 'story:2026-10-24:item-a',
        eventKind: 'policy',
        title: 'SEC Approves Spot Ethereum ETF Options',
        sourceTrust: 'high',
        why: '选举结果改变监管预期。'
      })
    )
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')).toMatchObject({
      storyKey: 'story:2026-10-24:item-a',
      eventKind: 'policy',
      // v5：标题与来源信任度落库——按条解读要靠它们建组、拼身份行。
      title: 'SEC Approves Spot Ethereum ETF Options',
      sourceTrust: 'high',
      why: '选举结果改变监管预期。',
      entities: [
        { name: 'democrats', kind: 'org' },
        { name: 'bitcoin', kind: 'asset' }
      ]
    })
  })

  it('rejects a story key whose shape did not come from the builder, and an over-long why', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    expect(() => store.upsertSentiment(sentiment({ storyKey: 'item-a' }))).toThrow()
    expect(() => store.upsertSentiment(sentiment({ storyKey: 'story:2026-10-24:' }))).toThrow()
    expect(() => store.upsertSentiment(sentiment({ why: 'x'.repeat(41) }))).toThrow()
    expect(() => store.upsertSentiment(sentiment({ why: '   ' }))).toThrow()
  })

  it('rejects invalid judgments', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    expect(() => store.upsertSentiment(sentiment({ strength: 9 }))).toThrow()
    expect(() => store.upsertSentiment(sentiment({ polarity: 'up' as never }))).toThrow()
    expect(() => store.upsertSentiment(sentiment({ symbols: ['DOGE' as never] }))).toThrow()
  })

  it('purges documents and judgments before their cutoffs', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertDocument(BASE)
    store.upsertSentiment(sentiment({}))
    const purged = store.purgeBefore({
      documentsBefore: '2026-10-25T00:00:00.000Z',
      sentimentsBefore: '2026-10-25T00:00:00.000Z'
    })
    expect(purged.documents).toBe(1)
    expect(purged.sentiments).toBe(1)
    expect(store.getDocument('item-a')).toBeUndefined()
  })
})

/**
 * 版本兼容：判断是**写给读者复盘用的历史**，不是可以重算的缓存。
 *
 * 旧库只能升级、不能清空——上一版写入的行必须读得出来；未来版本只能拒绝，不能盲读。
 * 这两个用例在修复前都是红的：旧版会把两张表 drop 掉，未来版会被当成「需要重置」。
 */
describe('newsSentimentStore across storage versions', () => {
  const V2_SENTIMENT_SQL = `create table news_sentiment (
    item_id text not null,
    source_id text not null,
    published_at text not null,
    scored_at text not null,
    polarity text not null check (polarity in ('bullish','bearish','neutral','mixed')),
    strength integer not null check (strength between 1 and 5),
    confidence integer not null check (confidence between 0 and 100),
    symbols_json text not null,
    reason_code text not null,
    evidence_quote text,
    engine text not null check (engine in ('model','rules')),
    model_ref text,
    prompt_version text,
    rule_id text,
    caveats_json text not null,
    primary key (item_id, scored_at)
  );
  create index if not exists idx_news_sentiment_published on news_sentiment(published_at);`

  const V2_DOCUMENT_SQL = `create table news_document (
    item_id text primary key,
    source_id text not null,
    url text not null,
    fetched_at text not null,
    body_text text,
    body_chars integer not null,
    state text not null check (state in ('available','too-short','failed')),
    failure_code text
  );`

  /** 最早那一版还带 `extraction_version`（`news_document`），且没有 `user_version`。 */
  const UNVERSIONED_DOCUMENT_SQL = `create table news_document (
    item_id text primary key,
    source_id text not null,
    url text not null,
    fetched_at text not null,
    body_text text,
    body_chars integer not null,
    extraction_version text not null,
    state text not null check (state in ('available','too-short','failed')),
    failure_code text
  );`

  function seedLegacyDatabase(
    file: string,
    options: { version: number; legacyDocument?: boolean }
  ): void {
    const db = new DatabaseSync(file)
    try {
      db.exec('pragma journal_mode = wal;')
      db.exec(options.legacyDocument ? UNVERSIONED_DOCUMENT_SQL : V2_DOCUMENT_SQL)
      db.exec(V2_SENTIMENT_SQL)
      db.prepare(`insert into news_sentiment (
        item_id, source_id, published_at, scored_at, polarity, strength, confidence,
        symbols_json, reason_code, evidence_quote, engine, model_ref, prompt_version, rule_id, caveats_json
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        'item-a', 'coindesk-rss', '2026-10-24T12:00:00.000Z', '2026-10-24T12:01:00.000Z',
        'bearish', 4, 80, '["BTC"]', 'news.rule.v1', 'quote', 'model', 'p:m', 'news-polarity-v1', null, '[]'
      )
      if (options.legacyDocument) {
        db.prepare(`insert into news_document (
          item_id, source_id, url, fetched_at, body_text, body_chars, extraction_version, state, failure_code
        ) values (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          'item-a', 'coindesk-rss', 'https://example.com/a', '2026-10-24T12:01:00.000Z', 'body', 4, 'v1', 'available', null
        )
      } else {
        db.prepare(`insert into news_document (
          item_id, source_id, url, fetched_at, body_text, body_chars, state, failure_code
        ) values (?, ?, ?, ?, ?, ?, ?, ?)`).run(
          'item-a', 'coindesk-rss', 'https://example.com/a', '2026-10-24T12:01:00.000Z', 'body', 4, 'available', null
        )
      }
      db.exec(`pragma user_version = ${options.version}`)
    } finally {
      db.close()
    }
  }

  let dir: string | undefined
  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
    dir = undefined
  })

  function fileInTempDir(): string {
    dir = mkdtempSync(join(tmpdir(), 'news-sentiment-store-'))
    return join(dir, 'store.sqlite')
  }

  it('reads judgments written by the previous version, and keeps them', () => {
    const file = fileInTempDir()
    seedLegacyDatabase(file, { version: 2 })

    const store = createNewsSentimentSqliteStore(file)
    const record = store.getLatestSentiment('item-a', '2026-10-25T00:00:00.000Z')
    expect(record).toMatchObject({ itemId: 'item-a', polarity: 'bearish', strength: 4, engine: 'model' })
    // 上一版没有这三列：补列用空值，不编造实体、不补 storyKey、不补 why。
    expect(record?.entities ?? []).toEqual([])
    expect(record?.storyKey).toBeUndefined()
    expect(record?.why).toBeUndefined()
    // v4 的 `event_kind` 同样补成空值：旧行读作「没记录」，归并时当 `other`（不参与连边），
    // 但**不重判、不拆散**历史。
    expect(record?.eventKind).toBeUndefined()
    // v5 的 `title` / `source_trust` 同理：旧行没有标题就报「读不到」，**不编造**空标题。
    expect(record?.title).toBeUndefined()
    expect(record?.sourceTrust).toBeUndefined()
    // v6 的中文标题同理：旧行留 NULL＝没有译文，读侧回落原文，不编造空串。
    expect(record?.titleZh).toBeUndefined()
    expect(store.getDocument('item-a')).toMatchObject({ state: 'available', bodyChars: 4 })

    const check = new DatabaseSync(file)
    try {
      expect(check.prepare('select count(*) as count from news_sentiment').get()).toEqual({ count: 1 })
      expect(check.prepare('pragma user_version').get()).toEqual({
        user_version: newsSentimentStoragePolicy.schemaVersion
      })
    } finally {
      check.close()
    }
  })

  it('migrates a v13 database and actually creates the extract_path column', () => {
    // 2026-12-10 的真 bug：`extract_path` 的 addColumnIfMissing 写了，但 schemaVersion 没跟着 bump，
    // 迁移分支永远不执行 → 列压根没建。这条守住「写了迁移就必须真的跑到」。
    const file = join(tmpdir(), `mi-news-v13-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`)
    seedLegacyDatabase(file, { version: 13, legacyDocument: false })
    const store = createNewsSentimentSqliteStore(file)
    store.upsertDocument({ itemId: 'item-a', sourceId: 'coindesk-rss', url: 'https://example.com/a', fetchedAt: '2026-12-10T00:00:00.000Z', bodyText: 'body', bodyChars: 4, state: 'available', extractPath: 'structured' })
    expect(store.getDocument('item-a')?.extractPath).toBe('structured')
    const check = new DatabaseSync(file)
    try {
      const columns = check.prepare('pragma table_info(news_document)').all() as { name: string }[]
      expect(columns.map(column => column.name)).toContain('extract_path')
      expect(check.prepare('pragma user_version').get()).toEqual({ user_version: newsSentimentStoragePolicy.schemaVersion })
    } finally {
      check.close()
    }
  })

  it('prefers a model judgment over a later rules row for the same item (历史双行)', () => {
    // 2026-12-07 事故：规则跑在模型之后并写第二行，界面按 scored_at 取到了规则那条。
    // 读取侧按「有 model 用 model，没有才 rules」取，不靠谁后写。
    const store = createNewsSentimentSqliteStore(':memory:')
    const base = {
      itemId: 'item-a', sourceId: 'coindesk-rss', publishedAt: '2026-10-24T12:00:00.000Z',
      symbols: [], caveats: []
    }
    store.upsertSentiment({
      ...base, scoredAt: '2026-10-24T12:05:00.000Z', polarity: 'neutral', strength: 1, confidence: 95,
      reasonCode: 'non-crypto-corporate-legal', engine: 'model', modelRef: 'p:m', promptVersion: 'news-polarity-v5',
      storyKey: 'story:2026-10-24:item-a'
    })
    store.upsertSentiment({
      ...base, scoredAt: '2026-10-24T12:15:00.000Z', polarity: 'bearish', strength: 4, confidence: 80,
      reasonCode: 'news.exploit.v1', engine: 'rules', ruleId: 'news.exploit.v1', storyKey: 'story:2026-10-24:item-a'
    })

    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')).toMatchObject({ engine: 'model', polarity: 'neutral', strength: 1 })
    const listed = store.listLatestSentiment({ from: '2026-10-24T00:00:00.000Z', to: '2026-10-24T23:59:59.000Z' })
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({ engine: 'model', polarity: 'neutral' })
    expect(store.getLatestSentimentByStoryKey('story:2026-10-24:item-a', '2026-10-24T13:00:00.000Z')).toMatchObject({ engine: 'model', polarity: 'neutral' })
  })

  it('does not treat a rules-only historical row as a current judgment', () => {
    // 2026-12-07：规则引擎退役，历史 280 条 rules 行保留在库里但不展示；
    // 只有规则、没有模型判定的一条，读取侧就是「没有判定」，不是「规则判的」。
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment({
      itemId: 'item-rules-only', sourceId: 'coindesk-rss', publishedAt: '2026-10-24T12:00:00.000Z',
      scoredAt: '2026-10-24T12:05:00.000Z', polarity: 'bearish', strength: 4, confidence: 80,
      symbols: [], reasonCode: 'news.exploit.v1', engine: 'rules', ruleId: 'news.exploit.v1', caveats: []
    })
    expect(store.getLatestSentiment('item-rules-only', '2026-10-24T13:00:00.000Z')).toBeUndefined()
    expect(store.listLatestSentiment({ from: '2026-10-24T00:00:00.000Z', to: '2026-10-24T23:59:59.000Z' })).toEqual([])
    expect(store.getLatestSentimentByStoryKey('story:2026-10-24:item-rules-only', '2026-10-24T13:00:00.000Z')).toBeUndefined()
  })

  it('reads a row written by v4 with the two new columns as "not recorded"', () => {
    // 基础规范第 1 条：每次 bump 都要有一条「读上一版写的行」的回归。
    const file = fileInTempDir()
    seedLegacyDatabase(file, { version: 4 })

    const store = createNewsSentimentSqliteStore(file)
    const record = store.getLatestSentiment('item-a', '2026-10-25T00:00:00.000Z')
    expect(record).toMatchObject({ itemId: 'item-a', polarity: 'bearish', strength: 4 })
    expect(record?.title).toBeUndefined()
    expect(record?.sourceTrust).toBeUndefined()
    // 迁移后版本必须落到当前值，否则下一次启动还会再迁一次。
    const check = new DatabaseSync(file)
    try {
      expect(check.prepare('pragma user_version').get()).toEqual({ user_version: newsSentimentStoragePolicy.schemaVersion })
    } finally {
      check.close()
    }
  })

  it('names the reason it cannot open the file, and a newer version is not a retryable failure', () => {
    // 用户 2026-12-03「每次刚启动都是读取失败」：三种原因曾经被压成同一句。
    const file = fileInTempDir()
    // 先建一个**当前形状**的库（不然「版本比当前新」和「列缺了」会混成同一个错），再把它标成更新版本。
    const created = createNewsSentimentSqliteStore(file)
    created.upsertSentiment(sentiment({ strength: 4 }))
    const newer = new DatabaseSync(file)
    try {
      newer.exec(`pragma user_version = ${newsSentimentStoragePolicy.schemaVersion + 1}`)
    } finally {
      newer.close()
    }

    let message = ''
    try {
      createNewsSentimentSqliteStore(file)
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    // 码里带版本号：读者看到的是「这份数据是更新版本写的」，不是「稍后重试」。
    expect(message).toBe(`news-sentiment-storage-version-newer:${newsSentimentStoragePolicy.schemaVersion + 1}`)
    expect(newsSentimentStorageReasonOfMessage(message)).toBe('version-newer')

    // 把版本改回当前 → 正常读出（同一条判据的正向）。
    const bump = new DatabaseSync(file)
    try {
      bump.exec(`pragma user_version = ${newsSentimentStoragePolicy.schemaVersion}`)
    } finally {
      bump.close()
    }
    const store = createNewsSentimentSqliteStore(file)
    expect(store.getLatestSentiment('item-a', '2026-10-25T00:00:00.000Z')?.strength).toBe(4)
  })

  it('upgrades the earliest unversioned shape without losing its rows', () => {
    const file = fileInTempDir()
    seedLegacyDatabase(file, { version: 0, legacyDocument: true })

    const store = createNewsSentimentSqliteStore(file)
    expect(store.getLatestSentiment('item-a', '2026-10-25T00:00:00.000Z')?.polarity).toBe('bearish')
    expect(store.getDocument('item-a')?.bodyChars).toBe(4)
    // 旧表的 `extraction_version` 是 not null 且没有默认值：新代码不再写它，
    // 若迁移没处理掉，下面这次插入会直接失败。
    expect(() => store.upsertDocument({ ...BASE, itemId: 'item-b', url: 'https://example.com/b' })).not.toThrow()
    expect(store.getDocument('item-b')?.state).toBe('available')
  })

  it('refuses a database newer than this build, and leaves its rows alone', () => {
    const file = fileInTempDir()
    const store = createNewsSentimentSqliteStore(file)
    store.upsertSentiment(sentiment({}))

    const bump = new DatabaseSync(file)
    try {
      // 跟着当前版本走：写死数字会在每次 bump 时变成「等于当前版本」，用例默默失去意义。
      bump.exec(`pragma user_version = ${newsSentimentStoragePolicy.schemaVersion + 1}`)
    } finally {
      bump.close()
    }

    expect(() => createNewsSentimentSqliteStore(file)).toThrow(/storage-version-newer/)

    const check = new DatabaseSync(file)
    try {
      expect(check.prepare('select count(*) as count from news_sentiment').get()).toEqual({ count: 1 })
      // 被拒时版本号也不许被改写：仍停在「比本构建新」的那一版。
      expect(check.prepare('pragma user_version').get()).toEqual({ user_version: newsSentimentStoragePolicy.schemaVersion + 1 })
    } finally {
      check.close()
    }
  })

describe('newsSentimentStore v7：四问链路的记录', () => {
  function fileInTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'news-sentiment-v7-'))
    return join(dir, 'store.sqlite')
  }

  it('读上一版（v6）写的行：新列补空、置信照旧可读、行数不变', () => {
    // 基础规范第 1 条：每次 bump 都要有一条「读上一版写的行」的回归。
    const file = fileInTempDir()
    const db = new DatabaseSync(file)
    try {
      db.exec(V2_DOCUMENT_SQL)
      db.exec(V2_SENTIMENT_SQL)
      db.prepare(`insert into news_sentiment (
        item_id, source_id, published_at, scored_at, polarity, strength, confidence,
        symbols_json, reason_code, evidence_quote, engine, model_ref, prompt_version, rule_id, caveats_json
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        'item-a', 'coindesk-rss', '2026-10-24T12:00:00.000Z', '2026-10-24T12:01:00.000Z',
        'bearish', 4, 80, '["BTC"]', 'news.rule.v1', 'quote', 'model', 'p:m', 'news-polarity-v1', null, '[]'
      )
      db.exec('pragma user_version = 6')
    } finally {
      db.close()
    }

    const store = createNewsSentimentSqliteStore(file)
    const record = store.getLatestSentiment('item-a', '2026-10-25T00:00:00.000Z')
    expect(record).toMatchObject({ itemId: 'item-a', polarity: 'bearish', strength: 4 })
    // 旧行有置信：`confidence_missing` 默认 0 ⇒ 读出来仍是 80，不被新语义当成缺席。
    expect(record?.confidence).toBe(80)
    // v7 的列旧行没有：读作「没记录」，不编造理由、不编造语言快照。
    expect(record?.reasonText).toBeUndefined()
    expect(record?.reasonState).toBeUndefined()
    expect(record?.titleTranslationState).toBeUndefined()
    expect(record?.scoredLanguage).toBeUndefined()
    const check = new DatabaseSync(file)
    try {
      expect(check.prepare('select count(*) as count from news_sentiment').get()).toEqual({ count: 1 })
      expect(check.prepare('pragma user_version').get()).toEqual({ user_version: newsSentimentStoragePolicy.schemaVersion })
    } finally {
      check.close()
    }
  })

  it('读上一版（v10）写的行：深读两列补空、不把 NULL 当成「判了不值得」', () => {
    // 基础规范第 1 条：每次 bump 都要有一条「读上一版写的行」的回归。
    const file = fileInTempDir()
    const db = new DatabaseSync(file)
    try {
      db.exec(V2_DOCUMENT_SQL)
      db.exec(V2_SENTIMENT_SQL)
      // v10 的库还没有 deep_read / deep_read_reason 两列——正是这次 bump 要补的那种行。
      db.prepare(`insert into news_sentiment (
        item_id, source_id, published_at, scored_at, polarity, strength, confidence,
        symbols_json, reason_code, evidence_quote, engine, model_ref, prompt_version, rule_id, caveats_json
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        'item-a', 'coindesk-rss', '2026-10-24T12:00:00.000Z', '2026-10-24T12:01:00.000Z',
        'bearish', 4, 80, '["BTC"]', 'news.rule.v1', 'quote', 'model', 'p:m', 'news-polarity-v1', null, '[]'
      )
      db.exec('pragma user_version = 10')
    } finally {
      db.close()
    }

    const store = createNewsSentimentSqliteStore(file)
    const record = store.getLatestSentiment('item-a', '2026-10-25T00:00:00.000Z')
    // 旧行没问过这一问：读作「没记录」，不是 `no`、也不是 `unanswered`。
    expect(record?.deepRead).toBeUndefined()
    expect(record?.deepReadReason).toBeUndefined()
    const check = new DatabaseSync(file)
    try {
      expect(check.prepare('pragma user_version').get()).toEqual({ user_version: newsSentimentStoragePolicy.schemaVersion })
      expect(check.prepare('select count(*) as count from news_sentiment').get()).toEqual({ count: 1 })
    } finally {
      check.close()
    }
  })

  it('置信问不到 → 写进去读回来是「缺席」，不是 0 分', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({
      confidence: undefined,
      reasonText: '交易所被盗，主流资产承压',
      reasonState: 'done',
      scoredLanguage: 'zh-CN',
      titleTranslationState: 'done'
    }))
    const record = store.getLatestSentiment('item-a', '2026-10-25T00:00:00.000Z')
    expect(record?.confidence).toBeUndefined()
    expect(record?.reasonText).toBe('交易所被盗，主流资产承压')
    expect(record?.reasonState).toBe('done')
    expect(record?.scoredLanguage).toBe('zh-CN')
    expect(record?.titleTranslationState).toBe('done')
  })

  it('英文界面：标题标 not-needed、理由是英文，语言快照落库', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({
      confidence: undefined,
      reasonText: 'An exchange was drained and majors are selling off.',
      reasonState: 'done',
      scoredLanguage: 'en-US',
      titleTranslationState: 'not-needed'
    }))
    const record = store.getLatestSentiment('item-a', '2026-10-25T00:00:00.000Z')
    expect(record?.titleTranslationState).toBe('not-needed')
    expect(record?.scoredLanguage).toBe('en-US')
    expect(record?.confidence).toBeUndefined()
  })

  it('理由问不到时，判定照写、失败码是闭集里的名字', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({ confidence: undefined, reasonState: 'failed:model-timeout' }))
    expect(store.getLatestSentiment('item-a', '2026-10-25T00:00:00.000Z')?.reasonState).toBe('failed:model-timeout')
  })

  it('拒绝自由文本的状态与越界的理由', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    expect(() => store.upsertSentiment(sentiment({ reasonState: 'failed:whatever' as never }))).toThrow()
    expect(() => store.upsertSentiment(sentiment({ reasonState: 'oops' as never }))).toThrow()
    expect(() => store.upsertSentiment(sentiment({ titleTranslationState: 'failed:whatever' as never }))).toThrow()
    expect(() => store.upsertSentiment(sentiment({ scoredLanguage: 'fr-FR' as never }))).toThrow()
    expect(() => store.upsertSentiment(sentiment({ reasonText: '理'.repeat(121) }))).toThrow()
    expect(() => store.upsertSentiment(sentiment({ reasonText: '   ' }))).toThrow()
  })
})
describe('newsSentimentStore v8：事实段（抽取，不是判断）', () => {
  it('读上一版（v7）写的行：事实段三列补空，行数与旧字段不变', () => {
    // 基础规范第 1 条：每次 bump 都要有一条「读上一版写的行」的回归。
    const dir = mkdtempSync(join(tmpdir(), 'news-sentiment-v8-'))
    const file = join(dir, 'store.sqlite')
    const db = new DatabaseSync(file)
    try {
      db.exec(V2_SENTIMENT_SQL)
      db.prepare(`insert into news_sentiment (
        item_id, source_id, published_at, scored_at, polarity, strength, confidence,
        symbols_json, reason_code, evidence_quote, engine, model_ref, prompt_version, rule_id, caveats_json
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        'item-a', 'coindesk-rss', '2026-12-08T12:00:00.000Z', '2026-12-08T12:01:00.000Z',
        'bearish', 4, 80, '["BTC"]', 'news.rule.v1', 'quote', 'model', 'p:m', 'news-polarity-v1', null, '[]'
      )
      db.exec('pragma user_version = 7')
    } finally {
      db.close()
    }
    const store = createNewsSentimentSqliteStore(file)
    const record = store.getLatestSentiment('item-a', '2026-12-08T13:00:00.000Z')
    expect(record).toMatchObject({ itemId: 'item-a', polarity: 'bearish', strength: 4 })
    // 旧行没有事实段：读作「没有」，下游回退读原文；不编空串。
    expect(record?.factText).toBeUndefined()
    expect(record?.factQuotes).toBeUndefined()
    expect(record?.factState).toBeUndefined()
    const check = new DatabaseSync(file)
    try {
      expect(check.prepare('select count(*) as count from news_sentiment').get()).toEqual({ count: 1 })
      expect(check.prepare('pragma user_version').get()).toEqual({ user_version: newsSentimentStoragePolicy.schemaVersion })
    } finally {
      check.close()
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it('事实段与引句往返：写进去读回来一致', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({
      confidence: undefined,
      factText: '某交易所被盗，损失约 1000 万美元。',
      factQuotes: ['An exchange was drained.', 'Losses are estimated at $10 million.'],
      factState: 'done'
    }))
    const record = store.getLatestSentiment('item-a', '2026-10-25T00:00:00.000Z')
    expect(record?.factText).toBe('某交易所被盗，损失约 1000 万美元。')
    expect(record?.factQuotes).toEqual(['An exchange was drained.', 'Losses are estimated at $10 million.'])
    expect(record?.factState).toBe('done')
  })

  it('事实摘取失败：只写状态、不写半截事实段', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({ confidence: undefined, factState: 'failed:model-timeout' }))
    const record = store.getLatestSentiment('item-a', '2026-10-25T00:00:00.000Z')
    expect(record?.factState).toBe('failed:model-timeout')
    expect(record?.factText).toBeUndefined()
    expect(record?.factQuotes).toBeUndefined()
  })

  it('拒绝自由文本的事实状态', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    expect(() => store.upsertSentiment(sentiment({ factState: 'failed:whatever' as never }))).toThrow()
    expect(() => store.upsertSentiment(sentiment({ factState: 'oops' as never }))).toThrow()
  })
})
})

describe('newsSentimentStore v9：受众标签（开放文本）', () => {
  const LEGACY_SQL = `create table news_sentiment (
    item_id text not null,
    source_id text not null,
    published_at text not null,
    scored_at text not null,
    polarity text not null,
    strength integer not null,
    confidence integer not null,
    symbols_json text not null,
    reason_code text not null,
    evidence_quote text,
    engine text not null,
    model_ref text,
    prompt_version text,
    rule_id text,
    caveats_json text not null,
    primary key (item_id, scored_at)
  )`

  it('读上一版（v8）写的行：受众列为空、行数不变、版本升到当前', () => {
    // 基础规范第 1 条：每次 bump 都要有一条「读上一版写的行」的回归。
    const dir = mkdtempSync(join(tmpdir(), 'news-sentiment-v9-'))
    const file = join(dir, 'store.sqlite')
    const db = new DatabaseSync(file)
    try {
      db.exec(LEGACY_SQL)
      db.prepare(`insert into news_sentiment (
        item_id, source_id, published_at, scored_at, polarity, strength, confidence,
        symbols_json, reason_code, evidence_quote, engine, model_ref, prompt_version, rule_id, caveats_json
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        'item-a', 'coindesk-rss', '2026-12-09T10:00:00.000Z', '2026-12-09T10:01:00.000Z',
        'bearish', 4, 80, '["BTC"]', 'news.rule.v1', 'quote', 'model', 'p:m', 'news-polarity-v1', null, '[]'
      )
      db.exec('pragma user_version = 8')
    } finally {
      db.close()
    }
    const store = createNewsSentimentSqliteStore(file)
    const record = store.getLatestSentiment('item-a', '2026-12-09T11:00:00.000Z')
    expect(record).toMatchObject({ itemId: 'item-a', polarity: 'bearish', strength: 4 })
    expect(record?.audienceTag).toBeUndefined()
    const check = new DatabaseSync(file)
    try {
      expect(check.prepare('select count(*) as count from news_sentiment').get()).toEqual({ count: 1 })
      expect(check.prepare('pragma user_version').get()).toEqual({ user_version: newsSentimentStoragePolicy.schemaVersion })
    } finally {
      check.close()
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it('受众标签原样往返：不做归一、不做词表匹配', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment({
      itemId: 'item-a', sourceId: 'coindesk-rss',
      publishedAt: '2026-10-24T12:00:00.000Z', scoredAt: '2026-10-24T12:01:00.000Z',
      polarity: 'bearish', strength: 4, symbols: ['BTC'], reasonCode: 'news.exploit.v1',
      engine: 'model', modelRef: 'p:m', caveats: [], audienceTag: '做ETH合约的短线交易者'
    })
    expect(store.getLatestSentiment('item-a', '2026-10-25T00:00:00.000Z')?.audienceTag)
      .toBe('做ETH合约的短线交易者')
  })

  it('v10：未核名字与受众原话各存一份，短版仍是读者看的那句', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment({
      itemId: 'item-a', sourceId: 'coindesk-rss',
      publishedAt: '2026-12-09T13:13:39.000Z', scoredAt: '2026-12-09T13:18:32.191Z',
      polarity: 'bullish', strength: 3, symbols: ['BTC'], reasonCode: 'news.other.v1',
      engine: 'model', modelRef: 'p:m', caveats: [],
      factText: '中国研究人员估计未来量子计算机可在21秒内破解比特币密钥。',
      factNamesUnverified: ['中国研究人员'],
      audienceTag: '关注量子计算对加密货币安全的人',
      audienceRaw: '关注量子计算对加密货币安全的长期持币者'
    })
    const record = store.getLatestSentiment('item-a', '2026-12-10T00:00:00.000Z')
    expect(record?.factNamesUnverified).toEqual(['中国研究人员'])
    expect(record?.audienceRaw).toBe('关注量子计算对加密货币安全的长期持币者')
    // 短版与原文是两个不同的东西：短版给读者看，原文给 R67 取。
    expect(record?.audienceTag).not.toBe(record?.audienceRaw)
  })

  it('v10 以前的旧行：未核名字读作缺席，不拿「空数组」冒充「核过没问题」', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment({
      itemId: 'item-b', sourceId: 'coindesk-rss',
      publishedAt: '2026-10-24T12:00:00.000Z', scoredAt: '2026-10-24T12:01:00.000Z',
      polarity: 'neutral', strength: 3, symbols: [], reasonCode: 'news.other.v1',
      engine: 'model', modelRef: 'p:m', caveats: []
    })
    const record = store.getLatestSentiment('item-b', '2026-10-25T00:00:00.000Z')
    expect(record?.factNamesUnverified).toBeUndefined()
    expect(record?.audienceRaw).toBeUndefined()
  })

  it('没有标签的行读出来是缺席（界面不留空 chip）', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment({
      itemId: 'item-b', sourceId: 'coindesk-rss',
      publishedAt: '2026-10-24T12:00:00.000Z', scoredAt: '2026-10-24T12:01:00.000Z',
      polarity: 'neutral', strength: 3, symbols: [], reasonCode: 'news.other.v1',
      engine: 'model', modelRef: 'p:m', caveats: []
    })
    expect(store.getLatestSentiment('item-b', '2026-10-25T00:00:00.000Z')?.audienceTag).toBeUndefined()
  })
})

describe('v16/v17 · scoring_json 与 strength 可空（迁移跑过线上库后代码必须跟上）', () => {
  it('库版本与代码一致，且 scoring_json 列存在（否则整块存储 fail-closed）', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    expect(newsSentimentStoragePolicy.schemaVersion).toBe(17)
    store.upsertSentiment(sentiment({}))
    // 旧行（没写 scoring_json）读得出来，字段缺席＝没记录，不编。
    const row = store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    expect(row?.polarity).toBe('bullish')
    expect(row?.strength).toBe(3)
  })

  it('把版本停在 15 的旧库升级到 16：不删行、补上 scoring_json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mi-news-v16-'))
    const file = join(dir, 'news.sqlite')
    const v15 = new DatabaseSync(file)
    v15.exec(`create table news_sentiment (
      item_id text not null, source_id text not null, published_at text not null, scored_at text not null,
      polarity text not null, strength integer not null, confidence integer not null, symbols_json text not null,
      reason_code text not null, evidence_quote text, engine text not null, model_ref text, prompt_version text,
      rule_id text, caveats_json text not null, primary key (item_id, scored_at))`)
    v15.exec(`insert into news_sentiment values ('old-row','coindesk-rss','2026-10-24T12:00:00.000Z',
      '2026-10-24T12:01:00.000Z','bearish',4,0,'[]','news.listing.v1',null,'model','p:m',null,null,'[]')`)
    v15.exec('pragma user_version = 15')
    v15.close()

    const migrated = createNewsSentimentSqliteStore(file)
    expect(migrated.getLatestSentiment('old-row', '2026-10-24T13:00:00.000Z')).toMatchObject({ polarity: 'bearish', strength: 4 })
    const check = new DatabaseSync(file)
    expect(Number((check.prepare('pragma user_version').get() as { user_version: number }).user_version)).toBe(17)
    check.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('三字段写进 scoring_json：各存各的，读回仍是三个（不回落 strength）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mi-news-grade-'))
    const file = join(dir, 'news.sqlite')
    const store = createNewsSentimentSqliteStore(file)
    const grade = {
      s1: 3, s2: 2, s3: 1, s4: 1, score: 20, magnitude: 8,
      s1Reason: '涉及 12 亿美元', s2Reason: '一个板块',
      systemic: true, sensitivity: 'high' as const
    }
    store.upsertSentiment(sentiment({ impactGrade: grade }))
    const check = new DatabaseSync(file)
    const raw = (check.prepare('select scoring_json from news_sentiment where item_id = ?').get('item-a') as { scoring_json?: string }).scoring_json
    check.close()
    // 四项依据原样写进 scoring_json（没写依据的项不出现该键）。
    expect(JSON.parse(String(raw))).toEqual({
      s1: 3, s2: 2, s3: 1, s4: 1, score: 20, magnitude: 8,
      s1Reason: '涉及 12 亿美元', s2Reason: '一个板块',
      systemic: true, sensitivity: 'high'
    })
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')?.impactGrade).toEqual(grade)
    rmSync(dir, { recursive: true, force: true })
  })

  it('strength 停写后：新行写 NULL、读回缺席；老行照旧读回原值（不回填）', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({}))
    store.upsertSentiment(sentiment({ itemId: 'item-new', strength: undefined, scoredAt: '2026-10-24T12:02:00.000Z' }))
    // 老行原值不动（列与读映射都保留）。
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')?.strength).toBe(3)
    // 新行没有 strength：缺席，不补 0/3。
    expect(store.getLatestSentiment('item-new', '2026-10-24T13:00:00.000Z')?.strength).toBeUndefined()
  })

})

describe('findItemIdByTitle：无 id 取素材的定位规则（2026-12-13 用户与 Chief 定）', () => {
  const TITLE = 'U.S. $10.8 Trillion Retirement Market May Open to Crypto'
  const TITLE_ZH = '美国10.8万亿美元退休市场或于2027年2月新规生效后开放加密货币投资'
  const AT = '2026-12-13T14:20:06.000Z'

  it('原题或中文译文完全相等、发布时间 ±60 秒内：命中那一条', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({ itemId: 'item-en', title: TITLE, publishedAt: AT }))
    store.upsertSentiment(sentiment({ itemId: 'item-zh', title: 'English original', titleZh: TITLE_ZH, publishedAt: AT }))

    expect(store.findItemIdByTitle({ title: TITLE, publishedAt: AT })).toBe('item-en')
    expect(store.findItemIdByTitle({ title: TITLE_ZH, publishedAt: AT })).toBe('item-zh')
    // 边界内：+59 秒仍算同一条。
    expect(store.findItemIdByTitle({ title: TITLE, publishedAt: '2026-12-13T14:21:05.000Z' })).toBe('item-en')
  })

  it('超出 ±60 秒：不命中（不拿「最近一条」顶替）', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({ itemId: 'item-en', title: TITLE, publishedAt: AT }))

    expect(store.findItemIdByTitle({ title: TITLE, publishedAt: '2026-12-13T14:22:00.000Z' })).toBeUndefined()
    expect(store.findItemIdByTitle({ title: TITLE, publishedAt: '2026-12-13T14:18:00.000Z' })).toBeUndefined()
  })

  it('标题只做去空白后的完全相等：前缀/近似标题都不命中', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({ itemId: 'item-en', title: TITLE, publishedAt: AT }))

    // 入参首尾空白会被去掉，去完相等就算同一条。
    expect(store.findItemIdByTitle({ title: `  ${TITLE} `, publishedAt: AT })).toBe('item-en')
    expect(store.findItemIdByTitle({ title: 'U.S. $10.8 Trillion Retirement Market', publishedAt: AT })).toBeUndefined()
  })

  it('同题同时刻命中两条：分不清是哪一条，返回 undefined 而不是挑一条', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({ itemId: 'item-a', title: TITLE, publishedAt: AT }))
    store.upsertSentiment(sentiment({ itemId: 'item-b', title: TITLE, publishedAt: AT }))

    expect(store.findItemIdByTitle({ title: TITLE, publishedAt: AT })).toBeUndefined()
  })

  it('同一条重复评分（多行同一 item）：仍定位到那一条', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({ itemId: 'item-a', title: TITLE, publishedAt: AT, scoredAt: '2026-12-13T14:21:00.000Z' }))
    store.upsertSentiment(sentiment({ itemId: 'item-a', title: TITLE, publishedAt: AT, scoredAt: '2026-12-13T14:22:00.000Z' }))

    expect(store.findItemIdByTitle({ title: TITLE, publishedAt: AT })).toBe('item-a')
  })

  it('入参不全：标题空或发布时间不可解析，直接 undefined', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    expect(store.findItemIdByTitle({ title: '  ', publishedAt: AT })).toBeUndefined()
    expect(store.findItemIdByTitle({ title: TITLE, publishedAt: 'not-a-time' })).toBeUndefined()
  })
})
