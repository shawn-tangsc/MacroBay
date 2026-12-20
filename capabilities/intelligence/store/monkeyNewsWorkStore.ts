import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

/**
 * 申猴（重点舆情）的工作记录库——**一行 = 一次工作**（2026-12-09 设计，用户要十二生肖殿改成薄索引）。
 *
 * 为什么独立库文件：这是申猴自己的记录形状（事实段、引句核验、读数编号、五段成品），
 * 与市场线的通用运行表差别大；塞进 `mi_analysis_*` 会让每个生肖在同一张表里加一串只有自己用的
 * 可空列。运行本身仍复用 `mi_analysis_runs`（时间轴继续读它），本表只做细节库、`run_id` 一对一。
 *
 * **三态分开，绝不用空数组兼表**（用户 2026-11-01 定）：
 * - `reads_state`：`available` / `unavailable:<码>`（读数读不到）/ `absent`（这次确实没有可引用的读数）
 * - `fact_state`：`done` / `failed:<码>` / `absent`
 * - `paragraphs_state`：`published` / `no-output`（唯一能代表「没出稿」的一种）
 */
export const monkeyNewsWorkPolicy = Object.freeze({
  fileName: 'monkey-news-work.sqlite',
  schemaVersion: 1
})

export type MonkeyWorkStatus = 'running' | 'published' | 'failed'

export type MonkeyNewsWorkRow = Readonly<{
  workId: string
  runId: string
  trigger: 'auto' | 'manual'
  itemId: string
  storyKey?: string
  asOf?: string
  queuedAt?: string
  startedAt?: string
  finishedAt?: string
  factText?: string
  factQuotesJson?: string
  factState: string
  factsVerifiedJson?: string
  readsJson?: string
  readsState: string
  conclusion?: string
  invalidates?: string
  paragraphsJson?: string
  paragraphsState: string
  audienceTag?: string
  status: MonkeyWorkStatus
  failureCode?: string
  modelCalls?: number
  promptTokensJson?: string
}>

export function createMonkeyNewsWorkStore(filePath: string) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db: DatabaseSync = openSqliteDatabase(filePath)
  db.exec('pragma journal_mode = wal;')
  // 幂等建表：重复启动不重建、不加列。
  db.exec(`
    create table if not exists monkey_news_work (
      work_id text primary key,
      run_id text not null unique,
      kind text not null check (kind = 'news'),
      trigger text not null check (trigger in ('auto','manual')),
      item_id text not null,
      story_key text,
      as_of text,
      queued_at text,
      started_at text,
      finished_at text,
      fact_text text,
      fact_quotes_json text,
      fact_state text not null,
      facts_verified_json text,
      reads_json text,
      reads_state text not null,
      conclusion text,
      invalidates text,
      paragraphs_json text,
      paragraphs_state text not null check (paragraphs_state in ('published','no-output')),
      audience_tag text,
      status text not null check (status in ('running','published','failed')),
      failure_code text,
      model_calls integer,
      prompt_tokens_json text
    );
    create index if not exists idx_monkey_work_story on monkey_news_work(story_key, finished_at);
    create index if not exists idx_monkey_work_status on monkey_news_work(status, queued_at);
  `)
  const stored = Number((db.prepare('pragma user_version').get() as { user_version?: number }).user_version ?? 0)
  if (stored > monkeyNewsWorkPolicy.schemaVersion) throw new Error(`monkey-news-work-version-newer:${stored}`)
  if (stored < monkeyNewsWorkPolicy.schemaVersion) db.exec(`pragma user_version = ${monkeyNewsWorkPolicy.schemaVersion}`)

  const toRow = (row: Record<string, unknown>): MonkeyNewsWorkRow => ({
    workId: String(row.work_id),
    runId: String(row.run_id),
    trigger: row.trigger === 'manual' ? 'manual' : 'auto',
    itemId: String(row.item_id),
    ...(row.story_key == null ? {} : { storyKey: String(row.story_key) }),
    ...(row.as_of == null ? {} : { asOf: String(row.as_of) }),
    ...(row.queued_at == null ? {} : { queuedAt: String(row.queued_at) }),
    ...(row.started_at == null ? {} : { startedAt: String(row.started_at) }),
    ...(row.finished_at == null ? {} : { finishedAt: String(row.finished_at) }),
    ...(row.fact_text == null ? {} : { factText: String(row.fact_text) }),
    ...(row.fact_quotes_json == null ? {} : { factQuotesJson: String(row.fact_quotes_json) }),
    factState: String(row.fact_state),
    ...(row.facts_verified_json == null ? {} : { factsVerifiedJson: String(row.facts_verified_json) }),
    ...(row.reads_json == null ? {} : { readsJson: String(row.reads_json) }),
    readsState: String(row.reads_state),
    ...(row.conclusion == null ? {} : { conclusion: String(row.conclusion) }),
    ...(row.invalidates == null ? {} : { invalidates: String(row.invalidates) }),
    ...(row.paragraphs_json == null ? {} : { paragraphsJson: String(row.paragraphs_json) }),
    paragraphsState: String(row.paragraphs_state),
    ...(row.audience_tag == null ? {} : { audienceTag: String(row.audience_tag) }),
    status: row.status as MonkeyWorkStatus,
    ...(row.failure_code == null ? {} : { failureCode: String(row.failure_code) }),
    ...(row.model_calls == null ? {} : { modelCalls: Number(row.model_calls) }),
    ...(row.prompt_tokens_json == null ? {} : { promptTokensJson: String(row.prompt_tokens_json) })
  })

  return {
    /** 开跑时写一行 `running`；同一 run 重复写是幂等的（不改 run 的业务事实，只刷新状态与时刻）。 */
    begin(work: MonkeyNewsWorkRow): void {
      db.prepare(`
        insert into monkey_news_work (
          work_id, run_id, kind, trigger, item_id, story_key, as_of, queued_at, started_at, finished_at,
          fact_text, fact_quotes_json, fact_state, facts_verified_json, reads_json, reads_state,
          conclusion, invalidates, paragraphs_json, paragraphs_state, audience_tag, status, failure_code,
          model_calls, prompt_tokens_json
        ) values (?, ?, 'news', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        on conflict(run_id) do update set status = excluded.status, started_at = coalesce(excluded.started_at, started_at)
      `).run(
        work.workId, work.runId, work.trigger, work.itemId, work.storyKey ?? null, work.asOf ?? null,
        work.queuedAt ?? null, work.startedAt ?? null, work.finishedAt ?? null,
        work.factText ?? null, work.factQuotesJson ?? null, work.factState, work.factsVerifiedJson ?? null,
        work.readsJson ?? null, work.readsState, work.conclusion ?? null, work.invalidates ?? null,
        work.paragraphsJson ?? null, work.paragraphsState, work.audienceTag ?? null, work.status,
        work.failureCode ?? null, work.modelCalls ?? null, work.promptTokensJson ?? null
      )
    },

    /** 发布成功：整行落成 `published`（成品五段一起写），失败不写半份正文。 */
    publish(work: MonkeyNewsWorkRow): void {
      this.begin({ ...work, status: 'published' })
    },

    /** 失败：只落 `failed + failure_code`，`paragraphs_state` 记 `no-output`，正文列保持空。 */
    fail(input: Readonly<{ workId: string; runId: string; trigger: 'auto' | 'manual'; itemId: string; storyKey?: string; failureCode: string; finishedAt: string; readsState?: string; factState?: string }>): void {
      this.begin({
        workId: input.workId, runId: input.runId, trigger: input.trigger, itemId: input.itemId,
        ...(input.storyKey === undefined ? {} : { storyKey: input.storyKey }),
        finishedAt: input.finishedAt,
        factState: input.factState ?? 'absent',
        readsState: input.readsState ?? 'absent',
        paragraphsState: 'no-output',
        status: 'failed',
        failureCode: input.failureCode
      })
    },

    getByRun(runId: string): MonkeyNewsWorkRow | undefined {
      const row = db.prepare('select * from monkey_news_work where run_id = ?').get(runId) as Record<string, unknown> | undefined
      return row ? toRow(row) : undefined
    },

    /**
     * 殿的薄索引：**每条故事只取最近一次**（用户 2026-12-09：殿是薄索引，细节点开再取）。
     * 没有 story_key 的按 item 各自一行；只回公共字段。
     */
    listLatestPerStory(limit = 50): readonly MonkeyNewsWorkRow[] {
      const rows = db.prepare(`
        select * from (
          select *, row_number() over (
            partition by coalesce(story_key, item_id) order by coalesce(finished_at, queued_at) desc, work_id desc
          ) as rn
          from monkey_news_work
          where status in ('published','failed')
        ) where rn = 1
        order by coalesce(finished_at, queued_at) desc, work_id desc limit ?
      `).all(Math.max(1, Math.min(limit, 200))) as Record<string, unknown>[]
      return rows.map(toRow)
    },

    /** 同一故事的全部工作（复盘用，一次触发一行）。 */
    listByStory(storyKey: string): readonly MonkeyNewsWorkRow[] {
      const rows = db.prepare('select * from monkey_news_work where story_key = ? order by coalesce(finished_at, queued_at) desc').all(storyKey) as Record<string, unknown>[]
      return rows.map(toRow)
    }
  }
}
