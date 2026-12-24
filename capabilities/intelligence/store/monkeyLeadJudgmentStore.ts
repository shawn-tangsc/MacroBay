/**
 * lead 判定的「判过即留痕」记录库（2026-12-24）。
 *
 * 为什么独立一张库：`monkey_handoff` 里的 lead 记录只在「可能影响价格交易」时才有；
 * 判成「不影响」的帖子/话题如果无处可记，每 30 分钟就会重复问一次模型（同一帖子/话题重复花钱）。
 * 这里记每一次判定的结果（含否），调用方用它跳过已判过的同一内容。
 *
 * 文件：`intelligence-monkey-lead-judgments.sqlite`（与交接库分开；交接库仍只放交出去的记录）。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

export const monkeyLeadJudgmentStorePolicy = Object.freeze({
  fileName: 'intelligence-monkey-lead-judgments.sqlite',
  schemaVersion: 1
})

export type MonkeyLeadJudgment = Readonly<{
  /** `hot:<topicSlug>` 或 `x-post:<statusId>`。 */
  key: string
  /** 内容签名：热点=最近一次判定时的讨论数；博主帖=status id（每帖判一次）。 */
  contentSig: string
  affects: boolean
  reason?: string
  affectedSymbols: readonly string[]
  gaps: readonly string[]
  judgedAt: string
}>

export type MonkeyLeadJudgmentStore = ReturnType<typeof createMonkeyLeadJudgmentStore>

export function createMonkeyLeadJudgmentStore(filePath: string) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db = openSqliteDatabase(filePath)
  db.exec('pragma synchronous = full;')
  const versionRow = db.prepare('pragma user_version').get() as { user_version?: number } | undefined
  const currentVersion = typeof versionRow?.user_version === 'number' ? versionRow.user_version : 0
  if (currentVersion > monkeyLeadJudgmentStorePolicy.schemaVersion) {
    db.close()
    throw new Error('monkey-lead-judgment-store-schema-newer-than-supported')
  }
  db.exec(`
    create table if not exists monkey_lead_judgment (
      key text primary key,
      content_sig text not null,
      affects integer not null check (affects in (0, 1)),
      reason text,
      affected_symbols_json text not null,
      gaps_json text not null,
      judged_at text not null
    )
  `)
  if (currentVersion < monkeyLeadJudgmentStorePolicy.schemaVersion) {
    db.exec(`pragma user_version = ${monkeyLeadJudgmentStorePolicy.schemaVersion}`)
  }

  const stringsOf = (value: unknown): readonly string[] => {
    if (typeof value !== 'string' || value.length === 0) return []
    try {
      const parsed = JSON.parse(value) as unknown
      return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []
    } catch {
      return []
    }
  }

  const get = (key: string): MonkeyLeadJudgment | undefined => {
    const row = db.prepare('select * from monkey_lead_judgment where key = ?').get(key) as Record<string, unknown> | undefined
    if (row === undefined || typeof row.key !== 'string' || typeof row.content_sig !== 'string' || typeof row.judged_at !== 'string') return undefined
    return {
      key: row.key,
      contentSig: row.content_sig,
      affects: row.affects === 1,
      ...(typeof row.reason === 'string' && row.reason.length > 0 ? { reason: row.reason } : {}),
      affectedSymbols: stringsOf(row.affected_symbols_json),
      gaps: stringsOf(row.gaps_json),
      judgedAt: row.judged_at
    }
  }

  const record = (input: MonkeyLeadJudgment): void => {
    db.prepare(`
      insert into monkey_lead_judgment (key, content_sig, affects, reason, affected_symbols_json, gaps_json, judged_at)
      values (?, ?, ?, ?, ?, ?, ?)
      on conflict(key) do update set
        content_sig=excluded.content_sig,
        affects=excluded.affects,
        reason=excluded.reason,
        affected_symbols_json=excluded.affected_symbols_json,
        gaps_json=excluded.gaps_json,
        judged_at=excluded.judged_at
    `).run(
      input.key,
      input.contentSig,
      input.affects ? 1 : 0,
      input.reason ?? null,
      JSON.stringify(input.affectedSymbols),
      JSON.stringify(input.gaps),
      input.judgedAt
    )
  }

  /**
   * 按判定时刻读记录（含否），`from`/`to` 为闭区间（ISO）。给每日摘要取「窗口内判为 lead 的博主帖」用；
   * 只读，不写库。结果按 `judgedAt desc, key asc` 排，调用方自己按业务时间再排。
   */
  const list = (input: Readonly<{ from?: string; to?: string }> = {}): readonly MonkeyLeadJudgment[] => {
    const clauses: string[] = []
    const params: string[] = []
    if (input.from !== undefined) { clauses.push('judged_at >= ?'); params.push(input.from) }
    if (input.to !== undefined) { clauses.push('judged_at <= ?'); params.push(input.to) }
    const where = clauses.length === 0 ? '' : `where ${clauses.join(' and ')}`
    const rows = db.prepare(`select * from monkey_lead_judgment ${where} order by judged_at desc, key asc`)
      .all(...params) as Record<string, unknown>[]
    return rows.flatMap((row) => {
      if (typeof row.key !== 'string' || typeof row.content_sig !== 'string' || typeof row.judged_at !== 'string') return []
      return [{
        key: row.key,
        contentSig: row.content_sig,
        affects: row.affects === 1,
        ...(typeof row.reason === 'string' && row.reason.length > 0 ? { reason: row.reason } : {}),
        affectedSymbols: stringsOf(row.affected_symbols_json),
        gaps: stringsOf(row.gaps_json),
        judgedAt: row.judged_at
      }]
    })
  }

  /** 按 key 删除一条判定（r55 价值 drop 清理用）；返回被删的行（备份/审计用），不存在返回 undefined。 */
  const deleteByKey = (key: string): MonkeyLeadJudgment | undefined => {
    const existing = get(key)
    if (existing === undefined) return undefined
    db.prepare('delete from monkey_lead_judgment where key = ?').run(key)
    return existing
  }

  return { get, record, list, deleteByKey }
}
