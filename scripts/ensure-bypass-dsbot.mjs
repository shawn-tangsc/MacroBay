#!/usr/bin/env node
/**
 * Owner: scripts。本地 dev/start 启动前确保嵌入的 ds-bot 包已 stage 好。
 *
 * 已经装好且版本与钉住的一致就跳过（不联网、不重装）；缺包或版本不符时自动跑
 * stage-bypass-dsbot.mjs，避免每次手动 `pnpm stage:bypass-dsbot`。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { BYPASS_DSBOT_VERSION } from './release/bypassDsBotVersion.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const stageDest = join(repoRoot, 'build', 'bypass-dsh')
const manifestPath = join(stageDest, 'ds-bot', 'node_modules', 'ds-bot', 'package.json')

let installedVersion = null
if (existsSync(manifestPath)) {
  try {
    installedVersion = JSON.parse(readFileSync(manifestPath, 'utf8')).version ?? null
  } catch {
    installedVersion = null
  }
}

if (installedVersion === BYPASS_DSBOT_VERSION) {
  console.log(`bypass-dsbot: ds-bot@${installedVersion} 已就绪，跳过安装`)
  process.exit(0)
}

const reason = installedVersion === null
  ? '缺少 ds-bot 包'
  : `当前是 ${installedVersion}，需要 ${BYPASS_DSBOT_VERSION}`
console.log(`bypass-dsbot: ${reason}，自动安装 ds-bot@${BYPASS_DSBOT_VERSION}…`)
execFileSync(
  process.execPath,
  [join(repoRoot, 'scripts', 'release', 'stage-bypass-dsbot.mjs'), '--dest', stageDest, '--version', BYPASS_DSBOT_VERSION],
  { cwd: repoRoot, stdio: 'inherit' }
)
