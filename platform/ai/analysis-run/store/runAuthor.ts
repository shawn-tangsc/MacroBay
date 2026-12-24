import type { DatabaseSync } from 'node:sqlite'

/**
 * 记下这一次分析**是谁写的**（用户 2026-12-06：失败明细要能说出「谁写的」）。
 *
 * 只填空缺、不覆盖：一次运行只有一个作者，重放不该改署名。
 * 产品侧作者不调用这一条——那一列留空，读者看到「这次没记录是谁写的」。
 *
 * 单独成文件只是体积原因（仓储文件已到 500 行硬线），行为与仓储里其他写入器一致。
 */
export function recordRunAuthor(database: DatabaseSync, runId: string, botId: string, sessionId?: string): boolean {
  return Number(database.prepare(
    'update mi_analysis_runs set author_bot_id=coalesce(author_bot_id,?), author_session_id=coalesce(author_session_id,?) where id=?'
  ).run(botId, sessionId ?? null, runId).changes) === 1
}
