#!/usr/bin/env node
/**
 * Cross-platform launcher for electron-vite.
 *
 * The previous commands used `env -u ELECTRON_RUN_AS_NODE`, which only exists on
 * POSIX shells and breaks `pnpm dev` on Windows. Spawning Node with a scrubbed
 * environment gives the same guarantee everywhere.
 */
import { spawn } from 'node:child_process'

import { defaultLockPath, releaseLock, staleMessage, tryAcquire } from './build-lock.mts'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const mode = process.argv[2] === 'preview' ? 'preview' : 'dev'
const cli = join(repoRoot, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

/**
 * 本地 dev 的两个 Windows 兼容默认值（只影响 `pnpm dev` / `pnpm start`，不影响打包产物）：
 * - 受限/管理员会话里 Chromium sandbox 可能直接 EXCEPTION_BREAKPOINT；默认加 `--no-sandbox`。
 * - Electron 在本机某些会话下是 Low Integrity，写不了 `%APPDATA%`；默认把 userData
 *   放到仓库已忽略的 `.devdata/`，让 SQLite 有可写目录。
 *
 * 仍可显式覆盖：`NO_SANDBOX=0` 关掉 no-sandbox；`MACROBAY_USER_DATA=...` 换目录。
 */
if (process.platform === 'win32') {
  env.NO_SANDBOX ??= '1'
  env.MACROBAY_USER_DATA ??= join(repoRoot, '.devdata')
}

/**
 * dev 也是 `out/` 的写者（main/preload 由 electron-vite 构建），所以它必须和 `pnpm build` 抢同一把锁：
 * 一个 dev 会话在跑时再起一个构建，撞车形状与 2026-12-13 那两次事故一样。
 */
const lockPath = defaultLockPath(repoRoot)
let lockHeld = false
if (process.env.SKIP_BUILD_LOCK === '1') {
  console.log('已跳过构建锁（SKIP_BUILD_LOCK=1）')
} else {
  const acquired = tryAcquire({ lockPath })
  if (!acquired.ok) {
    console.error(`✗ ${acquired.message}`)
    process.exit(1)
  }
  if (acquired.clearedStale !== null && acquired.why !== null) {
    console.log(staleMessage(acquired.clearedStale, acquired.why))
  }
  lockHeld = true
}
const releaseBuildLock = () => {
  if (!lockHeld) return
  lockHeld = false
  releaseLock({ lockPath })
}
process.on('exit', releaseBuildLock)

const child = spawn(process.execPath, [cli, mode, '--config', 'electron.vite.config.ts'], {
  cwd: repoRoot,
  env,
  stdio: 'inherit'
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    releaseBuildLock()
    child.kill(signal)
  })
}

child.on('exit', (code, signal) => {
  releaseBuildLock()
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 0)
})
