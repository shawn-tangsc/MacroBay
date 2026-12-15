import { describe, expect, it } from 'vitest'

import { REFUSAL, SKIP_NOTICE, checkBuildGuard, findRunningApps, isRunningAppCommandline } from './check-no-running-app.mjs'

/**
 * 构建守卫的判据：**本仓库的应用在运行时拒绝构建，不在时放行**。
 *
 * 事故形状（2026-12-13，两次）：`pnpm build` 换掉 `out/main/chunks/`，正在运行的 Electron 还按旧
 * `index.js` 要那块，报 `Cannot find module './chunks/…'`、`product-bootstrap-failed`。所以这里只验
 * 「能不能认出那个进程」，不真起应用。
 */

const ROOT = '/Users/someone/project/AI/MacroBay'

const psOutput = (...commands) => commands.map((command, index) => `${1000 + index} ${command}`).join('\n')

describe('recognising a running app from its command line', () => {
  it('matches the packaged macOS app', () => {
    expect(
      isRunningAppCommandline('/Applications/MacroBay.app/Contents/MacOS/MacroBay --no-sandbox', ROOT)
    ).toBe(true)
  })

  it('matches the packaged Windows app', () => {
    expect(
      isRunningAppCommandline('C:\\Users\\me\\AppData\\Local\\Programs\\MacroBay\\MacroBay.exe --flag', ROOT)
    ).toBe(true)
  })

  it('matches a development instance started from this repository', () => {
    expect(
      isRunningAppCommandline(
        `${ROOT}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron . --no-sandbox`,
        ROOT
      )
    ).toBe(true)
    // pnpm 的虚拟目录布局：真实装出来就在 .pnpm/electron@<version>/node_modules/electron/dist 下。
    expect(
      isRunningAppCommandline(
        `${ROOT}/node_modules/.pnpm/electron@45.6.1/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron --no-sandbox`,
        ROOT
      )
    ).toBe(true)
    expect(
      isRunningAppCommandline(
        'C:\\repo\\MacroBay\\node_modules\\electron\\dist\\electron.exe . --no-sandbox',
        'C:/repo/MacroBay'
      )
    ).toBe(true)
    // dev 启动器本身：Electron 子进程被它拉起，认它同样算「应用在跑」。
    expect(isRunningAppCommandline(`node scripts/run-electron-vite.mjs dev`, ROOT)).toBe(false)
    expect(isRunningAppCommandline(`node ${ROOT}/scripts/run-electron-vite.mjs dev`, ROOT)).toBe(true)
  })

  it('ignores an Electron that belongs to another project', () => {
    expect(
      isRunningAppCommandline('/Users/someone/other/app/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .', ROOT)
    ).toBe(false)
  })

  it('ignores ordinary processes and the build itself', () => {
    for (const command of [
      '/usr/bin/node scripts/check-no-running-app.mjs',
      '/usr/bin/ps -axo pid=,command=',
      '/usr/bin/git status',
      ''
    ]) {
      expect(isRunningAppCommandline(command, ROOT)).toBe(false)
    }
  })
})

describe('the build guard', () => {
  it('refuses when the app is running', () => {
    const result = checkBuildGuard({
      env: {},
      repoRoot: ROOT,
      processList: () => psOutput('/Applications/MacroBay.app/Contents/MacOS/MacroBay')
    })

    expect(result.ok).toBe(false)
    expect(result.skipped).toBe(false)
    expect(result.running).toEqual([
      { pid: 1000, command: '/Applications/MacroBay.app/Contents/MacOS/MacroBay' }
    ])
  })

  it('lets the build through when no app is running', () => {
    const result = checkBuildGuard({
      env: {},
      repoRoot: ROOT,
      processList: () => psOutput('/usr/bin/node index.js', '/usr/bin/git status')
    })

    expect(result).toEqual({ ok: true, running: [], skipped: false })
  })

  it('lets the build through when the probe itself is unavailable', () => {
    const result = checkBuildGuard({ env: {}, repoRoot: ROOT, processList: () => '' })
    expect(result.ok).toBe(true)
  })

  it('skips explicitly with SKIP_BUILD_APP_CHECK=1 and says so', () => {
    const result = checkBuildGuard({
      env: { SKIP_BUILD_APP_CHECK: '1' },
      repoRoot: ROOT,
      processList: () => psOutput('/Applications/MacroBay.app/Contents/MacOS/MacroBay')
    })

    expect(result).toEqual({ ok: true, running: [], skipped: true })
    expect(SKIP_NOTICE).toBe('已跳过运行中检查')
  })

  it('finds several instances and keeps each pid', () => {
    const running = findRunningApps(
      psOutput('/Applications/MacroBay.app/Contents/MacOS/MacroBay', `${ROOT}/node_modules/electron/dist/Electron .`),
      ROOT
    )

    expect(running.map((entry) => entry.pid)).toEqual([1000, 1001])
  })
})

describe('the operator-facing message', () => {
  it('tells the reader to quit the app first, and how to override', () => {
    expect(REFUSAL).toContain('应用正在运行')
    expect(REFUSAL).toContain('先退出应用再构建')
    expect(REFUSAL).toContain('SKIP_BUILD_APP_CHECK=1')
  })
})
