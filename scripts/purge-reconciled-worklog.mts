/**
 * 一次性清理被旧版崩溃收口误补的 reconcile 工作日志行（2026-12-18 缺陷）。
 *
 * 用法：
 *   npx tsx scripts/purge-reconciled-worklog.mts <库路径>           # 只读报告
 *   npx tsx scripts/purge-reconciled-worklog.mts <库路径> --apply   # 备份后删除
 *
 * 规则与幂等性在 `workLogReconciledPurge.ts`，这里只负责开库、打印报告与对账。
 */
import { existsSync } from 'node:fs'

import { purgeMistakenReconciledWorkLogs } from '../platform/agent-hall/store/workLogReconciledPurge.ts'
import { openSqliteDatabase } from '../platform/storage/sqlite/openSqliteDatabase'
import { markTempDirectoryVerified } from '../platform/storage/sqlite/tempDirectoryReadiness'

const args = process.argv.slice(2)
const dbPath = args.find((arg) => !arg.startsWith('--'))
const apply = args.includes('--apply')
if (dbPath === undefined || !existsSync(dbPath)) {
  console.error('用法：purge-reconciled-worklog.mts <库路径> [--apply]')
  process.exit(2)
}

// 临时目录闸门是给「应用启动时先探一次」用的；脚本里显式打开（见 `openSqliteDatabase` 注释）。
markTempDirectoryVerified()
const database = openSqliteDatabase(dbPath, { readOnly: !apply })
try {
  const report = purgeMistakenReconciledWorkLogs(database, { dryRun: !apply })
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...report }, null, 2))
} finally {
  database.close()
}
