import type { DatabaseSync } from 'node:sqlite'

/**
 * 热点巡榜/每日综述的存储（从 `squareHotTopicsStore` 抽离，控制主 store 行数）。
 * 与同一库：`square_hot_patrol` 每轮一行、`square_hot_daily_summary` 按本地日期+时段唯一；
 * 话题上的 `post_worthy`/`post_reason`/`deep_read_at` 也在这里写。
 */
const CREATE_PATROL_SQL = `
  create table if not exists square_hot_patrol (
    at text primary key,
    change_json text not null,
    agent_called integer not null,
    interpretation_zh text,
    created_at text not null,
    post_worthy_snapshot text,
    failure_code text
  );
`

const CREATE_DAILY_SQL = `
  create table if not exists square_hot_daily_summary (
    slot_key text primary key,
    summary_zh text not null,
    created_at text not null
  );
`

/** 旧库 patrol 表可能没有这两列（表是后加的）：逐列补，只吞「列已存在」。 */
function ensurePatrolColumns(db: DatabaseSync): void {
  for (const [name, type] of [['post_worthy_snapshot', 'text'], ['failure_code', 'text']] as const) {
    try {
      db.exec(`alter table square_hot_patrol add column ${name} ${type}`)
    } catch (error) {
      if (!(error instanceof Error) || !/duplicate column|already exists/i.test(error.message)) throw error
    }
  }
}

export type SquareHotTopicPostWorthySnapshot = Readonly<{
  slug: string
  topicTag: string
  reason?: string
  importance?: number
  marketImpact?: boolean
  rising?: boolean
}>

function parsePostWorthySnapshot(value: unknown): readonly SquareHotTopicPostWorthySnapshot[] {
  if (typeof value !== 'string') return []
  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((entry) => {
      if (typeof entry !== 'object' || entry === null) return []
      const row = entry as Record<string, unknown>
      if (typeof row.slug !== 'string' || typeof row.topicTag !== 'string') return []
      return [{
        slug: row.slug,
        topicTag: row.topicTag,
        ...(typeof row.reason === 'string' ? { reason: row.reason } : {}),
        ...(typeof row.importance === 'number' ? { importance: row.importance } : {}),
        ...(typeof row.marketImpact === 'boolean' ? { marketImpact: row.marketImpact } : {}),
        ...(typeof row.rising === 'boolean' ? { rising: row.rising } : {})
      }]
    })
  } catch {
    return []
  }
}

export function createSquareHotTopicsPatrolStore(db: DatabaseSync, previousUrls: () => readonly string[]) {
  db.exec(CREATE_PATROL_SQL)
  ensurePatrolColumns(db)
  db.exec(CREATE_DAILY_SQL)

  return {
    /** 上一次抓取的话题 URL（换榜前由主 store 留存）；巡榜用它算「掉榜」。 */
    previousTopicUrls(): readonly string[] {
      return previousUrls()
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
          where slug = ? and (interpretation_zh is null or trim(interpretation_zh) = '')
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

    /** 每轮巡榜一行：时间、变化摘要、是否叫了申猴、判读正文、当时的值得发帖快照、失败码。 */
    writePatrolRound(input: {
      at: string
      change: unknown
      agentCalled: boolean
      interpretation?: string
      postWorthySnapshot?: readonly SquareHotTopicPostWorthySnapshot[]
      failureCode?: string
    }): void {
      db.prepare(`
        insert or replace into square_hot_patrol
          (at, change_json, agent_called, interpretation_zh, created_at, post_worthy_snapshot, failure_code)
        values (?, ?, ?, ?, ?, ?, ?)
      `).run(
        input.at,
        JSON.stringify(input.change),
        input.agentCalled ? 1 : 0,
        input.interpretation ?? null,
        input.at,
        input.postWorthySnapshot === undefined ? null : JSON.stringify(input.postWorthySnapshot),
        input.failureCode ?? null
      )
    },

    listPatrolRounds(limit = 20): readonly Readonly<{
      at: string
      changeJson: string
      agentCalled: boolean
      interpretation?: string
      postWorthySnapshot: readonly SquareHotTopicPostWorthySnapshot[]
      failureCode?: string
      createdAt: string
    }>[] {
      return (db.prepare(`
        select at, change_json, agent_called, interpretation_zh, created_at, post_worthy_snapshot, failure_code
        from square_hot_patrol order by at desc limit ?
      `).all(limit) as Array<Record<string, unknown>>).map((row) => ({
        at: String(row.at),
        changeJson: String(row.change_json),
        agentCalled: Number(row.agent_called) === 1,
        ...(row.interpretation_zh == null ? {} : { interpretation: String(row.interpretation_zh) }),
        postWorthySnapshot: parsePostWorthySnapshot(row.post_worthy_snapshot),
        ...(row.failure_code == null ? {} : { failureCode: String(row.failure_code) }),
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
