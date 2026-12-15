#!/usr/bin/env node
/**
 * 构建前守卫：**本仓库的应用正在运行时，不要跑 `pnpm build`**。
 *
 * 为什么：`pnpm build` 会整个换掉 `out/main/chunks/`，而正在运行的 Electron 已经按旧 `index.js`
 * 加载了旧分块。2026-12-13 两次事故都是这样——应用窗口还开着，构建把分块换了名，进程下一次需要那块时
 * 报 `Cannot find module './chunks/index-Uo0CCt-3.js'`，用户看到 `product-bootstrap-failed`。
 * 产物本身没坏，重启就好；但用户不会知道这一点。
 *
 * 判据（跨平台）：
 *   - 打包版：命令行里有 `MacroBay.app/Contents/MacOS/MacroBay`（macOS）或 `MacroBay.exe`（Windows）；
 *   - 本仓库的开发实例：命令行里的 Electron 可执行文件路径落在**本仓库**的 `node_modules/electron/dist/`
 *     之下（别的项目的 Electron 不算）。
 * 探测不到任何进程、或探测命令本身跑不起来，一律**放行**——这道闸只拦「确知在跑」，不能因为环境差异
 * 挡住 CI 或没装 `ps` 的机器。
 *
 * 显式绕过：`SKIP_BUILD_APP_CHECK=1`，会打印「已跳过运行中检查」。
 */
import { execFileSync } from 'node:child_process'
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = dirname(SCRIPT_DIR)

export const REFUSAL =
  '应用正在运行，构建会换掉它正在用的分块；先退出应用再构建（确需并行请设 SKIP_BUILD_APP_CHECK=1）'
export const SKIP_NOTICE = '已跳过运行中检查'

/** 命令行是否属于「本仓库的应用」。`repoRoot` 由调用方给，测试里换成假路径。 */
export function isRunningAppCommandline(command, repoRoot = REPO_ROOT) {
  if (typeof command !== 'string' || command.trim() === '') return false

  // 打包版：应用名固定。`MacroBay Helper` 之类不匹配这个形状，只看主可执行文件。
  if (/[/\\]MacroBay\.app[/\\]Contents[/\\]MacOS[/\\]MacroBay(?:[\s"']|$)/u.test(command)) return true
  if (/(?:^|[\s"'])[^"'\s]*MacroBay\.exe(?:["'\s]|$)/u.test(command)) return true

  // 不能只用 `path.normalize`：在 macOS 上它不会把 Windows 的反斜杠转成斜杠，而 Windows 的命令行
  // 就是反斜杠。统一成正斜杠、忽略大小写再比前缀（Windows 路径本来就不区分大小写）。
  const toPosix = (value) => value.replace(/\\/gu, '/').replace(/\/+$/u, '')
  const normalized = toPosix(command).toLowerCase()
  const root = toPosix(repoRoot).toLowerCase()
  if (!normalized.includes(`${root}/`)) return false

  // 开发实例的启动器：`node scripts/run-electron-vite.mjs dev`。它活着就说明这台机器上的 dev 窗口
  // 归这条线管；Electron 子进程被它拉起，命名与 pnpm 的 .pnpm 目录布局都不必依赖。
  if (normalized.includes(`${root}/scripts/run-electron-vite.mjs`)) return true

  // 开发实例的 Electron 本体：落在**本仓库**的 node_modules 里。pnpm 把它放在
  // `node_modules/.pnpm/electron@<version>/node_modules/electron/dist/…`，所以不能只认
  // `node_modules/electron/dist/` 这一种布局。
  const tail = normalized.slice(normalized.indexOf(`${root}/`))
  return /\/node_modules\/(?:.*\/)?electron\/dist\/(?:.*\/)?(?:electron|electron\.exe)(?:\s|$)/u.test(tail)
}

/** 从 `ps`/PowerShell 的输出里挑出「本仓库的应用在跑」的进程。输出是文本，纯函数，测试直接喂字符串。 */
export function findRunningApps(processList, repoRoot = REPO_ROOT) {
  return processList
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => {
      const match = /^(\d+)\s+(.*)$/u.exec(line)
      return match === null ? { pid: null, command: line } : { pid: Number(match[1]), command: match[2] }
    })
    .filter((entry) => isRunningAppCommandline(entry.command, repoRoot))
    // Electron 的 helper / renderer 子进程与主进程同属一个应用：只报主进程，提示才读得下去。
    .filter((entry) => !/helper(?:\(|\s)|crashpad/iu.test(entry.command))
}

/** 列出进程；探测失败返回空（fail open，由调用方决定放行）。 */
export function listProcesses() {
  try {
    if (process.platform === 'win32') {
      const output = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ForEach-Object { if ($_.CommandLine) { "{0} {1}" -f $_.ProcessId, $_.CommandLine } }'
        ],
        { encoding: 'utf8', timeout: 15_000, windowsHide: true }
      )
      // PowerShell 的 `-f` 用 0 作第一操作数下标，但 `{0} {1}` 里 1 是第二个参数——OK；
      // 万一某行没有 PID（只有命令行），`findRunningApps` 会把它当成无 PID 的条目处理。
      return output
    }
    return execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', timeout: 15_000 })
  } catch {
    return ''
  }
}

/** 检查并返回结论：`{ ok, running, skipped }`。不打印、不退出，便于测试。 */
export function checkBuildGuard({
  env = process.env,
  processList = () => listProcesses(),
  repoRoot = REPO_ROOT
} = {}) {
  if (env.SKIP_BUILD_APP_CHECK === '1') return { ok: true, running: [], skipped: true }
  const running = findRunningApps(processList(), repoRoot)
  return { ok: running.length === 0, running, skipped: false }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href

if (invokedDirectly) {
  const result = checkBuildGuard()
  if (result.skipped) {
    console.log(SKIP_NOTICE)
  } else if (!result.ok) {
    for (const entry of result.running) {
      console.error(`  正在运行：pid ${entry.pid ?? '?'}  ${entry.command.slice(0, 160)}`)
    }
    console.error(`✗ ${REFUSAL}`)
    process.exit(1)
  }
}
