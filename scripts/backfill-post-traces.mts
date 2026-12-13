/**
 * 回填某一单的 `segment_positions_json`（2026-12-13）。
 *
 * 背景：群里那条审稿消息里大纲是**全的**（六步／三拍／五段／轮次），我们却记成空——
 * 因为抓的源是 50 字摘要，而整条消息在群原文里。解析器已修（`outlineTracesOfGroupText`）；
 * 这个脚本用同一份解析器把**已经跑过的单**补上。
 *
 * 规矩（照「改库按外科手术做」那套）：
 * - 先备份库（文件名带日期与原因），再改；
 * - 只补 `segment_positions_json` 里**为 null／缺失**的键，不覆盖已有值；
 * - 幂等：重跑改 0 行；
 * - 不编：解析不出来就什么都不写，并如实打印。
 *
 * 用法：
 *   npx tsx scripts/backfill-post-traces.mts \
 *     --db "<应用数据目录>/publish-board.sqlite" \
 *     --request-key post-hype-burn-20261213 \
 *     --text /path/to/group-tail.txt
 *
 * `--text` 是**群原文**（一行一条消息即可）；拿不到原文就先不跑，别用正文反推。
 */
import { copyFileSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { outlineTracesOfGroupText } from '../products/market-intelligence/service/intelligence/askbot/postWorkflowTracesEarly'

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? undefined : process.argv[index + 1]
}

const dbPath = arg('db')
const requestKey = arg('request-key')
const textPath = arg('text')
if (dbPath === undefined || requestKey === undefined || textPath === undefined) {
  console.error('缺少参数：--db <publish-board.sqlite> --request-key <完整单号> --text <群原文文件>')
  process.exit(2)
}

const parsed = outlineTracesOfGroupText(readFileSync(textPath, 'utf8'))
const keys = Object.keys(parsed)
console.log('[backfill] 原文解析出的键：', keys.length === 0 ? '（无，什么都没解析出来）' : keys.join('、'))
if (keys.length === 0) {
  console.log('[backfill] 原文里没有可识别的大纲，按「不编」不动库。')
  process.exit(0)
}

const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
const backup = `${dbPath}.bak-traces-backfill-${stamp}`
copyFileSync(dbPath, backup)
console.log('[backfill] 已备份：', backup)

const database = new DatabaseSync(dbPath)
const row = database.prepare('select segment_positions_json from publish_post_version where post_id = ? and version = 1')
  .get(requestKey) as { segment_positions_json?: string | null } | undefined
if (row === undefined) {
  console.error('[backfill] 库里没有这一单的 v1 版本行，不改。', requestKey)
  process.exit(1)
}

let current: Record<string, unknown> = {}
try { current = JSON.parse(String(row.segment_positions_json ?? '{}')) as Record<string, unknown> } catch { current = {} }

const filled: string[] = []
for (const [key, value] of Object.entries(parsed)) {
  // 只补空的：已有值不动（不许拿解析结果盖掉库里更准的东西）。
  if (current[key] !== null && current[key] !== undefined) continue
  current[key] = value
  filled.push(key)
}
if (filled.length === 0) {
  console.log('[backfill] 这些键库里都已有值，改 0 行（幂等）。')
  process.exit(0)
}

const result = database.prepare('update publish_post_version set segment_positions_json = ? where post_id = ? and version = 1')
  .run(JSON.stringify(current), requestKey)
console.log('[backfill] 改了', Number(result.changes ?? 0), '行；补上的键：', filled.join('、'))
