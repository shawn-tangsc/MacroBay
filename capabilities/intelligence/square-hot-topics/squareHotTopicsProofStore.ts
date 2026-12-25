import type { DatabaseSync } from 'node:sqlite'

import { CREATE_NEW_LEDGER_TABLE_SQL } from './squareHotTopicsNewLedger'
import type {
  HotTopicProofErrorCode,
  HotTopicProofEvidenceKind,
  HotTopicProofRecord,
  HotTopicProofState
} from '../contracts/hotTopicProof'

/** 测试/兼容别名：新话题账本建表 SQL 只在新账本模块写一份。 */
export const CREATE_HOT_TOPIC_NEW_TABLE_SQL = CREATE_NEW_LEDGER_TABLE_SQL

/**
 * 新内部表 `square_hot_topic_proof`（#85 §3.1）：证明/尝试记录，权威、永久保留、只追加。
 * 不往 `square_hot_topic_new` 加证明列；下游按 slug 关联 proven+eligible。
 */
export const CREATE_HOT_TOPIC_PROOF_TABLE_SQL = `
  create table if not exists square_hot_topic_proof (
    slug text primary key,
    topic_tag text not null,
    topic_url text not null,
    rank integer not null,
    discussing_count integer,
    first_seen_at text not null,
    market_info integer,
    state text not null,
    attempts integer not null default 0,
    last_attempt_at text,
    next_attempt_at text,
    last_error_code text,
    source_url text,
    source_name text,
    evidence text,
    evidence_kind text,
    source_published_at text,
    proof_fetched_at text,
    provider_id text,
    query text,
    eligible integer,
    backfill_run_id text,
    claim_token text,
    claimed_at text,
    claim_expires_at text,
    updated_at text not null
  );
`

export function ensureSquareHotTopicsProofSchema(db: DatabaseSync): void {
  db.exec(CREATE_HOT_TOPIC_PROOF_TABLE_SQL)
  const columns = db.prepare('pragma table_info(square_hot_topic_proof)').all() as Array<{ name: string }>
  const names = new Set(columns.map(column => column.name))
  for (const [name, type] of [
    ['claim_token', 'text'], ['claimed_at', 'text'], ['claim_expires_at', 'text']
  ] as const) {
    if (!names.has(name)) db.exec(`alter table square_hot_topic_proof add column ${name} ${type}`)
  }
}

const PROOF_STATES: readonly HotTopicProofState[] = ['pending', 'filtered', 'proven', 'unproven', 'unavailable', 'exhausted']
const ERROR_CODES: readonly HotTopicProofErrorCode[] = [
  'provider-unwired', 'provider-not-ready', 'search-error', 'search-timeout',
  'fetch-error', 'fetch-timeout', 'fetch-http-error', 'none'
]

function recordOfRow(row: Record<string, unknown>): HotTopicProofRecord {
  return {
    slug: String(row.slug),
    topicTag: String(row.topic_tag),
    topicUrl: String(row.topic_url),
    rank: Number(row.rank),
    ...(row.discussing_count == null ? {} : { discussingCount: Number(row.discussing_count) }),
    firstSeenAt: String(row.first_seen_at),
    ...(row.market_info == null ? {} : { marketInfo: Number(row.market_info) === 1 }),
    state: (PROOF_STATES.includes(row.state as HotTopicProofState) ? row.state : 'pending') as HotTopicProofState,
    attempts: Number(row.attempts ?? 0),
    ...(row.last_attempt_at == null ? {} : { lastAttemptAt: String(row.last_attempt_at) }),
    ...(row.next_attempt_at == null ? {} : { nextAttemptAt: String(row.next_attempt_at) }),
    ...(row.last_error_code == null ? {} : { lastErrorCode: String(row.last_error_code) as HotTopicProofErrorCode }),
    ...(row.source_url == null ? {} : { sourceUrl: String(row.source_url) }),
    ...(row.source_name == null ? {} : { sourceName: String(row.source_name) }),
    ...(row.evidence == null ? {} : { evidence: String(row.evidence) }),
    ...(row.evidence_kind == null ? {} : { evidenceKind: String(row.evidence_kind) as HotTopicProofEvidenceKind }),
    ...(row.source_published_at == null ? {} : { sourcePublishedAt: String(row.source_published_at) }),
    ...(row.proof_fetched_at == null ? {} : { proofFetchedAt: String(row.proof_fetched_at) }),
    ...(row.provider_id == null ? {} : { providerId: String(row.provider_id) }),
    ...(row.query == null ? {} : { query: String(row.query) }),
    ...(row.eligible == null ? {} : { eligible: Number(row.eligible) === 1 }),
    ...(row.backfill_run_id == null ? {} : { backfillRunId: String(row.backfill_run_id) }),
    ...(row.claim_token == null ? {} : { claimToken: String(row.claim_token) }),
    ...(row.claimed_at == null ? {} : { claimedAt: String(row.claimed_at) }),
    ...(row.claim_expires_at == null ? {} : { claimExpiresAt: String(row.claim_expires_at) }),
    updatedAt: String(row.updated_at)
  }
}

export function createSquareHotTopicsProofStore(db: DatabaseSync) {
  ensureSquareHotTopicsProofSchema(db)
  const getProof = (slug: string): HotTopicProofRecord | undefined => {
    const row = db.prepare('select * from square_hot_topic_proof where slug = ?').get(slug) as Record<string, unknown> | undefined
    return row === undefined ? undefined : recordOfRow(row)
  }
  const saveProof = (record: HotTopicProofRecord): void => {
    db.prepare(`
      insert or replace into square_hot_topic_proof (
        slug, topic_tag, topic_url, rank, discussing_count, first_seen_at, market_info, state, attempts,
        last_attempt_at, next_attempt_at, last_error_code, source_url, source_name, evidence, evidence_kind,
        source_published_at, proof_fetched_at, provider_id, query, eligible, backfill_run_id,
        claim_token, claimed_at, claim_expires_at, updated_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.slug, record.topicTag, record.topicUrl, record.rank, record.discussingCount ?? null,
      record.firstSeenAt, record.marketInfo === undefined ? null : record.marketInfo ? 1 : 0,
      record.state, record.attempts, record.lastAttemptAt ?? null, record.nextAttemptAt ?? null,
      record.lastErrorCode ?? null, record.sourceUrl ?? null, record.sourceName ?? null,
      record.evidence ?? null, record.evidenceKind ?? null, record.sourcePublishedAt ?? null,
      record.proofFetchedAt ?? null, record.providerId ?? null, record.query ?? null,
      record.eligible === undefined ? null : record.eligible ? 1 : 0,
      record.backfillRunId ?? null,
      record.claimToken ?? null, record.claimedAt ?? null, record.claimExpiresAt ?? null,
      record.updatedAt
    )
  }
  /** 原子租约：同一 slug 同时只有一个 runner 拿到 claim；仅 market_info=1 且到期的 pending/unavailable 可领。 */
  const claimProofForAttempt = (
    slug: string,
    claim: Readonly<{ token: string; now: string; leaseMs: number }>
  ): HotTopicProofRecord | undefined => {
    const nowMs = Date.parse(claim.now)
    if (!Number.isFinite(nowMs) || claim.token.trim() === '') return undefined
    const expiresAt = new Date(nowMs + Math.max(1, claim.leaseMs)).toISOString()
    const changed = Number(db.prepare(`
      update square_hot_topic_proof
         set claim_token = ?, claimed_at = ?, claim_expires_at = ?
       where slug = ?
         and market_info = 1
         and (state = 'pending'
              or (state = 'unavailable' and attempts < 3
                  and (next_attempt_at is null or next_attempt_at <= ?)))
         and (claim_token is null or claim_expires_at is null or claim_expires_at <= ?)
    `).run(claim.token, claim.now, expiresAt, slug, claim.now, claim.now).changes)
    return changed === 1 ? getProof(slug) : undefined
  }
  /** 仅认当前 claim token 的落库；旧 token 的迟到结果被拒，不覆盖新 claim。 */
  const saveProofIfClaimed = (record: HotTopicProofRecord, token: string): boolean => {
    if (token.trim() === '') return false
    const changed = Number(db.prepare(`
      update square_hot_topic_proof
         set topic_tag = ?, topic_url = ?, rank = ?, discussing_count = ?, first_seen_at = ?,
             market_info = ?, state = ?, attempts = ?, last_attempt_at = ?, next_attempt_at = ?,
             last_error_code = ?, source_url = ?, source_name = ?, evidence = ?, evidence_kind = ?,
             source_published_at = ?, proof_fetched_at = ?, provider_id = ?, query = ?, eligible = ?,
             backfill_run_id = ?, claim_token = null, claimed_at = null, claim_expires_at = null,
             updated_at = ?
       where slug = ? and claim_token = ?
    `).run(
      record.topicTag, record.topicUrl, record.rank, record.discussingCount ?? null, record.firstSeenAt,
      record.marketInfo === undefined ? null : record.marketInfo ? 1 : 0,
      record.state, record.attempts, record.lastAttemptAt ?? null, record.nextAttemptAt ?? null,
      record.lastErrorCode ?? null, record.sourceUrl ?? null, record.sourceName ?? null,
      record.evidence ?? null, record.evidenceKind ?? null, record.sourcePublishedAt ?? null,
      record.proofFetchedAt ?? null, record.providerId ?? null, record.query ?? null,
      record.eligible === undefined ? null : record.eligible ? 1 : 0,
      record.backfillRunId ?? null, record.updatedAt,
      record.slug, token
    ).changes)
    return changed === 1
  }
  return {
    getProof,
    saveProof,
    claimProofForAttempt,
    saveProofIfClaimed,

    /** 采集成功：对当前榜不在证明表的 slug 插 pending（不覆盖任何已有证明/终态）。 */
    seedPendingOnCapture(items: readonly Readonly<{
      slug: string; topicTag: string; topicUrl: string; rank: number
      discussingCount?: number; firstSeenAt: string; capturedAt: string
    }>[]): number {
      const insert = db.prepare(`
        insert or ignore into square_hot_topic_proof (
          slug, topic_tag, topic_url, rank, discussing_count, first_seen_at, market_info, state,
          attempts, updated_at
        ) values (?, ?, ?, ?, ?, ?, null, 'pending', 0, ?)
      `)
      let changed = 0
      db.exec('begin immediate')
      try {
        for (const item of items) {
          changed += Number(insert.run(
            item.slug, item.topicTag, item.topicUrl, item.rank, item.discussingCount ?? null,
            item.firstSeenAt, item.capturedAt
          ).changes)
        }
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
      return changed
    },

    /** 写 market-info 结论：false 把 pending/unavailable 置 filtered；true 保持/进入待证；未判跳过。 */
    applyMarketInfo(
      entries: readonly Readonly<{ slug: string; marketInfo?: boolean }>[],
      updatedAt: string = new Date().toISOString()
    ): number {
      const update = db.prepare(`
        update square_hot_topic_proof
           set market_info = ?,
               state = case when ? = 0 and state in ('pending', 'unavailable') then 'filtered' else state end,
               updated_at = ?
         where slug = ?
      `)
      let changed = 0
      db.exec('begin immediate')
      try {
        for (const entry of entries) {
          if (entry.marketInfo !== true && entry.marketInfo !== false) continue
          changed += Number(update.run(entry.marketInfo ? 1 : 0, entry.marketInfo ? 1 : 0, updatedAt, entry.slug).changes)
        }
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
      return changed
    },

    listProofs(): readonly HotTopicProofRecord[] {
      const rows = db.prepare('select * from square_hot_topic_proof order by first_seen_at asc, slug asc')
        .all() as Array<Record<string, unknown>>
      return rows.map(recordOfRow)
    },

    /** 到期可尝试：market_info=1 且 pending，或 unavailable 未满 3 次且 next_attempt_at 已到；按最早尝试/首次见排序。 */
    listProofsDue(input: Readonly<{ now: string; limit?: number }>): readonly HotTopicProofRecord[] {
      const limit = Math.max(1, Math.floor(input.limit ?? 10))
      const rows = db.prepare(`
        select * from square_hot_topic_proof
         where market_info = 1
           and (state = 'pending'
                or (state = 'unavailable' and attempts < 3
                    and (next_attempt_at is null or next_attempt_at <= ?)))
         order by coalesce(last_attempt_at, first_seen_at) asc, slug asc
         limit ?
      `).all(input.now, limit) as Array<Record<string, unknown>>
      return rows.map(recordOfRow)
    },

    /**
     * 旧账本一次性补证 seed（§5.1）：只补 market_info=1、未推（notified_at null）、24h 内、还没有证明的行；
     * 写 pending + market_info=1 + backfill_run_id，台账原行不改。
     */
    seedLegacyLedgerProofs(input: Readonly<{ now: string; runId: string }>): number {
      const nowMs = Date.parse(input.now)
      if (!Number.isFinite(nowMs)) return 0
      const cutoff = new Date(nowMs - 24 * 60 * 60 * 1_000).toISOString()
      const rows = db.prepare(`
        select l.slug, l.topic_tag, l.topic_url, l.rank, l.discussing_count, l.first_captured_at
          from square_hot_topic_new l
          left join square_hot_topic_proof p on p.slug = l.slug
         where l.market_info = 1 and l.notified_at is null and l.first_captured_at >= ?
           and p.slug is null
      `).all(cutoff) as Array<Record<string, unknown>>
      const insert = db.prepare(`
        insert or ignore into square_hot_topic_proof (
          slug, topic_tag, topic_url, rank, discussing_count, first_seen_at, market_info, state,
          attempts, backfill_run_id, updated_at
        ) values (?, ?, ?, ?, ?, ?, 1, 'pending', 0, ?, ?)
      `)
      let changed = 0
      db.exec('begin immediate')
      try {
        for (const row of rows) {
          changed += Number(insert.run(
            String(row.slug), String(row.topic_tag), String(row.topic_url), Number(row.rank),
            row.discussing_count == null ? null : Number(row.discussing_count),
            String(row.first_captured_at), input.runId, input.now
          ).changes)
        }
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
      return changed
    },

    /** 旧候选补证口：无 proof 行时按候选/旧账本信息建 pending（market_info=1），返回当前记录。 */
    ensurePendingForBackfill(input: Readonly<{
      slug: string; topicTag: string; topicUrl: string; rank: number
      discussingCount?: number; firstSeenAt: string; now: string; backfillRunId?: string
    }>): HotTopicProofRecord {
      db.prepare(`
        insert or ignore into square_hot_topic_proof (
          slug, topic_tag, topic_url, rank, discussing_count, first_seen_at, market_info, state,
          attempts, backfill_run_id, updated_at
        ) values (?, ?, ?, ?, ?, ?, 1, 'pending', 0, ?, ?)
      `).run(
        input.slug, input.topicTag, input.topicUrl, input.rank,
        input.discussingCount ?? null, input.firstSeenAt,
        input.backfillRunId ?? null, input.now
      )
      const existing = getProof(input.slug)
      if (existing === undefined) throw new Error('hot-topic-proof-insert-failed')
      return existing
    }
  }
}
