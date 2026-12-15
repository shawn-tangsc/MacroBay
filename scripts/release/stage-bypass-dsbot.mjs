#!/usr/bin/env node
/**
 * Owner: scripts/release。把 ds-bot 钉版本 stage 进安装包要带的那一坨，并当场核结构。
 *
 * 为什么单独一个脚本而不是塞进 DSH 那个：ds-bot 与 DSH 是两个独立分发物
 * （它自己是 Apache-2.0、有自己的仓库与发布节奏），版本要对齐但生命周期不同。
 *
 * 三条硬要求：
 *  1. **依赖必须嵌套**（`--install-strategy=nested`）：与 DSH 同一个理由——pino / playwright-core
 *     这类包在扁平布局下会被解析到别处，实测过一次 `Cannot find package`。
 *  2. **LICENSE 必须随包**：Apache-2.0 要求保留许可与声明；裁剪/搬运不许丢。
 *  3. **只 stage、不打包、不改 electron-builder 配置**（配置在 electron-builder.yml，一处）。
 *
 * 用法：
 *   node scripts/release/stage-bypass-dsbot.mjs --dest build/bypass-dsh [--version 0.4.9]
 *
 * 退出码：0 成功；1 结构不符（点名缺哪一条）。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

import { directorySizeBytes, megabytes } from './directory-size.mjs'
import { commandPlan } from './platform-command.mjs'
import { BYPASS_DSBOT_VERSION } from './bypassDsBotVersion.mjs'

const args = process.argv.slice(2)
const readFlag = (name) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : undefined
}

const dest = readFlag('dest')
const version = readFlag('version') ?? BYPASS_DSBOT_VERSION
if (dest === undefined) {
  console.error('stage-bypass-dsbot: 缺 --dest <dir>')
  process.exit(1)
}

const root = resolve(dest)
// 与 DSH 那个脚本同一条护栏：可重建载荷不许落在仓库根下（2.2 GB 那次事故）。
const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const insideRepo = root === repoRoot || root.startsWith(`${repoRoot}/`)
const insideIgnoredBuild = root.startsWith(`${join(repoRoot, 'build')}/`)
if (insideRepo && !insideIgnoredBuild) {
  console.error(`stage-bypass-dsbot: 拒绝写到仓库内的 ${root}`)
  console.error(`stage-bypass-dsbot: 只能写到仓库外（例如 /tmp/...），或仓库内已忽略的 ${join(repoRoot, 'build')}/ 下。`)
  process.exit(1)
}

const bundleRoot = join(root, 'ds-bot')
const step = (label) => console.log(`stage-bypass-dsbot: ${label}`)

rmSync(bundleRoot, { recursive: true, force: true })
mkdirSync(bundleRoot, { recursive: true })
step(`安装 ds-bot@${version} → ${bundleRoot}（--install-strategy=nested）`)
const npm = commandPlan('npm', [
  'install', `ds-bot@${version}`,
  '--prefix', bundleRoot,
  '--install-strategy=nested',
  '--omit=dev',
  // 它的 peerDependencies 全是由 DSH 运行时提供的 @deepseek-ai/dsh-*（加载时才注入），
  // 让 npm 去自动装这些 peer 会撞版本（实测：@deepseek-ai/cordis 与 dsh-llm 冲突）。
  // 用 legacy 策略跳过 peer 自动安装，只装它自己的运行时依赖。
  '--legacy-peer-deps',
  '--no-audit', '--no-fund'
])
// Windows 上 npm 只有 npm.cmd，execFileSync 不走 PATHEXT，需要 shell 才能解析到它。
execFileSync(npm.command, npm.args, { stdio: 'inherit', shell: npm.shell })

// ── 当场核结构 ────────────────────────────────────────────────────────────────
const packageDir = join(bundleRoot, 'node_modules', 'ds-bot')
const failures = []
if (!existsSync(packageDir)) failures.push(`缺包目录: ${packageDir}`)
const manifestPath = join(packageDir, 'package.json')
let manifest = null
try {
  manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
} catch (error) {
  failures.push(`读不到 package.json: ${error instanceof Error ? error.message : String(error)}`)
}
if (manifest !== null && manifest.version !== version) {
  failures.push(`版本不符：要 ${version}，装到 ${manifest.version}`)
}
// 依赖嵌套：它的 web search / fetch 用到 ws 等；扁平化会把它们放到上一层，包内解析就断了。
const nestedDep = join(packageDir, 'node_modules', 'ws')
if (!existsSync(nestedDep)) failures.push(`依赖被扁平化了（应存在嵌套路径）: ${nestedDep}`)
// 许可：Apache-2.0 要随分发保留。
if (!existsSync(join(packageDir, 'LICENSE'))) failures.push(`缺 LICENSE: ${join(packageDir, 'LICENSE')}`)
if (failures.length > 0) {
  for (const failure of failures) console.error(`stage-bypass-dsbot: ${failure}`)
  process.exit(1)
}

// ── 报体积（未压缩 + 真实 gzip）───────────────────────────────────────────────
// 不能用 `du`：Windows 没有它。目录体积用 Node 自己走（directory-size.mjs），两个平台同一个数。
const uncompressedMb = megabytes(directorySizeBytes(bundleRoot))
const tgz = join(tmpdir(), `dsbot-stage-${process.pid}.tgz`)
let gzipMb = 0
try {
  // `tar`：Windows 10 1803+ / Server 2019+ 自带 bsdtar（System32/tar.exe），-czf 与 -C 都支持，
  // 不经 shell，参数里的路径不会被 cmd 再解析一次。
  const tar = commandPlan('tar', ['-czf', tgz, '-C', root, 'ds-bot'])
  execFileSync(tar.command, tar.args, { shell: tar.shell })
  gzipMb = statSync(tgz).size / 1048576
} finally {
  rmSync(tgz, { force: true })
}
step(`版本: ${manifest.version}（license=${manifest.license ?? '未声明'}）`)
step(`体积: 未压缩 ${uncompressedMb} MB；gzip ${gzipMb.toFixed(2)} MB`)
step(`嵌套仍成立: ${existsSync(nestedDep) ? 'yes' : 'no'}；LICENSE: 在`)
step('完成（未打包、未签名）')
