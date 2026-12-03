import type { AgentPlatformMigration } from '../createAgentPlatformDatabase'

/**
 * 删掉 `agent_sessions.runtime_id` / `runtime_version` 两列（0054 加的）。
 *
 * **为什么删**：这两列是假列——`replaceAllState` 每次全量保存都是「删光会话再按固定列重插」，
 * 重插列表里没有它们，所以今天没人写、将来谁写都会被下一次保存抹掉。
 * 「这条会话用哪套运行时」已经由账本的 `runtime_epoch` 承载，信息没有丢，留着只会让人以为能用。
 *
 * **为什么不重建表**：删列走 `alter table ... drop column`（SQLite 3.35+；本仓 node:sqlite 是 3.50）。
 * 重建表那套要 `pragma foreign_keys = off`，而它在事务里是 no-op，迁移运行器又把每条迁移包在事务里——
 * 硬重建会在 `drop table agent_sessions` 那一刻撞上子表（`agent_session_messages`、`agent_session_pins`）
 * 的外键，等于为了删两列去动一张被引用的父表。`drop column` 保留表本身，外键与索引都不用重建。
 * 同类先例：`createAgentPlatformDatabase.test.ts` 的 0047 用例就是在有子表引用的 `agent_sessions` 上删列。
 *
 * 幂等：列已不存在就什么都不做（重复跑或从旧库升级都不会报错）。
 */
export const AGENT_SESSION_RUNTIME_IDENTITY_REMOVAL_MIGRATION_ID = '0055_drop_agent_session_runtime_identity'

export const agentSessionRuntimeIdentityRemovalMigrations: AgentPlatformMigration[] = [
  {
    id: AGENT_SESSION_RUNTIME_IDENTITY_REMOVAL_MIGRATION_ID,
    up: (connection) => {
      const columns = new Set(
        (connection.prepare('pragma table_info(agent_sessions)').all() as Array<{ name: string }>).map(
          (column) => column.name
        )
      )
      // 先删版本、再删 id：两列互不依赖，顺序只为让失败时留下的半成品更容易看出来。
      for (const column of ['runtime_version', 'runtime_id']) {
        if (columns.has(column)) connection.exec(`alter table agent_sessions drop column ${column};`)
      }
    }
  }
]
