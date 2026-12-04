#!/usr/bin/env node
/**
 * Owner: scripts/release。把旁路要打进安装包的那一坨「试装」到 staging 目录，并当场核结构。
 *
 * 权威：`docs-private/iterations/r49-embedded-agent-runtime/09-embed-dsh-web.md` §2.0/§2.1。
 *
 * 三条硬要求（都有实测出处）：
 *  1. **依赖必须嵌套**，不许扁平化。实测把依赖 hoist 到顶层会报
 *     `Cannot find package …/dsh/node_modules/@deepseek-ai/dsh-app-boot`。
 *     所以这里用 npm 的 `--install-strategy=nested`，并在装完**当场断言**那个嵌套路径存在。
 *  2. **不能带它自己的 Electron**：它按 Electron 指纹白名单拒绝（只认 43.0.0/44.0.0/44.7.0/45.0.0-alpha.6），
 *     所以随包带一个**普通 Node ≥ 24.9**，由观潮主进程用它跑 `@deepseek-ai/dsh/lib/bin.js`。
 *  3. **不带 `runtime/`（python/pnpm，约 310 MB）**：实测 web 形态启动不需要它。
 *
 * 本脚本只负责「摆好文件并核结构」，不打包、不签名、不改 electron-builder 配置。
 * 用法：
 *   node scripts/release/stage-bypass-dsh.mjs --dest <dir> [--version 0.2.3-alpha.3] [--node-bin <path>]
 * 退出码：0 成功；1 结构不符（点名缺的是哪一条）。
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const readFlag = (name) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : undefined
}

const dest = readFlag('dest')
const version = readFlag('version') ?? 'latest'
const nodeBin = readFlag('node-bin')

if (dest === undefined) {
  console.error('stage-bypass-dsh: 缺 --dest <dir>')
  process.exit(1)
}

const root = resolve(dest)
const dshRoot = join(root, 'dsh')
const nodeRoot = join(root, 'node', 'bin')

const step = (label) => console.log(`stage-bypass-dsh: ${label}`)

// ── 1. 装 dsh（嵌套布局）───────────────────────────────────────────────────────
rmSync(dshRoot, { recursive: true, force: true })
mkdirSync(dshRoot, { recursive: true })
step(`安装 @deepseek-ai/dsh@${version} → ${dshRoot}（--install-strategy=nested）`)
execFileSync(
  'npm',
  ['install', `@deepseek-ai/dsh@${version}`, '--prefix', dshRoot, '--install-strategy=nested', '--omit=dev', '--no-audit', '--no-fund'],
  { stdio: 'inherit' }
)

// ── 2. 当场核结构（这三条对不上就别往下走）──────────────────────────────────────
const entry = join(dshRoot, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
const appBoot = join(dshRoot, 'node_modules', '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-app-boot')
const failures = []
if (!existsSync(entry)) failures.push(`缺入口: ${entry}`)
if (!existsSync(appBoot)) failures.push(`依赖被扁平化了（应存在嵌套路径）: ${appBoot}`)
if (failures.length > 0) {
  for (const failure of failures) console.error(`stage-bypass-dsh: ${failure}`)
  process.exit(1)
}

// ── 3. 普通 Node（≥24.9），不是它的 Electron ──────────────────────────────────
mkdirSync(nodeRoot, { recursive: true })
if (nodeBin === undefined) {
  step('未传 --node-bin：跳过 Node（真打包时必须给，否则旁路起不来）')
} else {
  const target = join(nodeRoot, 'node')
  cpSync(resolve(nodeBin), target)
  execFileSync('chmod', ['755', target])
  const reported = execFileSync(target, ['-v'], { encoding: 'utf8' }).trim()
  const major = Number(reported.replace(/^v/, '').split('.')[0])
  const minor = Number(reported.replace(/^v/, '').split('.')[1])
  if (!(major > 24 || (major === 24 && minor >= 9))) {
    console.error(`stage-bypass-dsh: Node 版本不够（要 >=24.9，拿到 ${reported}）`)
    process.exit(1)
  }
  step(`Node 已放好：${reported}`)
}

// ── 4. 报体积与布局（给人看的数字，不做判断）──────────────────────────────────
const du = (path) => {
  try {
    return Number(execFileSync('du', ['-sk', path], { encoding: 'utf8' }).split('\t')[0])
  } catch {
    return 0
  }
}
const manifest = JSON.parse(readFileSync(join(dshRoot, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), 'utf8'))
step(`dsh 版本: ${manifest.version}（engines.node=${manifest.engines?.node ?? '未声明'}）`)
step(`体积: dsh=${(du(dshRoot) / 1024).toFixed(1)} MB, node=${(du(join(root, 'node')) / 1024).toFixed(1)} MB`)
step(`嵌套仍成立: ${existsSync(appBoot) ? 'yes' : 'no'}`)
step('完成（未打包、未签名）')
