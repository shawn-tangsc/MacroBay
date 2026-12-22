import type { DatabaseSync } from 'node:sqlite'

/** 把 job_runs 上的旧产品 id 更新为新 id（由启动时产品别名注册表驱动）。 */
export function migrateJobRunProductIds(
  db: DatabaseSync,
  aliases: ReadonlyMap<string, string>
): void {
  for (const [from, to] of aliases) {
    if (from === to || from.trim() === '' || to.trim() === '') continue
    db.prepare('update job_runs set product_id = ? where product_id = ?').run(to, from)
  }
}
