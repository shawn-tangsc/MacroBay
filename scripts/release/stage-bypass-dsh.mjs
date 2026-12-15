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
 *   node scripts/release/stage-bypass-dsh.mjs --dest <dir> [--version <精确版本>]
 *     [--platform darwin] [--arch arm64] [--node-bin <path>] [--prune]
 *
 * **默认自己取官方 Node**（`fetch-node-runtime.mjs`：nodejs.org + SHA-256 校验，版本钉在
 * `bypass-dsh-layout.mjs`）。`--node-bin` 只留给离线/自建镜像：传进来的那份也必须过 engines。
 * `--platform/--arch` 是**目标产物**的平台/架构，不是本机的：在 arm64 Mac 上打 x64 包时必须显式传，
 * 否则随包 Node 是 arm64，装到 Intel 机器上起不来。
 *
 * **Node 必须是官方发行版（nodejs.org）**：实测它自己那份 `runtime/.../node`（24.21.0）加载
 * `node-addon-require-builtin-*-napi-v9.node` 会被 macOS 的库校验拒掉
 * （dlopen: code signature ... not valid for use in process），同一份 .node 用官方 Node 24.14.1 就正常。
 * 也就是说：**不能图省事复用它自带的 node**。
 * 退出码：0 成功；1 结构不符（点名缺的是哪一条）。
 */
import { execFileSync } from 'node:child_process'
import { cpSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  DSH_PINNED_VERSION,
  DSH_STAGE_SUBDIR,
  NODE_STAGE_SUBDIR,
  dshAppBootRelative,
  dshEntryRelative,
  nodeExecutableName,
  parseNodeVersion,
  resolveDshVersion,
  satisfiesEngine,
  stagedNodeBinaryRelative
} from './bypass-dsh-layout.mjs'
import { ensureNodeRuntime } from './fetch-node-runtime.mjs'
import { directorySizeBytes, megabytes } from './directory-size.mjs'
import { commandPlan, executableMode } from './platform-command.mjs'

const args = process.argv.slice(2)
const readFlag = (name) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : undefined
}

const dest = readFlag('dest')
// 版本钉死（`bypass-dsh-layout.mjs` 的 DSH_PINNED_VERSION）：同一个 tag 两次构建必须装同一版。
// `--version` 只给本地对比试验用，且只接受精确版本——`latest` 会让产物随上游漂。
const requestedVersion = readFlag('version')
let version
try {
  version = resolveDshVersion(requestedVersion)
} catch (error) {
  console.error(`stage-bypass-dsh: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
const nodeBin = readFlag('node-bin')
const platform = readFlag('platform') ?? process.platform
const arch = readFlag('arch') ?? process.arch
const prune = args.includes('--prune') || args.includes('--prune-only')
const pruneOnly = args.includes('--prune-only')

if (dest === undefined) {
  console.error('stage-bypass-dsh: 缺 --dest <dir>')
  process.exit(1)
}

const root = resolve(dest)

// 护栏（2026-12-04 事故）：一次把载荷 stage 到仓库根下的 `.bypass-stage/`，留下 2.2 GB 未跟踪目录、
// 还没被 .gitignore 覆盖——一次 `git add -A` 就会把它卷进索引，而共享检出里脏树会让全量读数作废。
// 规则：**只允许写到仓库外，或仓库内已被忽略的 `build/` 下**。
const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const insideRepo = root === repoRoot || root.startsWith(`${repoRoot}/`)
const insideIgnoredBuild = root.startsWith(`${join(repoRoot, 'build')}/`)
if (insideRepo && !insideIgnoredBuild) {
  console.error(`stage-bypass-dsh: 拒绝写到仓库内的 ${root}`)
  console.error(`stage-bypass-dsh: 只能写到仓库外（例如 /tmp/...），或仓库内已忽略的 ${join(repoRoot, 'build')}/ 下。`)
  console.error('stage-bypass-dsh: 理由：这类载荷是可重建产物，放在仓库根下会把共享检出弄脏（2.2 GB 那次事故）。')
  process.exit(1)
}
const dshRoot = join(root, DSH_STAGE_SUBDIR)
const nodeRoot = join(root, NODE_STAGE_SUBDIR)

const step = (label) => console.log(`stage-bypass-dsh: ${label}`)

// ── 1. 装 dsh（嵌套布局）───────────────────────────────────────────────────────
if (!pruneOnly) rmSync(dshRoot, { recursive: true, force: true })
mkdirSync(dshRoot, { recursive: true })
if (pruneOnly) {
  step(`--prune-only：跳过安装，直接在 ${dshRoot} 上裁剪`)
} else {
step(
  requestedVersion === undefined
    ? `安装 @deepseek-ai/dsh@${version}（钉死版本）→ ${dshRoot}（--install-strategy=nested）`
    : `安装 @deepseek-ai/dsh@${version}（--version 覆盖钉死版本 ${DSH_PINNED_VERSION}，只用于本地试验）→ ${dshRoot}`
)
// Windows 上 npm 只有 npm.cmd，execFileSync 不走 PATHEXT，需要 shell 才能解析到它。
const npm = commandPlan('npm', ['install', `@deepseek-ai/dsh@${version}`, '--prefix', dshRoot, '--install-strategy=nested', '--omit=dev', '--no-audit', '--no-fund'])
execFileSync(npm.command, npm.args, { stdio: 'inherit', shell: npm.shell })
}

// ── 2. 当场核结构（这三条对不上就别往下走）──────────────────────────────────────
const entry = join(root, dshEntryRelative())
const appBoot = join(root, dshAppBootRelative())
const dshManifestPath = join(dshRoot, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
const dshLicense = join(dshRoot, 'node_modules', '@deepseek-ai', 'dsh', 'LICENSE')
const failures = []
if (!existsSync(entry)) failures.push(`缺入口: ${entry}`)
if (!existsSync(appBoot)) failures.push(`依赖被扁平化了（应存在嵌套路径）: ${appBoot}`)
if (!existsSync(dshLicense)) failures.push(`缺 LICENSE（不许分发一份没有许可的 dsh）: ${dshLicense}`)
if (failures.length > 0) {
  for (const failure of failures) console.error(`stage-bypass-dsh: ${failure}`)
  process.exit(1)
}
const manifest = JSON.parse(readFileSync(dshManifestPath, 'utf8'))
if (manifest.version !== version) {
  // npm 装错版本（别名、registry 抖动、上游把某个版本重发）时必须停下来，不许打成「看着对」的包。
  console.error(`stage-bypass-dsh: 装出来的版本不是要的那个（要 ${version}，拿到 ${manifest.version}）：${dshManifestPath}`)
  process.exit(1)
}
const engines = manifest.engines?.node
if (typeof engines !== 'string') {
  console.error(`stage-bypass-dsh: dsh 的 package.json 没有声明 engines.node，无法判断随包 Node 够不够：${dshManifestPath}`)
  process.exit(1)
}

// ── 3. 普通 Node（≥24.9），不是它的 Electron ──────────────────────────────────
mkdirSync(join(nodeRoot, 'bin'), { recursive: true })
const target = join(nodeRoot, 'bin', nodeExecutableName(platform))
if (nodeBin === undefined) {
  step(`取官方 Node（平台 ${platform}/${arch}）→ ${nodeRoot}`)
  ensureNodeRuntime({ dest: nodeRoot, platform, arch, log: step })
} else {
  step(`用 --node-bin 指定的那份：${resolve(nodeBin)}`)
  cpSync(resolve(nodeBin), target)
  // chmod 只在 POSIX 有意义；Windows 上 chmod 不理解 0o755（executableMode 返回 null 时跳过）。
  const mode = executableMode()
  if (mode !== null) chmodSync(target, mode)
  step(`已放好：${target}`)
}
{
  // 判据不是「版本够新」，而是「跑得动这个版本的 dsh」：它自己 engines 里写着。
  const reported = execFileSync(target, ['-v'], { encoding: 'utf8' }).trim()
  const parsed = parseNodeVersion(reported)
  if (parsed === null || !satisfiesEngine(engines, parsed)) {
    console.error(`stage-bypass-dsh: 随包 Node 不满足 dsh 的 engines（engines=${engines}，拿到 ${reported}）`)
    process.exit(1)
  }
  step(`随包 Node 可用：${reported}（满足 engines ${engines}）`)
}

// ── 3.5 可选裁剪（2026-12-04 实测：2133 MB → 991 MB，且 web profile 仍能起）────────
/**
 * 只剪「web 形态不会加载」的整包。每一条都要能说出代价：
 *  - 剪完必须真 boot 一次（临时 HOME/DSH_HOME），起得来、页面 200 才算数；
 *  - 剪掉的东西与代价写在这里，也写进 09 文档。
 * 判据是「包名 + 目录形态」，不按路径猜；找不到就跳过（升级后改名不会把脚本弄红）。
 */
const PRUNE_PACKAGES = [
  { name: 'dsh-sdk-app', saving: '340 MB', cost: 'sdk 形态（我们只用 web 形态）' },
  { name: 'dsh-sdk-minimal', saving: '79 MB', cost: '同上' },
  { name: 'dsh-office-kit', saving: '340 MB', cost: '办公文档预览会不可用（它本来就会回落用户环境的 python）' },
  { name: 'dsh-experimental-forge-bundle', saving: '50 MB', cost: '实验功能（forge）' },
  { name: 'dsh-experimental-voice-input-bundle', saving: '50 MB', cost: '实验功能（语音输入）' },
  { name: 'dsh-experimental-inspector-profile', saving: '33 MB', cost: '实验功能（inspector profile）' },
  { name: 'dsh-cua-bundle', saving: '26 MB', cost: '实验功能（CUA）' },
  { name: 'dsh-experimental-plugin-market-bundle', saving: '17 MB', cost: '实验功能（插件市场）' },
  { name: 'dsh-experimental-liveshare', saving: '15 MB', cost: '实验功能（liveshare）' },
  { name: 'dsh-personalized-recommendations', saving: '28 MB', cost: '个性化推荐' },
  { name: 'dsh-host-product-telemetry-otel', saving: '57 MB', cost: '遥测上报（我们本来也不要）' },
  { name: 'dsh-otel', saving: '56 MB', cost: '同上' },
  { name: 'dsh-client-ui-sidebar-documentpreview', saving: '24 MB', cost: '侧栏的文档预览面板' },
  { name: 'dsh-plugin-market', saving: '15 MB', cost: '插件市场界面' },
  { name: 'dsh-api-terminal-controller', saving: '11 MB', cost: '内置终端（CLI 面板）' }
]

if (prune) {
  const removePackage = (name) => {
    // 按目录名找（可能在多层嵌套里），删之前确认它确实是个包目录（有 package.json）。
    // 注意：**所有目录都要下探**。之前只下探 node_modules/@*/dsh-* 是错的——
    // npm 的嵌套布局是 `…/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-xxx`，
    // 中间那层叫 `dsh`（不以 `dsh-` 开头），于是整棵树都剪不到（实测：12 条全跳过、体积 2129 MB 没变）。
    const stack = [{ dir: dshRoot, depth: 0 }]
    const found = []
    while (stack.length > 0) {
      const { dir, depth } = stack.pop()
      if (depth > 10) continue
      let entries
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const full = join(dir, entry.name)
        if (entry.name === name && existsSync(join(full, 'package.json'))) found.push(full)
        stack.push({ dir: full, depth: depth + 1 })
      }
    }
    for (const target of found) rmSync(target, { recursive: true, force: true })
    return found.length
  }
  step('开始裁剪（清单见脚本；剪完请自己真 boot 一次）')
  for (const entry of PRUNE_PACKAGES) {
    const removed = removePackage(entry.name)
    step(`  ${removed === 0 ? '跳过（本次没装）' : '已删'} ${entry.name}（省 ${entry.saving}；代价：${entry.cost}）`)
  }
}

// ── 4. 报体积与布局（给人看的数字，不做判断）──────────────────────────────────
// 不用 `du`（Windows 没有）：两个平台都用同一段 Node 目录求和。
step(`dsh 版本: ${manifest.version}（engines.node=${manifest.engines?.node ?? '未声明'}）`)
step(`体积: dsh=${megabytes(directorySizeBytes(dshRoot))} MB, node=${megabytes(directorySizeBytes(nodeRoot))} MB`)
step(`嵌套仍成立: ${existsSync(appBoot) ? 'yes' : 'no'}`)
step(`安装包内落点: ${dshEntryRelative()} · ${stagedNodeBinaryRelative(platform)}`)
step('完成（未打包、未签名）')
