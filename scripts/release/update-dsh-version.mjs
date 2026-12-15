#!/usr/bin/env node
/**
 * Owner: scripts/release。**一键升级随包 DSH 的版本**：
 *
 *   pnpm dsh:update --to 0.3.1
 *   pnpm dsh:update --to 0.3.1 --engines '^24.22.3 || >=26.13.1'   # 离线/内网时显式给 engines
 *   pnpm dsh:update --to 0.3.1 --dry-run
 *
 * 它做四件事，顺序固定：
 *  1. 校验 `--to` 是精确版本（`latest` / 区间 / 分支一律拒绝）；
 *  2. 读目标版本声明的 `engines.node`（`npm view`，或 `--engines`），核随包 Node 还够不够——
 *     不够就**明确让人升 `NODE_RUNTIME_VERSION`**，不放宽判据、不静默通过；
 *  3. 改写 `bypass-dsh-layout.mjs` 里唯一那行 `DSH_PINNED_VERSION`；
 *  4. 跑钉住它的两条用例（`bypass-dsh-layout.test.mjs`、`bypass-dsh-packaging.test.mjs`），
 *     **红了就把文件恢复原样**再退 1（共享检出里不许留下半改的树）。
 *
 * 不自动 stage/打包：那一步要下载（dsh 约 2 GB、Node 约 53 MB），让人自己决定什么时候跑。
 * 退出码：0 成功；1 任一步不通过（点名是哪一步）。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { commandPlan } from './platform-command.mjs'
import {
  assertNodeAcceptsEngines,
  nextSteps,
  parseUpdateArgs,
  readPinnedDshVersion,
  replacePinnedDshVersion,
  NODE_RUNTIME_VERSION
} from './dsh-version.mjs'

const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const layoutPath = join(repoRoot, 'scripts/release/bypass-dsh-layout.mjs')

const step = (label) => console.log(`dsh:update: ${label}`)

function fail(message) {
  console.error(`dsh:update: ${message}`)
  process.exit(1)
}

let options
try {
  options = parseUpdateArgs(process.argv.slice(2))
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
}

/** 读目标版本的 engines.node。优先问 registry；`--engines` 是离线/内网的显式替代。 */
function resolveEngines() {
  if (options.engines !== null) {
    step(`engines.node 用 --engines 给定：${options.engines}`)
    return options.engines
  }
  step(`向 registry 查 @deepseek-ai/dsh@${options.to} 的 engines.node`)
  try {
    const npm = commandPlan('npm', ['view', `@deepseek-ai/dsh@${options.to}`, 'engines.node', '--json'])
    const output = execFileSync(npm.command, npm.args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: npm.shell
    }).trim()
    const parsed = JSON.parse(output)
    if (typeof parsed !== 'string' || parsed.length === 0) throw new Error(`registry 没给出 engines.node（拿到 ${output}）`)
    return parsed
  } catch (error) {
    fail(
      `查不到 @deepseek-ai/dsh@${options.to} 的 engines.node：${error instanceof Error ? error.message : String(error)}\n` +
        `  离线/内网时用 --engines '<区间>' 显式给出（例如 --engines '^24.22.3 || >=26.13.1'）；` +
        `版本号本身也要先确认它在 registry 上存在。`
    )
  }
}

const engines = resolveEngines()
try {
  step(`随包 Node ${NODE_RUNTIME_VERSION} 是否满足 engines.node "${engines}"`)
  assertNodeAcceptsEngines(engines, NODE_RUNTIME_VERSION)
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
}
step('随包 Node 满足目标版本的 engines')

const original = readFileSync(layoutPath, 'utf8')
const current = readPinnedDshVersion(original)
step(`当前钉住：${current} → 目标：${options.to}`)

if (options.dryRun) {
  const preview = replacePinnedDshVersion(original, options.to)
  step(`--dry-run：不写文件（按新版本改后长度 ${preview.length}，原 ${original.length}）`)
  for (const line of nextSteps({ version: options.to })) step(`下一步：${line}`)
  process.exit(0)
}

if (current === options.to) {
  step('版本已经是目标值，不重复改写；仍跑一遍用例确认没被改坏')
} else {
  writeFileSync(layoutPath, replacePinnedDshVersion(original, options.to))
  step(`已改写 ${layoutPath}`)
}

const testFiles = ['scripts/release/bypass-dsh-layout.test.mjs', 'scripts/release/bypass-dsh-packaging.test.mjs']
step(`跑钉住版本的用例：${testFiles.join(' ')}`)
try {
  const vitest = commandPlan('pnpm', ['exec', 'vitest', 'run', ...testFiles])
  execFileSync(vitest.command, vitest.args, { cwd: repoRoot, stdio: 'inherit', shell: vitest.shell })
} catch {
  // 共享检出里不许留下半改的树：红了就把常量写回去。
  writeFileSync(layoutPath, original)
  fail(`用例没通过，已把 DSH_PINNED_VERSION 恢复成 ${current}。先看上面哪条红，再改版本。`)
}

step(`版本已钉住：${options.to}（随包 Node ${NODE_RUNTIME_VERSION}）`)
for (const line of nextSteps({ version: options.to })) step(`下一步：${line}`)
