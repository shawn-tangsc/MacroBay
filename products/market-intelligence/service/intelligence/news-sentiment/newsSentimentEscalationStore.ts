import type { DatabaseSync } from 'node:sqlite'

/**
 * 待升级表（用户 2026-12-10 拍板：正文缺失的条目**直接升级给申猴**去取正文）。
 *
 * 为什么单独一张表而不是塞进 `news_sentiment`：那张表的行要求极性与强度，而这里的行恰恰是
 * 「**没有判定**」——写不进去，硬塞一个空极性就是把「没判」写成「判了」。
 *
 * 一条新闻**只保留一行**（同 item 重复升级只加 `attempts`）。
 *
 * **清理口径**：不删行。读取方（触发侧）入队后把 `handled_at` 填上，之后的扫描不再读它——
 * 一条升级只入队一次；行本身留着作复盘记录，否则「什么时候、为什么升级过」就查不到了。
 */
export const CREATE_ESCALATION_TABLE_SQL = `
  create table if not exists news_sentiment_escalation (
    item_id text primary key,
    story_key text,
    reason text not null,
    published_at text,
    body_chars integer not null,
    body_state text not null,
    failure_code text,
    created_at text not null,
    attempts integer not null default 1,
    handled_at text
  );
  create index if not exists idx_news_sentiment_escalation_pending
    on news_sentiment_escalation(handled_at, created_at);
`

export type NewsSentimentEscalation = Readonly<{
  itemId: string
  storyKey?: string
  /**
   * 这条新闻的**发布时间**（UTC ISO，用户 2026-12-10）。
   *
   * 为什么要单独一列：升级行原本只有 `created_at`（升级那一刻），
   * 而时新窗判的是「这条新闻发布多久了」——拿升级时刻当发布时间，一周前的旧闻
   * 今天首次评分就会被当成新鲜。拿不到就写 NULL，不猜、不拿 `created_at` 顶。
   */
  publishedAt?: string
  reason: string
  bodyChars: number
  bodyState: string
  failureCode?: string
  createdAt: string
  attempts: number
}>

export function createEscalationStore(db: DatabaseSync) {
  return {
    /**
     * 写一条待升级。第一次是 `inserted`（等读取方入队）；已有行只加 `attempts`、刷新现状，
     * **不清空 `handled_at`**——否则每轮评分都会把同一条重新排一次队。
     */
    record(input: Readonly<{
      itemId: string
      storyKey?: string
      /** 发布时间；拿不到就不传（写 NULL）。 */
      publishedAt?: string
      reason: 'body-missing'
      bodyChars: number
      bodyState: string
      failureCode?: string
      now: string
    }>): 'inserted' | 'updated' {
      const existing = db
        .prepare('select attempts from news_sentiment_escalation where item_id = ?')
        .get(input.itemId) as { attempts: number } | undefined
      if (existing === undefined) {
        db.prepare(`
          insert into news_sentiment_escalation (
            item_id, story_key, reason, published_at, body_chars, body_state, failure_code, created_at, attempts, handled_at
          ) values (?, ?, ?, ?, ?, ?, ?, ?, 1, null)
        `).run(
          input.itemId,
          input.storyKey ?? null,
          input.reason,
          input.publishedAt ?? null,
          input.bodyChars,
          input.bodyState,
          input.failureCode ?? null,
          input.now
        )
        return 'inserted'
      }
      db.prepare(`
        update news_sentiment_escalation
        set attempts = attempts + 1, body_chars = ?, body_state = ?, failure_code = ?,
            story_key = coalesce(?, story_key), published_at = coalesce(?, published_at)
        where item_id = ?
      `).run(input.bodyChars, input.bodyState, input.failureCode ?? null, input.storyKey ?? null, input.publishedAt ?? null, input.itemId)
      return 'updated'
    },

    /** 读取方的口：只返回还没入队处理过的行（按升级时间先后）。 */
    listPending(limit: number): readonly NewsSentimentEscalation[] {
      const rows = db
        .prepare(`
          select * from news_sentiment_escalation
          where handled_at is null
          order by created_at asc, item_id asc
          limit ?
        `)
        .all(limit) as Record<string, unknown>[]
      return rows.map((row) => ({
        itemId: String(row.item_id),
        ...(row.story_key == null ? {} : { storyKey: String(row.story_key) }),
        // 旧行（v12）没这一列时的 NULL：读作「发布时间不知道」，不拿升级时刻充当。
        ...(row.published_at == null ? {} : { publishedAt: String(row.published_at) }),
        reason: String(row.reason),
        bodyChars: Number(row.body_chars),
        bodyState: String(row.body_state),
        ...(row.failure_code == null ? {} : { failureCode: String(row.failure_code) }),
        createdAt: String(row.created_at),
        attempts: Number(row.attempts)
      }))
    },

    /** 入队之后标记：一条升级只入队一次。 */
    markHandled(itemId: string, at: string): void {
      db.prepare('update news_sentiment_escalation set handled_at = ? where item_id = ?').run(at, itemId)
    },

    /**
     * 按条目取一行（2026-12-11）：**闸门**要判时新与冷启动，而那条链上没有判定行可读——
     * 唯一的判据输入就是这一行。已处理的条目也要能读到（闸门仍要能对一次迟到的入队给出原因码）。
     */
    get(itemId: string): NewsSentimentEscalation | undefined {
      const row = db.prepare('select * from news_sentiment_escalation where item_id = ?')
        .get(itemId) as Record<string, unknown> | undefined
      if (row === undefined) return undefined
      return {
        itemId: String(row.item_id),
        ...(row.story_key == null ? {} : { storyKey: String(row.story_key) }),
        ...(row.published_at == null ? {} : { publishedAt: String(row.published_at) }),
        reason: String(row.reason),
        bodyChars: Number(row.body_chars),
        bodyState: String(row.body_state),
        ...(row.failure_code == null ? {} : { failureCode: String(row.failure_code) }),
        createdAt: String(row.created_at),
        attempts: Number(row.attempts)
      }
    },

    /** 只读的计数口：给诊断与「表为空时不产生任何入队」这类判据用。 */
    count(): number {
      const row = db.prepare('select count(*) as count from news_sentiment_escalation').get() as { count: number }
      return Number(row.count)
    }
  }
}

export type NewsSentimentEscalationStore = ReturnType<typeof createEscalationStore>
