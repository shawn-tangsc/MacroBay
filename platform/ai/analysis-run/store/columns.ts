import type { DatabaseSync } from 'node:sqlite'

/**
 * Columns added to `mi_analysis_runs` after the first release.
 *
 * Append-only and nullable, never backfilled: a run written before a column existed genuinely does
 * not know its value, and inventing one would put it in a denominator it never joined — or, for the
 * episode id, make a recovery notice quote the wrong starting point.
 */
export function ensureRunColumns(database: DatabaseSync): void {
  const columns = (database.prepare('pragma table_info(mi_analysis_runs)').all() as Record<string, unknown>[]).map(row => String(row.name))
  // The criterion a run was judged by.
  if (!columns.includes('validation_mode')) database.exec('alter table mi_analysis_runs add column validation_mode text')
  // 这一次是谁写的：DSH 生肖 bot 的**真实 bot id**（`session-…`），产品侧作者留空。
  // 可空、不回填：旧行确实不知道是谁写的，回填一个默认 bot 就是把「不知道」写成「确认是它」。
  if (!columns.includes('author_bot_id')) database.exec('alter table mi_analysis_runs add column author_bot_id text')
  // 换段后的新 part sessionId（用户 2026-12-25：按 run 能查到实际写的那一段）。
  // 可空、不回填：旧行确实不知道；null＝新行没有换段/换段失败。
  if (!columns.includes('author_session_id')) database.exec('alter table mi_analysis_runs add column author_session_id text')
  // 派工绑定：run 在入队临界区一次选定作者（`agentId`），整条链/重试固定。
  // 升级兼容（Chief 2026-12-25）：加列这一刻把**迁移前已存在的新闻 run** 回填为旧作者
  // `zodiac-monkey`，让升级时正在排队/运行的新闻由申猴跑完，而不是把新列读成 null 按
  // fail-closed 全报 `analysis-author-not-registered`。判据就是「列是不是这次新加的」——
  // 加列之后写下的新行不受影响（无绑定仍是 null → fail-closed）；列已存在时重复迁移直接
  // 跳过、一行不改；只碰 `analysis_kind='news'` 且值为 null 的行（不覆盖非空、不碰非新闻）。
  if (!columns.includes('assigned_author_agent_id')) {
    database.exec('alter table mi_analysis_runs add column assigned_author_agent_id text')
    if (columns.includes('analysis_kind')) {
      database.exec("update mi_analysis_runs set assigned_author_agent_id='zodiac-monkey' where analysis_kind='news' and assigned_author_agent_id is null")
    }
  }
  // The run that opened the current failure episode, so a restart can still name it.
  if (!columns.includes('notification_episode_run_id')) database.exec('alter table mi_analysis_runs add column notification_episode_run_id text')
  // The one transport retry a run may take: when it was claimed, and how it ended. Two columns rather
  // than a counter, because "the day's one chance" is counted from the rows themselves — a crash
  // between claim and call must still spend it (fail-closed), and a week's success rate is read from
  // the same pair without a second tally.
  if (!columns.includes('retry_used_at')) database.exec('alter table mi_analysis_runs add column retry_used_at text')
  if (!columns.includes('retry_result')) database.exec('alter table mi_analysis_runs add column retry_result text')
  // Counted per trigger point per UTC day; unindexed, every failure would scan the whole run table.
  database.exec('create index if not exists idx_mi_analysis_run_retry on mi_analysis_runs(trigger_key, retry_used_at)')
}
