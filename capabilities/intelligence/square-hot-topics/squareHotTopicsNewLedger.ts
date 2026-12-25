import type { DatabaseSync } from 'node:sqlite'

import type {
  SquareHotTopicsNewTopic,
  SquareHotTopicsNewTopicLedgerRow
} from '../contracts/hotTopicsNewArrivalSentences'
import { isValidHotTopicProof, type HotTopicProof } from '../contracts/hotTopicProof'

/**
 * 新话题账本 `square_hot_topic_new`（§13/§十九，2026-12-24）。
 *
 * - slug 主键、终身一次；采集成功时对当前榜不在账本的 slug `INSERT OR IGNORE`，记首次排名/浏览数/URL/抓取时刻；
 * - `market_info`：青尾 market-info 判出后写（只在 null 时写），true=有市场信息，false=已过滤（不占已推）；
 * - `push_attempted_at`：一次推送尝试后写（失败/rejected 不再重推）；`notified_at`/`notification_record_id` 只在平台接受后写。
 * 账本永久保留，不设清理；给巳蛇的读口只返回 marketInfo===true 且不看 notified_at。
 */
export const CREATE_NEW_LEDGER_TABLE_SQL = `
  create table if not exists square_hot_topic_new (
    slug text primary key,
    topic_tag text not null,
    topic_url text not null,
    rank integer not null,
    discussing_count integer,
    market_info integer,
    first_captured_at text not null,
    push_attempted_at text,
    notified_at text,
    notification_record_id text
  );
`

export function applyNewTopicMarketInfoToLedger(db: DatabaseSync, slug: string, marketInfo: boolean): number {
  return Number(db.prepare(`update square_hot_topic_new set market_info = ? where slug = ? and market_info is null`)
    .run(marketInfo ? 1 : 0, slug).changes)
}

export function createSquareHotTopicsNewLedger(db: DatabaseSync) {
  return {
    /**
     * 采集成功、新榜落库后：把当前榜里不在账本的 slug 插入账本（INSERT OR IGNORE），
     * 返回**本次新插入**的行（供手机推送/巳蛇读口/诊断使用）；账本永久保留。
     */
    insertNewTopics(input: { capturedAt: string; items: readonly SquareHotTopicsNewTopic[] }): readonly SquareHotTopicsNewTopicLedgerRow[] {
      const existing = new Set(
        (db.prepare('select slug from square_hot_topic_new').all() as Array<Record<string, unknown>>)
          .map((row) => String(row.slug))
      )
      const insert = db.prepare(`
        insert or ignore into square_hot_topic_new
          (slug, topic_tag, topic_url, rank, discussing_count, first_captured_at, market_info)
        values (?, ?, ?, ?, ?, ?, ?)
      `)
      const inserted: SquareHotTopicsNewTopicLedgerRow[] = []
      db.exec('begin immediate')
      try {
        for (const item of input.items) {
          if (existing.has(item.slug)) continue
          const result = insert.run(
            item.slug,
            item.topicTag,
            item.topicUrl,
            item.rank,
            item.discussingCount ?? null,
            input.capturedAt,
            item.marketInfo === true ? 1 : item.marketInfo === false ? 0 : null
          )
          if (Number(result.changes) === 0) continue
          existing.add(item.slug)
          inserted.push({
            slug: item.slug,
            topicTag: item.topicTag,
            topicUrl: item.topicUrl,
            rank: item.rank,
            ...(item.discussingCount === undefined ? {} : { discussingCount: item.discussingCount }),
            firstCapturedAt: input.capturedAt
          })
        }
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
      return inserted.sort((left, right) => left.rank - right.rank || left.slug.localeCompare(right.slug))
    },

    /** 补写已落库话题的 market-info 结论（只在账本尚无结论时写）；返回更新条数。 */
    applyNewTopicsMarketInfo(entries: readonly Readonly<{ slug: string; marketInfo?: boolean }>[]): number {
      const update = db.prepare(`update square_hot_topic_new set market_info = ? where slug = ? and market_info is null`)
      let updated = 0
      db.exec('begin immediate')
      try {
        for (const entry of entries) {
          if (entry.marketInfo !== true && entry.marketInfo !== false) continue
          updated += Number(update.run(entry.marketInfo ? 1 : 0, entry.slug).changes)
        }
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
      return updated
    },

    /** 记一次推送尝试（同 slug 只记第一次）；失败/rejected 不再重推，返回更新条数。 */
    markNewTopicsPushAttempted(input: { slugs: readonly string[]; attemptedAt: string }): number {
      const update = db.prepare(`update square_hot_topic_new set push_attempted_at = ? where slug = ? and push_attempted_at is null`)
      let updated = 0
      db.exec('begin immediate')
      try {
        for (const slug of input.slugs) {
          updated += Number(update.run(input.attemptedAt, slug).changes)
        }
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
      return updated
    },

    /** 通知提交被平台接受后只补 notified_at/notification_record_id（不重复推、不改首次读数）；返回更新条数。 */
    markNewTopicsNotified(input: {
      slugs: readonly string[]
      notifiedAt: string
      notificationRecordId?: string
    }): number {
      const update = db.prepare(`
        update square_hot_topic_new
        set notified_at = ?, notification_record_id = ?
        where slug = ? and notified_at is null
      `)
      let updated = 0
      db.exec('begin immediate')
      try {
        for (const slug of input.slugs) {
          const result = update.run(input.notifiedAt, input.notificationRecordId ?? null, slug)
          updated += Number(result.changes)
        }
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
      return updated
    },

    /** 新话题账本全量（首次见到的读数与时刻），按首次抓取新→旧；给巳蛇读口/候选同步复用。 */
    listNewTopics(): readonly SquareHotTopicsNewTopicLedgerRow[] {
      const rows = db.prepare(`
        select l.slug, l.topic_tag, l.topic_url, l.rank, l.discussing_count, l.market_info,
               l.first_captured_at, l.push_attempted_at, l.notified_at, l.notification_record_id,
               p.source_name as proof_source_name, p.source_url as proof_source_url,
               p.evidence as proof_evidence, p.evidence_kind as proof_evidence_kind,
               p.proof_fetched_at as proof_fetched_at, p.source_published_at as proof_source_published_at
          from square_hot_topic_new l
          left join square_hot_topic_proof p
            on p.slug = l.slug and p.state = 'proven' and p.eligible = 1
         order by l.first_captured_at desc, l.rank asc, l.slug asc
      `).all() as Array<Record<string, unknown>>
      return rows.map((row) => {
        const proof = proofOfJoinedRow(row)
        return {
          slug: String(row.slug),
          topicTag: String(row.topic_tag),
          topicUrl: String(row.topic_url),
          rank: Number(row.rank),
          ...(row.discussing_count == null ? {} : { discussingCount: Number(row.discussing_count) }),
          ...(row.market_info == null ? {} : { marketInfo: Number(row.market_info) === 1 }),
          firstCapturedAt: String(row.first_captured_at),
          ...(row.push_attempted_at == null ? {} : { pushAttemptedAt: String(row.push_attempted_at) }),
          ...(row.notified_at == null ? {} : { notifiedAt: String(row.notified_at) }),
          ...(row.notification_record_id == null ? {} : { notificationRecordId: String(row.notification_record_id) }),
          ...(proof === undefined ? {} : { proof })
        }
      })
    }
  }
}

function proofOfJoinedRow(row: Record<string, unknown>): HotTopicProof | undefined {
  const sourceName = row.proof_source_name
  const sourceUrl = row.proof_source_url
  const evidence = row.proof_evidence
  const evidenceKind = row.proof_evidence_kind
  const fetchedAt = row.proof_fetched_at
  if (typeof sourceName !== 'string' || typeof sourceUrl !== 'string' || typeof evidence !== 'string'
    || (evidenceKind !== 'fetched-article' && evidenceKind !== 'search-snippet')
    || typeof fetchedAt !== 'string') return undefined
  const proof = {
    sourceName, sourceUrl, evidence, evidenceKind, fetchedAt,
    ...(typeof row.proof_source_published_at === 'string' ? { publishedAt: row.proof_source_published_at } : {})
  }
  return isValidHotTopicProof(proof) ? Object.freeze(proof) : undefined
}
