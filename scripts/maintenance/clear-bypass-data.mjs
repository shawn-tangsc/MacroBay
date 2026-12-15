#!/usr/bin/env node
/**
 * Owner: scripts/maintenance。清掉旁路的私有数据，让它在观潮自己的目录下重建。
 *
 * 为什么需要：它的默认工作区一旦建过就**永不迁移**（它自己的文档写死这条）。用户那份建于
 * 2026-12-04 17:18，路径在 `~/Documents/deepseek-harness/default-workspace`——早于我们把
 * `documentsDirectory` 指到观潮目录的那一笔。要归位只能清掉重建。
 *
 * 三条纪律（Chief 2026-12-04）：
 *   1. **它没在跑才动**：先扫进程，有任何进程打开着这个目录就拒绝执行（`--force` 也不行，
 *      要清就先退出观潮 / 关掉那一页）。
 *   2. **不直接删**：整份 `bypass-embed` 改名成 `bypass-embed.bak-<时间戳>` 放着，随时能改回来。
 *   3. **不动 `~/.dsh`**：那是用户自己的桌面端数据，和旁路无关。
 *
 * 用法：
 *   node scripts/maintenance/clear-bypass-data.mjs            # 只预演（默认）
 *   node scripts/maintenance/clear-bypass-data.mjs --yes      # 真的改名备份
 */
import { execFileSync } from 'node:child_process'
import { existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'

const YES = process.argv.includes('--yes')
const userData = process.env.MACROBAY_USER_DATA
  ?? join(process.env.HOME ?? '', 'Library', 'Application Support', 'MacroBay')
const root = join(userData, 'bypass-embed')

const step = (line) => console.log(`clear-bypass-data: ${line}`)

/** 找出「命令行里有 --profile web 且打开着 root 下文件」的进程。 */
function processesUsingRoot(target) {
  let listing
  try {
    listing = execFileSync('ps', ['-Ao', 'pid=,command='], { encoding: 'utf8' })
  } catch {
    return []
  }
  const candidates = listing
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes('cli.js') && line.includes('--profile web'))
    .map((line) => ({ pid: Number(line.split(/\s+/)[0]), command: line }))
    .filter((entry) => Number.isInteger(entry.pid) && entry.pid > 0)

  return candidates.filter((entry) => {
    try {
      const open = execFileSync('lsof', ['-p', String(entry.pid), '-Fn'], { encoding: 'utf8' })
      return open.split('\n').some((line) => line.startsWith('n') && line.slice(1).startsWith(target))
    } catch {
      return false
    }
  })
}

if (!existsSync(root)) {
  step(`${root} 不存在：没有要清的东西（下次启动会自己建）`)
  process.exit(0)
}

const holders = processesUsingRoot(root)
if (holders.length > 0) {
  step('拒绝执行：这些进程正在用这个目录')
  // `ps -Ao pid=,command=` 的命令列本身就以 pid 开头，直接拼 `${pid}` 会打两遍（真机看到过）。
  for (const holder of holders) {
    const command = holder.command.replace(new RegExp(`^\\s*${holder.pid}\\s+`), '')
    step(`  pid=${holder.pid} ${command.slice(0, 120)}`)
  }
  step('先完全退出观潮（或至少关掉「AI（直连）」那一页）再重跑本脚本。')
  process.exit(1)
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const backup = `${root}.bak-${stamp}`
step(`目录：${root}`)
step(`备份：${backup}`)
if (!YES) {
  step('预演结束（没有改动）。要真的执行，加 --yes。')
  process.exit(0)
}

renameSync(root, backup)
step('已改名备份（没有删除任何东西）')
step(`恢复办法：mv "${backup}" "${root}"`)
step('下次启动它会在 <userData>/bypass-embed/workspace/ 下重建工作区，名字由预置逻辑写成 macrobay-workspace。')
