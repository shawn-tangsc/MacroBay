import type { DatabaseSync } from 'node:sqlite'

import { signalLedgerBaseKey } from '@platform/ai/analysis-run/run/signalLedgerKeys'

/**
 * 舆情准入→分析的内部 dispatch 账本（r57 P0，2026-12-25）。
 *
 * 只给能力内部用（不上屏、不改 `news_sentiment`）：每条准入记录一条，状态闭集
 * `pending|queued|succeeded|retry-wait|terminal`；`reason_code` 复用现有闭集。
 * 旧 `news-admission-v1` 行由一次性迁移写入 `terminal/sentiment-stale`（migration_id 可回滚）。
 */
export const NEWS_ANALYSIS_DISPATCH_TABLE_SQL = `
  create table if not exists news_analysis_dispatch (
    item_id text primary key,
    dedupe_key text not null,
    published_at text not null,
    admitted_at text not null,
    state text not null check (state in ('pending','queued','succeeded','retry-wait','terminal')),
    reason_code text,
    attempts integer not null default 0,
    next_retry_at text,
    terminal_at text,
    last_ledger_id text,
    migration_id text,
    updated_at text
  );
  create unique index if not exists idx_news_analysis_dispatch_dedupe on news_analysis_dispatch(dedupe_key);
  create index if not exists idx_news_analysis_dispatch_state on news_analysis_dispatch(state, next_retry_at);
`

export const NEWS_ANALYSIS_DISPATCH_STATES = ['pending', 'queued', 'succeeded', 'retry-wait', 'terminal'] as const
export type NewsAnalysisDispatchState = (typeof NEWS_ANALYSIS_DISPATCH_STATES)[number]

export const LEGACY_DISPATCH_MIGRATION_ID = 'legacy-admission-only-2026-12-25'

export type NewsAnalysisDispatchRow = Readonly<{
  itemId: string
  dedupeKey: string
  publishedAt: string
  admittedAt: string
  state: NewsAnalysisDispatchState
  reasonCode?: string
  attempts: number
  nextRetryAt?: string
  terminalAt?: string
  lastLedgerId?: string
  migrationId?: string
  updatedAt?: string
}>

function rowOf(raw: Record<string, unknown>): NewsAnalysisDispatchRow {
  return {
    itemId: String(raw.item_id),
    dedupeKey: String(raw.dedupe_key),
    publishedAt: String(raw.published_at),
    admittedAt: String(raw.admitted_at),
    state: String(raw.state) as NewsAnalysisDispatchState,
    ...(raw.reason_code == null ? {} : { reasonCode: String(raw.reason_code) }),
    attempts: Number(raw.attempts ?? 0),
    ...(raw.next_retry_at == null ? {} : { nextRetryAt: String(raw.next_retry_at) }),
    ...(raw.terminal_at == null ? {} : { terminalAt: String(raw.terminal_at) }),
    ...(raw.last_ledger_id == null ? {} : { lastLedgerId: String(raw.last_ledger_id) }),
    ...(raw.migration_id == null ? {} : { migrationId: String(raw.migration_id) }),
    ...(raw.updated_at == null ? {} : { updatedAt: String(raw.updated_at) })
  }
}

export function createNewsAnalysisDispatchStore(db: DatabaseSync) {
  const selectOne = (where: string, value: string): NewsAnalysisDispatchRow | undefined => {
    const raw = db.prepare(`select * from news_analysis_dispatch where ${where} = ?`).get(value) as
      | Record<string, unknown>
      | undefined
    return raw === undefined ? undefined : rowOf(raw)
  }

  return {
    /** 准入落占位行后写 dispatch：`insert or ignore`；已有 succeeded/terminal 不改回 pending。 */
    recordAdmissionDispatch(input: Readonly<{
      itemId: string
      dedupeKey: string
      publishedAt: string
      admittedAt: string
    }>): NewsAnalysisDispatchRow | undefined {
      db.prepare(`
        insert or ignore into news_analysis_dispatch
          (item_id, dedupe_key, published_at, admitted_at, state, attempts, updated_at)
        values (?, ?, ?, ?, 'pending', 0, ?)
      `).run(input.itemId, input.dedupeKey, input.publishedAt, input.admittedAt, input.admittedAt)
      return selectOne('item_id', input.itemId)
    },

    getDispatch(itemId: string): NewsAnalysisDispatchRow | undefined {
      return selectOne('item_id', itemId)
    },

    getDispatchByDedupeKey(dedupeKey: string): NewsAnalysisDispatchRow | undefined {
      return selectOne('dedupe_key', dedupeKey)
    },

    listOpenDispatches(): readonly NewsAnalysisDispatchRow[] {
      const rows = db.prepare(`
        select * from news_analysis_dispatch
        where state in ('pending','queued','retry-wait')
        order by published_at asc, item_id asc
      `).all() as Array<Record<string, unknown>>
      return rows.map(rowOf)
    },

    listDispatches(): readonly NewsAnalysisDispatchRow[] {
      const rows = db.prepare('select * from news_analysis_dispatch order by published_at asc, item_id asc')
        .all() as Array<Record<string, unknown>>
      return rows.map(rowOf)
    },

    markDispatchQueued(input: Readonly<{ itemId: string; updatedAt: string; lastLedgerId?: string }>): number {
      const result = db.prepare(`
        update news_analysis_dispatch
        set state = 'queued', next_retry_at = null, updated_at = ?, last_ledger_id = coalesce(?, last_ledger_id)
        where item_id = ? and state not in ('succeeded','terminal')
      `).run(input.updatedAt, input.lastLedgerId ?? null, input.itemId)
      return Number(result.changes)
    },

    markDispatchRetryWait(input: Readonly<{
      itemId: string
      reasonCode?: string
      attempts: number
      nextRetryAt: string
      updatedAt: string
      lastLedgerId?: string
    }>): number {
      const result = db.prepare(`
        update news_analysis_dispatch
        set state = 'retry-wait', reason_code = ?, attempts = ?, next_retry_at = ?, updated_at = ?,
            last_ledger_id = coalesce(?, last_ledger_id)
        where item_id = ? and state not in ('succeeded','terminal')
      `).run(input.reasonCode ?? null, input.attempts, input.nextRetryAt, input.updatedAt, input.lastLedgerId ?? null, input.itemId)
      return Number(result.changes)
    },

    markDispatchTerminal(input: Readonly<{
      itemId: string
      reasonCode: string
      terminalAt: string
    }>): number {
      const result = db.prepare(`
        update news_analysis_dispatch
        set state = 'terminal', reason_code = ?, terminal_at = ?, next_retry_at = null, updated_at = ?
        where item_id = ? and state != 'succeeded'
      `).run(input.reasonCode, input.terminalAt, input.terminalAt, input.itemId)
      return Number(result.changes)
    },

    markDispatchSucceeded(input: Readonly<{ itemId: string; updatedAt: string }>): number {
      const result = db.prepare(`
        update news_analysis_dispatch
        set state = 'succeeded', next_retry_at = null, terminal_at = null, updated_at = ?
        where item_id = ?
      `).run(input.updatedAt, input.itemId)
      return Number(result.changes)
    },

    /** 准入记录（`news-admission-v1`）在 [from, to] 发布窗口内的 itemId（按发布时间倒序，去重）。 */
    listAdmissionItemIds(input: Readonly<{ from: string; to: string }>): readonly string[] {
      const rows = db.prepare(`
        select item_id, max(scored_at) as scored_at from news_sentiment
        where prompt_version = 'news-admission-v1' and published_at >= ? and published_at <= ?
        group by item_id order by scored_at desc, item_id asc
      `).all(input.from, input.to) as Array<{ item_id?: unknown }>
      return rows.map((row) => String(row.item_id))
    },

    /**
     * 旧 `news-admission-v1` 行一次性补 dispatch（幂等、只插入不改 `news_sentiment`）。
     * `succeededItemIds` 由 runtime 从成功运行的触发账本注入：命中者写 `succeeded`，
     * 其余才写 `terminal/sentiment-stale`（分析成功不改 admission 行的 prompt_version，
     * 不能把已成功的旧行错标成 terminal）。返回审计计数；回滚只删 migration_id 对应行。
     */
    migrateLegacyAdmissionDispatches(input: Readonly<{
      migrationId: string
      now: string
      succeededItemIds?: readonly string[]
    }>): Readonly<{ scanned: number; inserted: number; succeeded: number; terminal: number; repaired: number }> {
      const succeededKeys = new Set<string>()
      for (const raw of input.succeededItemIds ?? []) {
        const base = signalLedgerBaseKey(String(raw).trim())
        const itemId = base.startsWith('item:') ? base.slice('item:'.length) : base
        if (itemId.length > 0) succeededKeys.add(itemId)
      }
      const existing = new Set(
        (db.prepare('select item_id from news_analysis_dispatch').all() as Array<{ item_id?: unknown }>)
          .map((row) => String(row.item_id))
      )
      const rows = db.prepare(`
        select item_id, published_at, scored_at from news_sentiment
        where prompt_version = 'news-admission-v1'
      `).all() as Array<{ item_id?: unknown; published_at?: unknown; scored_at?: unknown }>
      const insert = db.prepare(`
        insert or ignore into news_analysis_dispatch
          (item_id, dedupe_key, published_at, admitted_at, state, reason_code, attempts,
           terminal_at, migration_id, updated_at)
        values (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
      `)
      let inserted = 0
      let succeeded = 0
      let terminal = 0
      let repaired = 0
      const repair = db.prepare(`
        update news_analysis_dispatch
        set state = 'succeeded', reason_code = null, terminal_at = null, next_retry_at = null, updated_at = ?
        where item_id = ? and migration_id = ? and state = 'terminal'
      `)
      db.exec('begin immediate')
      try {
        // 旧版迁移先把所有 admission 行标成 terminal：若线上已跑过旧迁移，这里按成功集合纠正回来。
        for (const itemId of succeededKeys) {
          if (!existing.has(itemId)) continue
          repaired += Number(repair.run(input.now, itemId, input.migrationId).changes)
        }
        for (const row of rows) {
          const itemId = String(row.item_id)
          if (existing.has(itemId)) continue
          const isSucceeded = succeededKeys.has(itemId)
          const changes = Number(insert.run(
            itemId,
            `item:${itemId}`,
            String(row.published_at),
            String(row.scored_at),
            isSucceeded ? 'succeeded' : 'terminal',
            isSucceeded ? null : 'sentiment-stale',
            isSucceeded ? null : input.now,
            input.migrationId,
            input.now
          ).changes)
          if (changes === 0) continue
          inserted += changes
          if (isSucceeded) succeeded += 1
          else terminal += 1
        }
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
      return { scanned: rows.length, inserted, succeeded, terminal, repaired }
    },

    rollbackLegacyAdmissionDispatches(migrationId: string): number {
      const result = db.prepare('delete from news_analysis_dispatch where migration_id = ?').run(migrationId)
      return Number(result.changes)
    }
  }
}

export type NewsAnalysisDispatchStore = ReturnType<typeof createNewsAnalysisDispatchStore>
