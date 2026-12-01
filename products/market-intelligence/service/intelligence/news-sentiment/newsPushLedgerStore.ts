import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

export const newsPushLedgerPolicy = Object.freeze({
  fileName: 'intelligence-news-push-ledger.sqlite',
  /**
   * `pending` 的时限：超过它就算「未知」，回收成可重试。
   *
   * 为什么不直接当「已推」：进程在提交中途崩了，账本里只有 `pending`——写成已推就是假话
   * （读者可能什么都没收到），写成没推又可能重复打扰。时限之内先按住，过了就当未知重试一次。
   */
  pendingTimeoutMs: 10 * 60 * 1000
})

/**
 * 一行账本的**三态**，与通道投递层同源（在途 / 受理 / 失败）：
 *
 * - `pending`：**打算推**，已经交出去了，还没有回执；
 * - `pushed`：**拿到了「通道已受理」这个回执**——只有 `sent-accepted` 才算，别的一概不算；
 * - `failed`：没推成，带原因码。细分靠 `terminal` 那一列（见下），不是靠多一个状态。
 *
 * **为什么不再有第四态**（2026-12-01 架构师契约）：平台返回 `merged` / `collapsed` 时，
 * 这一条**没有被投递**，所以它不是 `pushed`；但平台已经处理掉了，重试只会把额度耗在一个永远
 * 不会成功的提交上，所以它也不能是「放行重试」的 `failed`。两种要求同时成立，答案是
 * **状态仍是 `failed`、另加一个 `terminal` 标记**（原因码 `submit-merged-no-repush` /
 * `submit-not-delivered`）。曾经把它单列成 `handed-off`，那等于给「没到读者手里」这件事
 * 造了一个听起来像已完成的词——一个概念两个名字，下一个人就会拿它当送达证据。
 */
export type NewsPushLedgerStatus = 'pending' | 'pushed' | 'failed'

export type NewsPushLedgerEntry = {
  itemId: string
  /** 基线行没有键：它们不是哪一件事的报道，只是「开出口之前的记录」。 */
  storyKey?: string
  eventTypeId: string
  /** 「推过」的时刻；`pending` / `failed` 行里它是**最近一次尝试**的时刻。 */
  pushedAt: string
}

export type NewsPushLedgerResult = {
  status: NewsPushLedgerStatus
  /** `failed` 才有：为什么没推出去（闭集码，不含正文）。 */
  reasonCode: string | null
  /**
   * `failed` 才有意义：`true` = **终态**，不再重试（合并 / 折叠 / 让渡 / 结果未知）。
   *
   * 它和 `status` 是两个概念，缺一不可：`merged` 与「通道报错」都是 `failed`，但前者重试一万次
   * 也没有第二条，后者下一轮就该再试。把两者塞进同一个状态名，必然有一半人被误导。
   */
  terminal: boolean
  /** 最近一次尝试/推到的那一刻。 */
  at: string
}

/**
 * 推送账本：**独立文件、只增不改**。
 *
 * 为什么不放在 `news_sentiment`：账本里的「推过没有」一旦丢，就会**全部历史重推**——读者收到
 * 一整批旧闻，而下一轮用例在重建之前还是绿的。舆情库现在按版本原地迁移、打不开就拒绝打开
 * （`newsSentimentStore.ts` 的 `openNewsSentimentDatabase`），但两条线的保留期与排障互不牵连，
 * 账本仍然独立存放。
 *
 * 2026-12-01 起记三态（`pending` / `pushed` / `failed`）：以前是「记账先于投递」的一笔 `pushed`，
 * 提交静默失败时账本说推了、读者什么都没收到，重启也不补推。旧库原地加两列（`status` 默认
 * `pushed`、`reason_code` 可空），**不 drop、不重建**：老行按它们原本的意思（已推）读。
 */
export function createNewsPushLedgerStore(filePath: string) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db: DatabaseSync = openSqliteDatabase(filePath)
  db.exec(`
    create table if not exists news_push_ledger (
      item_id text primary key,
      story_key text,
      event_type_id text not null,
      pushed_at text not null
    );
    create table if not exists news_push_watermark (
      id text primary key check (id = 'outlet'),
      enabled_at text not null
    );
  `)
  migrateLedgerColumns(db)

  return {
    /**
     * 账本闸的**唯一**读法：这一条现在还能不能再发。
     *
     * - `pushed`：拿到过通道受理回执，永不再推；
     * - `failed` + `terminal`：平台已接管（合并 / 折叠 / 让渡）或结果未知，**不再推**——
     *   再推一次就是往一个永远不会成功的提交上烧额度；
     * - `failed`（非终态）：上次明确没发出去，**放行重试**；
     * - `pending`：在途，按住；超过时限当成「未知」，**放行重试**（否则一次崩溃就永久静音）。
     *
     * `now` **必传**（2026-12-01 定）：账本不给自己留第二个时钟。曾经允许不传、不传就按「在途」
     * 保守按住，那等于让同一个问题有两个判据来源——一个调用点忘了传，账本就永远不重试一条挂住的行。
     * 现在缺时钟是编译错误，不是运行期的一种默默更保守的行为。
     *
     * 时间戳读不懂时按「未知」放行——宁可多试一次，也不要把一条永远解析不出来的行当成
     * 「已经推过」而永久静音。
     */
    has(itemId: string, now: string): boolean {
      const row = db.prepare('select status, pushed_at, terminal from news_push_ledger where item_id = ? limit 1').get(itemId) as
        | { status?: string; pushed_at?: string; terminal?: number }
        | undefined
      if (row === undefined) return false
      if (row.status === 'pushed') return true
      if (row.status === 'failed') return row.terminal === 1
      // pending（以及历史行上认不出的状态）：在时限内按住，过时限当未知。
      return withinPendingWindow(row.pushed_at, now)
    },

    /** 这一条现在是什么状态（排障与用例用；读者界面不读它）。 */
    statusOf(itemId: string): NewsPushLedgerResult | undefined {
      const row = db.prepare('select status, reason_code, pushed_at, terminal from news_push_ledger where item_id = ? limit 1').get(itemId) as
        | { status?: string; reason_code?: string | null; pushed_at?: string; terminal?: number }
        | undefined
      if (row === undefined) return undefined
      return {
        status: normalizeStatus(row.status),
        reasonCode: row.reason_code ?? null,
        terminal: row.terminal === 1,
        at: String(row.pushed_at ?? '')
      }
    },

    /**
     * 打算推：**投递之前**写这一笔。
     *
     * 不覆盖 `pushed`（那一行是既成事实），但会覆盖 `failed` / 过期的 `pending`——那是同一条的重试。
     */
    markPending(entry: NewsPushLedgerEntry): void {
      db.prepare(
        `insert into news_push_ledger (item_id, story_key, event_type_id, pushed_at, status, reason_code, terminal)
         values (?, ?, ?, ?, 'pending', null, 0)
         on conflict(item_id) do update set
           story_key = excluded.story_key,
           event_type_id = excluded.event_type_id,
           pushed_at = excluded.pushed_at,
           status = 'pending',
           reason_code = null,
           terminal = 0
         where news_push_ledger.status <> 'pushed'`
      ).run(entry.itemId, entry.storyKey ?? null, entry.eventTypeId, entry.pushedAt)
    },

    /** 拿到回执之后：这一条才算推过。没有那一行的 pending 时补一行（幂等）。 */
    markDelivered(entry: NewsPushLedgerEntry): void {
      db.prepare(
        `insert into news_push_ledger (item_id, story_key, event_type_id, pushed_at, status, reason_code, terminal)
         values (?, ?, ?, ?, 'pushed', null, 0)
         on conflict(item_id) do update set
           story_key = excluded.story_key,
           event_type_id = excluded.event_type_id,
           pushed_at = excluded.pushed_at,
           status = 'pushed',
           reason_code = null,
           terminal = 0`
      ).run(entry.itemId, entry.storyKey ?? null, entry.eventTypeId, entry.pushedAt)
    },

    /**
     * 没推成：原因码留着；`terminal` 决定下一轮还试不试。
     *
     * - 非终态（通道报错、被拒、正文不齐）：下一轮评分**放行重试**；
     * - 终态（平台合并 / 折叠 / 让渡 / 结果未知）：**不再试**——平台已经把这条处理掉了，
     *   或者我们已经不知道它到没到，重试只会重复打扰或白烧额度。
     *
     * 不许覆盖 `pushed`：那一行是读者真收到过的既成事实。
     */
    markFailed(input: {
      itemId: string
      storyKey?: string
      eventTypeId: string
      at: string
      reasonCode: string
      /** 缺省 false＝可重试。默认必须偏「可重试」：静默丢掉一条推送比多发一条更难查。 */
      terminal?: boolean
    }): void {
      db.prepare(
        `insert into news_push_ledger (item_id, story_key, event_type_id, pushed_at, status, reason_code, terminal)
         values (?, ?, ?, ?, 'failed', ?, ?)
         on conflict(item_id) do update set
           story_key = excluded.story_key,
           event_type_id = excluded.event_type_id,
           pushed_at = excluded.pushed_at,
           status = 'failed',
           reason_code = excluded.reason_code,
           terminal = excluded.terminal
         where news_push_ledger.status <> 'pushed'`
      ).run(input.itemId, input.storyKey ?? null, input.eventTypeId, input.at, input.reasonCode, input.terminal === true ? 1 : 0)
    },

    /** 真推出去之后记一笔（没有经过「先 pending」的老调用方 / 基线）：重复调用不产生第二行。 */
    markPushed(entry: NewsPushLedgerEntry): void {
      insert(db, entry)
    },

    /**
     * 开出口那一刻的基线：一次事务写入，按 `item_id` 幂等。
     *
     * 不许「每次评分顺带补」——中途再清库一次就会缺一段，而缺的那段事后看不出来（账本里没有
     * 行就是没有行，和「从没推过」长得一样）。
     */
    markBaseline(itemIds: readonly string[], at: string): number {
      let written = 0
      db.exec('begin')
      try {
        for (const itemId of itemIds) {
          written += insert(db, { itemId, eventTypeId: 'baseline', pushedAt: at })
        }
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
      return written
    },

    /** 水位：读者按下开关那一刻。没有行 = 从未开启过，一条都不推。 */
    readWatermark(): string | undefined {
      const row = db.prepare("select enabled_at from news_push_watermark where id = 'outlet'").get() as
        | { enabled_at?: string }
        | undefined
      return row?.enabled_at ? String(row.enabled_at) : undefined
    },

    /**
     * 读者按下开关的那一下：**水位与基线在同一个事务里写完**，成功返回之后才允许任何一条发出去。
     *
     * 中间不许有「基线写了一半、推送已经开始」的窗口——那等于把历史当成新闻推一批。
     * 重新启用就把水位改成这一刻（关掉说明这段他不要了），**账本不重置**（推过的不再推）。
     */
    enableOutlet(input: { at: string; baselineItemIds: readonly string[] }): { baselineWritten: number } {
      let baselineWritten = 0
      db.exec('begin')
      try {
        for (const itemId of input.baselineItemIds) {
          baselineWritten += insert(db, { itemId, eventTypeId: 'baseline', pushedAt: input.at })
        }
        db.prepare(
          "insert into news_push_watermark (id, enabled_at) values ('outlet', ?) on conflict(id) do update set enabled_at = excluded.enabled_at"
        ).run(input.at)
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
      return { baselineWritten }
    },

    /** 关掉开关：只删水位这一行，账本一行不动（推过的不再推）。 */
    disableOutlet(): void {
      db.prepare("delete from news_push_watermark where id = 'outlet'").run()
    },

    count(): number {
      const row = db.prepare('select count(*) as n from news_push_ledger').get() as { n?: number } | undefined
      return Number(row?.n ?? 0)
    },

    close(): void {
      db.close()
    }
  }
}

export type NewsPushLedgerStore = ReturnType<typeof createNewsPushLedgerStore>

function insert(db: DatabaseSync, entry: NewsPushLedgerEntry): number {
  const result = db
    .prepare(
      `insert into news_push_ledger (item_id, story_key, event_type_id, pushed_at, status, reason_code, terminal)
       values (?, ?, ?, ?, 'pushed', null, 0)
       on conflict(item_id) do nothing`
    )
    .run(entry.itemId, entry.storyKey ?? null, entry.eventTypeId, entry.pushedAt)
  return Number(result.changes)
}

/**
 * 旧库原地加两列（只加不改类型、不 drop）：
 * `status` 默认 `pushed`——老行就是当年那笔「已推」，按它原本的意思读，不回头重推历史；
 * `reason_code` 可空。
 */
function migrateLedgerColumns(db: DatabaseSync): void {
  const columns = new Set(
    (db.prepare('pragma table_info(news_push_ledger)').all() as { name?: string }[]).map((row) => String(row.name ?? ''))
  )
  // 默认 `pushed` 这一步只对老行生效：新写入一定显式给三态之一。
  if (!columns.has('status')) {
    db.exec("alter table news_push_ledger add column status text not null default 'pushed'")
  }
  if (!columns.has('reason_code')) {
    db.exec('alter table news_push_ledger add column reason_code text')
  }
  // `terminal` 是「failed 但不再重试」的那一半：合并 / 折叠 / 让渡 / 结果未知。
  // 默认 0（可重试）——静默丢掉一条推送比多发一条更难查，默认值必须偏「会再试」。
  if (!columns.has('terminal')) {
    db.exec('alter table news_push_ledger add column terminal integer not null default 0')
  }
  // 曾经短暂存在过第四态 `handed-off`（未发布）。哪个库里有，就折进 `failed` + 终态，原因码留着；
  // 一条都不许丢，也不许当成 `pushed` 去挡掉重试。
  db.exec("update news_push_ledger set status = 'failed', terminal = 1 where status = 'handed-off'")
}

function normalizeStatus(value: unknown): NewsPushLedgerStatus {
  // 历史值 `handed-off` 按它的实际含义读：没到读者手里、但平台已处理 → `failed`（终态由 terminal 说）。
  if (value === 'handed-off') return 'failed'
  return value === 'pending' || value === 'failed' || value === 'pushed' ? value : 'pushed'
}

/** pending 还在不在时限内；时间戳读不懂时按「已超时」处理（放行重试，宁可多试一次）。 */
function withinPendingWindow(pushedAt: string | undefined, now: string): boolean {
  const at = Date.parse(String(pushedAt ?? ''))
  const current = Date.parse(now)
  if (!Number.isFinite(at) || !Number.isFinite(current)) return false
  return current - at < newsPushLedgerPolicy.pendingTimeoutMs
}