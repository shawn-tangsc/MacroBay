import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { squareHotTopicsPolicy, type SquareHotTopicsCapture, type SquareHotTopicRow } from '../../../contracts/squareHotTopics'
import {
  isSquareHotTopicClassifyState,
  isSquareHotTopicInterpretedState,
  planSquareHotTopicsLifecycle,
  squareHotTopicSlug,
  type SquareHotTopicClassifyState,
  type SquareHotTopicInterpretedState
} from './squareHotTopicsLifecycle'

/**
 * 热门话题的落库（用户 2026-12-06 定，30 分钟一次；2026-12-07 加热点线状态机）。
 *
 * **单独一个文件**：舆情库按版本原地迁移，为一张只在看、只保留最近一次抓取的表去 bump 它，
 * 等于让读者历史的迁移风险换一张榜单。与推送账本、自动分析基线同一个理由、同一种做法。
 *
 * 三条口径写在这里，不留给调用方记：
 * 1. **失败不写库**：抓不到就不调 `replaceCapture`，上一版原样留着——`readLatest` 会带
 *    `capturedAt` 与 `stale`，界面必须说「上一次成功 · 几点」，不许把旧表当新表用；
 *    失败轮也不更新 `last_seen_at`、不制造「掉榜」；
 * 2. **沿用有上限**：超过 `staleAfterMs`（三个抓取周期）就是过期，调用方据此报「这一次抓不到」，
 *    而不是继续展示两小时前的榜单；
 * 3. **状态机在替换时算**：整表仍只留最近一份榜单，但每一行带着 `first_seen_at` / `seen_count`
 *    等状态；下一次替换时用**上一版的状态 + 本轮抓取**算新/旧/重判，旧行没有这些列时按 NULL 归一。
 */
export const squareHotTopicsStoragePolicy = Object.freeze({
  fileName: 'intelligence-square-hot-topics.sqlite'
})

export type SquareHotTopicsLatest = Readonly<{
  capture: SquareHotTopicsCapture
  /** 距 `now` 已超过 `staleAfterMs`：界面必须按「过期」说话，不能当最新。 */
  stale: boolean
}>

/** 申猴批量分类的一条结果（与提示词输出一一对应）。 */
export type SquareHotTopicClassification = Readonly<{
  coin?: string
  sector?: string
  /** 某问没拿到就缺席（不是整条失败）；重要性缺席时不会进入解读。 */
  eventKind?: string
  importance?: number
  why?: string
  /** 谁会最关心（2026-12-09 第 5 问）。 */
  audience?: string
  /** 独立的市场影响（是/否）；只用于对外（发帖/推送），不参与重要性。 */
  marketImpact?: boolean
}>

/** 当前一份榜单里每个话题的状态（`listTopicStates` 的返回；下一段批量分类也读它）。 */
export type SquareHotTopicTopicState = Readonly<{
  slug: string
  topicTag: string
  topicUrl: string
  rank: number
  discussingCount?: number
  firstSeenAt: string
  lastSeenAt: string
  seenCount: number
  discussingFirst?: number
  rankPrev?: number
  discussingPrev?: number
  classifyState: SquareHotTopicClassifyState
  importance?: number
  eventKind?: string
  interpretedState: SquareHotTopicInterpretedState
  reasonCode?: string
  classificationJson?: string
  interpretation?: string
  interpretedAt?: string
  /** 巡榜判读：是否值得发帖（契约 deservesPosting 决定）、一句理由、深读完成时刻。 */
  postWorthy?: boolean
  postReason?: string
  deepReadAt?: string
}>

/** 生命周期列（幂等迁移：旧库逐列 `add column`，已有列在 SQLite 里报 duplicate、忽略）。 */
const LIFECYCLE_COLUMNS = [
  ['first_seen_at', 'text'],
  ['last_seen_at', 'text'],
  ['seen_count', 'integer'],
  ['discussing_first', 'integer'],
  ['rank_prev', 'integer'],
  ['discussing_prev', 'integer'],
  ['classify_state', 'text'],
  ['importance', 'integer'],
  ['event_kind', 'text'],
  ['interpreted_state', 'text'],
  ['reason_code', 'text'],
  ['slug', 'text'],
  ['classification_json', 'text'],
  ['interpretation_zh', 'text'],
  ['interpreted_at', 'text'],
  ['post_worthy', 'integer'],
  ['post_reason', 'text'],
  ['deep_read_at', 'text']
] as const

const CREATE_TABLE_SQL = `
  create table if not exists square_hot_topic (
    captured_at text not null,
    rank integer not null,
    topic_tag text not null,
    topic_url text not null,
    coin_symbol text,
    coin_change text,
    discussing_count integer,
    source_page text not null,
    first_seen_at text,
    last_seen_at text,
    seen_count integer,
    discussing_first integer,
    rank_prev integer,
    discussing_prev integer,
    classify_state text,
    importance integer,
    event_kind text,
    interpreted_state text,
    reason_code text,
    slug text,
    classification_json text,
    interpretation_zh text,
    interpreted_at text,
    post_worthy integer,
    post_reason text,
    deep_read_at text,
    primary key (captured_at, rank)
  );
`

const CREATE_PATROL_SQL = `
  create table if not exists square_hot_patrol (
    at text primary key,
    change_json text not null,
    agent_called integer not null,
    interpretation_zh text,
    created_at text not null
  );
`

const CREATE_DAILY_SQL = `
  create table if not exists square_hot_daily_summary (
    slot_key text primary key,
    summary_zh text not null,
    created_at text not null
  );
`

const INSERT_SQL = `
  insert into square_hot_topic (
    captured_at, rank, topic_tag, topic_url, coin_symbol, coin_change, discussing_count, source_page,
    first_seen_at, last_seen_at, seen_count, discussing_first, rank_prev, discussing_prev,
    classify_state, importance, event_kind, interpreted_state, reason_code,
    slug, classification_json, interpretation_zh, interpreted_at,
    post_worthy, post_reason, deep_read_at
  ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`

export function createSquareHotTopicsStore(filePath: string) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db: DatabaseSync = openSqliteDatabase(filePath)
  db.exec(CREATE_TABLE_SQL)
  ensureLifecycleColumns(db)
  db.exec(CREATE_PATROL_SQL)
  db.exec(CREATE_DAILY_SQL)

  /** 当前这份榜单的逐话题状态；旧行（新列为 NULL）按「见过的第一版」归一。 */
  /** 上一次抓取的话题 URL（`replaceCapture` 换榜前留存，供巡榜算「掉榜」）。 */
  let previousTopicUrls: readonly string[] = []
  const listTopicStates = (): SquareHotTopicTopicState[] => {
    const rows = db.prepare(`
      select rank, topic_tag, topic_url, discussing_count, captured_at,
             first_seen_at, last_seen_at, seen_count, discussing_first, rank_prev, discussing_prev,
             classify_state, importance, event_kind, interpreted_state, reason_code,
             slug, classification_json, interpretation_zh, interpreted_at,
             post_worthy, post_reason, deep_read_at
      from square_hot_topic order by rank asc
    `).all() as Array<Record<string, unknown>>
    return rows.flatMap((row) => {
      const topicUrl = String(row.topic_url)
      const slug = squareHotTopicSlug(topicUrl)
      if (slug === undefined) return []
      const capturedAt = String(row.captured_at)
      const discussingCount = row.discussing_count == null ? undefined : Number(row.discussing_count)
      const discussingFirst = row.discussing_first == null
        ? discussingCount
        : Number(row.discussing_first)
      return [{
        slug,
        topicTag: String(row.topic_tag),
        topicUrl,
        rank: Number(row.rank),
        ...(discussingCount === undefined ? {} : { discussingCount }),
        firstSeenAt: typeof row.first_seen_at === 'string' ? row.first_seen_at : capturedAt,
        lastSeenAt: typeof row.last_seen_at === 'string' ? row.last_seen_at : capturedAt,
        seenCount: row.seen_count == null ? 1 : Number(row.seen_count),
        ...(discussingFirst === undefined ? {} : { discussingFirst }),
        ...(row.rank_prev == null ? {} : { rankPrev: Number(row.rank_prev) }),
        ...(row.discussing_prev == null ? {} : { discussingPrev: Number(row.discussing_prev) }),
        classifyState: isSquareHotTopicClassifyState(row.classify_state) ? row.classify_state : 'pending',
        ...(row.importance == null ? {} : { importance: Number(row.importance) }),
        ...(row.event_kind == null ? {} : { eventKind: String(row.event_kind) }),
        interpretedState: isSquareHotTopicInterpretedState(row.interpreted_state) ? row.interpreted_state : 'none',
        ...(row.reason_code == null ? {} : { reasonCode: String(row.reason_code) }),
        ...(row.classification_json == null ? {} : { classificationJson: String(row.classification_json) }),
        ...(row.interpretation_zh == null ? {} : { interpretation: String(row.interpretation_zh) }),
        ...(row.interpreted_at == null ? {} : { interpretedAt: String(row.interpreted_at) }),
        ...(row.post_worthy == null ? {} : { postWorthy: Number(row.post_worthy) === 1 }),
        ...(row.post_reason == null ? {} : { postReason: String(row.post_reason) }),
        ...(row.deep_read_at == null ? {} : { deepReadAt: String(row.deep_read_at) })
      }]
    })
  }

  return {
    /**
     * 批量分类成功后落一条：分类状态、重要性、事件类与分类原文（币种/板块/why）。
     * `interpretedState` 由调用方按阈值给：过阈值进 `pending`，否则 `none`。
     */
    applyTopicClassification(input: {
      slug: string
      classification: SquareHotTopicClassification
      interpretedState: 'pending' | 'none'
      /** 缺了哪几问时记具名码；全齐就不记。 */
      reasonCode?: string
    }): void {
      db.prepare(`
        update square_hot_topic
        set classify_state = 'classified', importance = ?, event_kind = ?, classification_json = ?,
            reason_code = ?, interpreted_state = ?
        where slug = ?
      `).run(
        input.classification.importance ?? null,
        input.classification.eventKind ?? null,
        JSON.stringify(input.classification),
        input.reasonCode ?? null,
        input.interpretedState,
        input.slug
      )
    },

    /** 某条分类输出坏了：只把这一条留回 pending，记具名码，下轮重试。 */
    markTopicClassifyInvalid(slug: string, code: string): void {
      db.prepare(`update square_hot_topic set classify_state = 'pending', reason_code = ? where slug = ?`).run(code, slug)
    },

    /** 整批调用失败：所有待判话题留回 pending，不静默标成已判。 */
    markTopicClassifyFailed(slugs: readonly string[], code: string): void {
      const update = db.prepare(`update square_hot_topic set classify_state = 'pending', reason_code = ? where slug = ?`)
      for (const slug of slugs) update.run(code, slug)
    },

    /** 三段解读落库：正文含代码前置的身份行；解读状态 done。 */
    applyTopicInterpretation(input: { slug: string; interpretation: string; interpretedAt: string; reasonCode?: string }): void {
      db.prepare(`
        update square_hot_topic
        set interpreted_state = 'done', interpretation_zh = ?, interpreted_at = ?, reason_code = ?
        where slug = ?
      `).run(input.interpretation, input.interpretedAt, input.reasonCode ?? null, input.slug)
    },

    /** 解读调用/校验失败：状态 failed（不再自动重试这条解读），原因具名。 */
    markTopicInterpretationFailed(slug: string, code: string): void {
      db.prepare(`update square_hot_topic set interpreted_state = 'failed', reason_code = ? where slug = ?`).run(code, slug)
    },

    /**
     * 用新的一次抓取替换旧的那一次。整表只留最近一份：榜单是「现在怎么样」，不是历史序列。
     * 状态机在删除之前用**上一版的状态 + 本轮抓取**算好；在一个事务里删旧插新——
     * 中途失败不会留下「一半旧一半新」的榜单。
     *
     * **失败轮不要调它**：抓取失败时上一版原样留着，`last_seen_at` 不动，也不制造「掉榜」。
     */
    replaceCapture(capture: SquareHotTopicsCapture): void {
      const previous = listTopicStates()
      previousTopicUrls = previous.map((state) => state.topicUrl)
      const plan = planSquareHotTopicsLifecycle({ previous, current: capture })
      const insert = db.prepare(INSERT_SQL)
      db.exec('begin immediate')
      try {
        db.exec('delete from square_hot_topic;')
        for (const state of [...plan.newTopics, ...plan.updatedTopics]) {
          const row = state.row
          insert.run(
            capture.capturedAt,
            row.rank,
            row.topicTag,
            row.topicUrl,
            row.coinSymbol ?? null,
            row.coinChange ?? null,
            row.discussingCount ?? null,
            capture.sourcePage,
            state.firstSeenAt,
            state.lastSeenAt,
            state.seenCount,
            state.discussingFirst ?? null,
            state.rankPrev ?? null,
            state.discussingPrev ?? null,
            state.classifyState,
            state.importance ?? null,
            state.eventKind ?? null,
            state.interpretedState,
            state.reasonCode ?? null,
            state.slug,
            state.classificationJson ?? null,
            state.interpretation ?? null,
            state.interpretedAt ?? null,
            state.postWorthy == null ? null : state.postWorthy ? 1 : 0,
            state.postReason ?? null,
            state.deepReadAt ?? null
          )
        }
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
    },

    /** 当前榜单的逐话题状态：新/旧/重判的判据与下一段批量分类都读它。 */
    listTopicStates,

    /**
     * 最近一次**成功**抓取。从没抓到过是 `undefined`（不是空列表：那是「没有这个话题」）。
     * `now` 由调用方给，陈旧判断只用它，不读机器时间——测试与 `--mi-clock-z` 都看得见。
     */
    readLatest(now: string): SquareHotTopicsLatest | undefined {
      const latest = db.prepare('select max(captured_at) as captured_at from square_hot_topic').get() as
        | { captured_at?: unknown }
        | undefined
      const capturedAt = typeof latest?.captured_at === 'string' ? latest.captured_at : undefined
      if (capturedAt === undefined) return undefined
      const rows = db.prepare(`
        select rank, topic_tag, topic_url, coin_symbol, coin_change, discussing_count, source_page
        from square_hot_topic where captured_at = ? order by rank asc
      `).all(capturedAt) as Array<Record<string, unknown>>
      const items: SquareHotTopicRow[] = rows.map((row) => ({
        rank: Number(row.rank),
        topicTag: String(row.topic_tag),
        topicUrl: String(row.topic_url),
        ...(row.coin_symbol == null ? {} : { coinSymbol: String(row.coin_symbol) }),
        ...(row.coin_change == null ? {} : { coinChange: String(row.coin_change) }),
        ...(row.discussing_count == null ? {} : { discussingCount: Number(row.discussing_count) })
      }))
      return {
        capture: { items, capturedAt, sourcePage: String(rows[0]?.source_page ?? '') },
        stale: isStale(capturedAt, now)
      }
    },

    /** 上一次抓取的话题 URL（换榜前留存）；巡榜用它算「掉榜」。 */
    previousTopicUrls(): readonly string[] {
      return previousTopicUrls
    },

    /** 巡榜判读写回：三段解读、是否值得发帖、一句理由、深读时刻。 */
    applyPatrolResult(input: {
      slug: string
      interpretation?: string
      postWorthy?: boolean
      postReason?: string
      deepReadAt?: string
    }): void {
      if (input.interpretation !== undefined) {
        db.prepare(`
          update square_hot_topic
          set interpretation_zh = ?, interpreted_state = 'done', interpreted_at = ?
          where slug = ?
        `).run(input.interpretation, input.deepReadAt ?? new Date().toISOString(), input.slug)
      }
      if (input.postWorthy !== undefined || input.postReason !== undefined || input.deepReadAt !== undefined) {
        db.prepare(`
          update square_hot_topic
          set post_worthy = coalesce(?, post_worthy), post_reason = coalesce(?, post_reason),
              deep_read_at = coalesce(?, deep_read_at)
          where slug = ?
        `).run(
          input.postWorthy === undefined ? null : input.postWorthy ? 1 : 0,
          input.postReason ?? null,
          input.deepReadAt ?? null,
          input.slug
        )
      }
    },

    /** 每轮巡榜一行：时间、变化摘要、是否叫了申猴、判读正文。 */
    writePatrolRound(input: { at: string; change: unknown; agentCalled: boolean; interpretation?: string }): void {
      db.prepare(`
        insert or replace into square_hot_patrol (at, change_json, agent_called, interpretation_zh, created_at)
        values (?, ?, ?, ?, ?)
      `).run(input.at, JSON.stringify(input.change), input.agentCalled ? 1 : 0, input.interpretation ?? null, input.at)
    },

    listPatrolRounds(limit = 20): readonly Readonly<{
      at: string
      changeJson: string
      agentCalled: boolean
      interpretation?: string
      createdAt: string
    }>[] {
      return (db.prepare(`
        select at, change_json, agent_called, interpretation_zh, created_at
        from square_hot_patrol order by at desc limit ?
      `).all(limit) as Array<Record<string, unknown>>).map((row) => ({
        at: String(row.at),
        changeJson: String(row.change_json),
        agentCalled: Number(row.agent_called) === 1,
        ...(row.interpretation_zh == null ? {} : { interpretation: String(row.interpretation_zh) }),
        createdAt: String(row.created_at)
      }))
    },

    /** 每日三次综述按「本地日期+时段」唯一，重复触发只覆盖不新增。 */
    writeDailySummary(input: { slotKey: string; summary: string; at: string }): void {
      db.prepare(`
        insert or replace into square_hot_daily_summary (slot_key, summary_zh, created_at) values (?, ?, ?)
      `).run(input.slotKey, input.summary, input.at)
    },

    hasDailySummary(slotKey: string): boolean {
      return db.prepare('select 1 as present from square_hot_daily_summary where slot_key = ?').get(slotKey) !== undefined
    },

    listDailySummaries(limit = 30): readonly Readonly<{ slotKey: string; summary: string; createdAt: string }>[] {
      return (db.prepare(`
        select slot_key, summary_zh, created_at from square_hot_daily_summary order by slot_key desc limit ?
      `).all(limit) as Array<Record<string, unknown>>).map((row) => ({
        slotKey: String(row.slot_key),
        summary: String(row.summary_zh),
        createdAt: String(row.created_at)
      }))
    }
  }
}

/**
 * 幂等迁移：旧库只有基础列（没有 `first_seen_at` 等）时逐列补；旧行的新列保持 NULL。
 * 只捕获「列已存在」这一种错，别的（磁盘/权限/表不存在）照旧炸出来。
 */
function ensureLifecycleColumns(db: DatabaseSync): void {
  for (const [name, type] of LIFECYCLE_COLUMNS) {
    try {
      db.exec(`alter table square_hot_topic add column ${name} ${type}`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!/duplicate column name/i.test(message)) throw error
    }
  }
}

/**
 * 读侧该怎么说（Chief 2026-12-06 的验收边界）：
 * - 90 分钟内：给榜单，并带 `capturedAt`（界面写「上一次成功 · HH:mm」）；
 * - 超过 90 分钟（三个周期）：**改错误态、不显示榜单数字**——旧榜当新榜用就是假话。
 *
 * 放在这里而不是界面：这是「能不能用」的判据，界面只负责把三种状态画出来。
 */
export type SquareHotTopicsDisplay =
  | Readonly<{ state: 'ok'; capturedAt: string; items: readonly SquareHotTopicRow[] }>
  | Readonly<{ state: 'expired'; capturedAt: string }>
  | Readonly<{ state: 'not-captured' }>

export function resolveSquareHotTopicsDisplay(latest: SquareHotTopicsLatest | undefined): SquareHotTopicsDisplay {
  if (latest === undefined) return { state: 'not-captured' }
  if (latest.stale) return { state: 'expired', capturedAt: latest.capture.capturedAt }
  return { state: 'ok', capturedAt: latest.capture.capturedAt, items: latest.capture.items }
}

function isStale(capturedAt: string, now: string): boolean {
  const captured = Date.parse(capturedAt)
  const current = Date.parse(now)
  // 读不出来的时刻不猜：宁可报过期，也不把一份来历不明的榜单当最新。
  if (!Number.isFinite(captured) || !Number.isFinite(current)) return true
  return current - captured > squareHotTopicsPolicy.staleAfterMs
}
