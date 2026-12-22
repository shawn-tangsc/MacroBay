import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

/**
 * 「自动分析是什么时候打开的」——冷启动闸的基准（用户 2026-11-27 定）。
 *
 * 为什么需要它：不做这道闸，打开自动分析那一刻，采集窗口里积压的旧闻会被整批跑一遍。那是
 * 几十次模型调用，而且每一条在当时都已经过期——花钱买一份没人要的结论。
 *
 * 为什么**不借用推送那张 `news_push_watermark`**：推送与自动分析是两件独立决定（读者可能只开
 * 推送、不开分析）。借一个开关决定另一件事，等于把它们绑死：以后谁关掉推送，分析会静默停摆，
 * 而界面上没有任何东西说得出为什么。
 *
 * 为什么**单独一个文件**：舆情库按版本原地迁移，加一张表就要 bump；而这张表只存一行、只增不改，
 * 与舆情记录的保留期也互不相干。与推送账本同一个理由，同一种做法。
 *
 * 懒初始化：**首次扫描时写基线**，不是「装好就写」。读者今天才打开，基线是那一刻；读者从没
 * 打开过，就没有基线，一条都不跑——两种状态必须分得开。
 */
export const newsAnalysisBaselinePolicy = Object.freeze({
  fileName: 'intelligence-news-analysis-baseline.sqlite'
})

export function createNewsAnalysisBaselineStore(filePath: string) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db: DatabaseSync = openSqliteDatabase(filePath)
  db.exec(`
    create table if not exists news_analysis_watermark (
      id text primary key check (id = 'automatic'),
      enabled_at text not null
    );
  `)

  return {
    /** 基线时刻；从没初始化过就是 `undefined`（不是空串、不是 null 之外的东西）。 */
    read(): string | undefined {
      const row = db.prepare("select enabled_at from news_analysis_watermark where id = 'automatic'").get() as
        | { enabled_at?: string }
        | undefined
      return row?.enabled_at
    },

    /**
     * 首次初始化：写基线并把它读回来。已经有基线就原样返回，**不改写**——基线是「读者什么时候
     * 打开的」这一条事实，重写它会把已经判过的旧闻重新放出来。
     *
     * 必须先读到再用：`insert ... on conflict do nothing` 之后按主键读，避免两次并发扫描各自
     * 写一个不同的时刻（先到的赢，后到的读到先到的那一个）。
     */
    init(now: string): string {
      db.prepare("insert into news_analysis_watermark (id, enabled_at) values ('automatic', ?) on conflict(id) do nothing").run(now)
      const stored = this.read()
      if (stored === undefined) throw new Error('news-analysis-baseline-unavailable')
      return stored
    },

    close(): void {
      db.close()
    }
  }
}