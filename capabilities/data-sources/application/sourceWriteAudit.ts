/**
 * data-sources 写工具审计端口的本地构造：只依赖统一端口里的 `dataDir`，
 * 不再要求产品装配注入 `openChangeLog` 回调。
 *
 * 文件与表名沿用迁移前的产品库（`agent-change-log.sqlite` / `intelligence_agent_change_log`），
 * 审计历史不断档；变更日志本体与存储策略归平台 `@platform/ai/product-tools/agentChangeLog`。
 */
import { join } from 'node:path'

import { createAgentChangeLog, type AgentChangeLog } from '@platform/ai/product-tools/agentChangeLog'
import type { WriteAuditDeps } from '@platform/ai/product-tools/writeAudit'

export const DATA_SOURCES_CHANGE_LOG_FILE_NAME = 'agent-change-log.sqlite'
export const DATA_SOURCES_CHANGE_LOG_TABLE_NAME = 'intelligence_agent_change_log'

/** 懒打开：一次 configure 建一个 `WriteAuditDeps`，首次真正写审计时才打开数据库。 */
export function createDataSourcesWriteAudit(dataDir: string): WriteAuditDeps {
  let opened: AgentChangeLog | undefined
  return {
    openChangeLog: () => {
      opened ??= createAgentChangeLog(
        join(dataDir, DATA_SOURCES_CHANGE_LOG_FILE_NAME),
        { tableName: DATA_SOURCES_CHANGE_LOG_TABLE_NAME }
      )
      return opened
    }
  }
}
