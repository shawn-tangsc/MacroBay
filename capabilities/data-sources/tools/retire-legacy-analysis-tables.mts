#!/usr/bin/env tsx
/**
 * 十二生肖殿 S5：退役旧分析表（**一次性、手动跑**）。
 *
 * 执行顺序（写死，别提前）：
 * 1. 「什么情况下作废」搬进结论 payload —— 归 AI 分析线；这一步没完成，本脚本不许对真实库跑，
 *    否则读者的预测验证链会被静默删掉；
 * 2. S4 殿页面上线、读者能看；
 * 3. 才允许对真实库跑本脚本。
 *
 * 逻辑在 `@capabilities/data-sources` 的 `retireLegacyAnalysisTables`
 * （四件事都有用例：备份与大小、五表行数、其余表不变、幂等）。本文件只做参数与输出。
 *
 * 不做：不挂启动、不挂 job、不删旧读口/旧服务/旧用例（等表真删、S4 上线后再删）。
 *
 * **跑完必须同笔确认迁移不再建这五张表**（`migrateAnalysisSchema` 是每次启动都跑的 ensure，
 * 建表语句留在那里，脚本删完下次启动就会把它们建回来）。
 */
import { join, resolve } from 'node:path'

import { retireLegacyAnalysisTables } from '@capabilities/data-sources'
import { markTempDirectoryVerified } from '@platform/storage/sqlite/tempDirectoryReadiness'

// 临时目录闸门是给「应用启动时先探一次」用的；脚本里显式打开（见 `openSqliteDatabase` 注释）。
markTempDirectoryVerified()

const [dbArg, ...flags] = process.argv.slice(2)
const dataDir = process.env.MACROBAY_DATA_DIR
const dbPath = dbArg ?? (dataDir !== undefined && dataDir.trim() !== '' ? join(dataDir, 'market-analysis.sqlite') : undefined)
if (dbPath === undefined) {
  console.error('用法：retire-legacy-analysis-tables.mts <库路径> [--backup-dir <目录>]（或设置 MACROBAY_DATA_DIR）')
  process.exit(1)
}
const backupFlag = flags.indexOf('--backup-dir')
const report = retireLegacyAnalysisTables({
  databasePath: resolve(dbPath),
  ...(backupFlag >= 0 && flags[backupFlag + 1] !== undefined ? { backupDir: resolve(flags[backupFlag + 1]!) } : {})
})
console.log(JSON.stringify(report, null, 2))
if (!report.verification.ok) process.exit(1)
