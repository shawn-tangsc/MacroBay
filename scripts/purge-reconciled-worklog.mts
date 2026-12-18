/**
 * 一次性清理被旧版崩溃收口误补的 reconcile 工作日志行（2026-12-18 缺陷）。
 *
 * 用法：
 *   npx tsx scripts/purge-reconciled-worklog.mts <库路径>           # 只读报告
 *   npx tsx scripts/purge-reconciled-worklog.mts <库路径> --apply   # 备份后删除
 *
 * 规则与幂等性在 `workLogReconciledPurge.ts`，这里只负责开库、打印报告与对账。
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'

import { purgeMistakenReconciledWorkLogs } from '../products/market-intelligence/service/intelligence/store/workLogReconciledPurge.ts'

const args = process.argv.slice(2)
const dbPath = args.find((arg) => !arg.startsWith('--'))
const apply = args.includes('--apply')
if (dbPath === undefined || !existsSync(dbPath)) {
  console.error('用法：purge-reconciled-worklog.mts <库路径> [--apply]')
  process.exit(2)
}

const database = new DatabaseSync(dbPath)
database.exec('pragma busy_timeout = 10000')
try {
  const report = purgeMistakenReconciledWorkLogs(database, { dryRun: !apply })
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...report }, null, 2))
} finally {
  database.close()
}
