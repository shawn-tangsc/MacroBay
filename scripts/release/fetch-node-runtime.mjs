#!/usr/bin/env node
/**
 * Owner: scripts/release。取一份 nodejs.org 的**官方发行版** Node，校验 SHA-256，只留可执行文件与 LICENSE。
 *
 * 为什么不能「拿跑脚本的这个 node」了事：
 *  - 开发机/runner 上是 node 22，而 dsh 的 engines 是 `^24.22.3 || >=26.13.1`（2026-12-15 实测）；
 *  - 观潮自己的 Electron 里的 node 被它的指纹白名单拒掉（09 文档 §2.0 ①）。
 * 所以随包带的是「官方 Node 的 bin/node」，由发版脚本按目标平台/架构取，版本钉在
 * `bypass-dsh-layout.mjs` 的 `NODE_RUNTIME_VERSION`，每个平台打出来的包只差架构。
 *
 * 用 `curl` 下载而不是 Node 的 fetch：curl 认 `HTTPS_PROXY`/`https_proxy`（CI 与内网都是这么出去的），
 * `fetch` 默认不认。压缩包与清单都从 nodejs.org 取，清单里的哈希是这道门唯一的判据。
 *
 * 用法（直接跑只为核对，不会写进仓库）：
 *   node scripts/release/fetch-node-runtime.mjs --dest build/bypass-dsh/node [--version 24.24.0] [--platform darwin] [--arch arm64]
 * 退出码：0 成功；1 下载/校验/解压/版本任一步不通过（点名是哪一步）。
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { commandPlan, executableMode } from './platform-command.mjs'
import {
  NODE_RUNTIME_VERSION,
  expectedDigest,
  nodeArchiveFile,
  nodeArchiveMembers,
  nodeArchiveRoot,
  nodeArchiveUrl,
  nodeExecutableName,
  nodeShasumsUrl,
  parseNodeVersion,
  satisfiesEngine
} from './bypass-dsh-layout.mjs'

/** 文件的 SHA-256（小写十六进制）。 */
export function digestFile(path) {
  const hash = createHash('sha256')
  hash.update(readFileSync(path))
  return hash.digest('hex')
}

/**
 * 校验压缩包：哈希不符 / 清单里没有这一条，都抛错。
 * 不返回布尔：调用方唯一正确的反应是停下来，不是「换一个继续」。
 */
export function verifyArchive({ archive, fileName, shasumsText }) {
  const expected = expectedDigest(shasumsText, fileName)
  const actual = digestFile(archive)
  if (actual !== expected) {
    throw new Error(`SHA-256 不符：${fileName}\n  期望 ${expected}\n  实际 ${actual}`)
  }
  return actual
}

function download(url, target) {
  // Windows 10 1803+ / Server 2019+ 自带 curl.exe（System32），不经 shell（参数里的路径不被 cmd 再解析）。
  const curl = commandPlan('curl', ['-fsSL', '--retry', '3', '--retry-connrefused', '--max-time', '900', '-o', target, url])
  execFileSync(curl.command, curl.args, { stdio: ['ignore', 'ignore', 'inherit'], shell: curl.shell })
  if (!existsSync(target) || statSync(target).size === 0) throw new Error(`下载失败（空文件）：${url}`)
}

/** `tar -xf` 同时认 .tar.gz 与 .zip（macOS/Linux 的 tar 与 Windows 自带的 bsdtar 都是如此）。 */
function extract(archive, into) {
  try {
    // Windows 的 System32/tar.exe（bsdtar）同时认 .zip 与 .tar.gz；macOS 的 bsdtar 同理。
    const tar = commandPlan('tar', ['-xf', archive, '-C', into])
    execFileSync(tar.command, tar.args, { stdio: ['ignore', 'ignore', 'inherit'], shell: tar.shell })
  } catch (error) {
    throw new Error(`解压失败（需要 tar 能读 ${archive}）：${String(error)}`)
  }
}

/**
 * 把官方 Node 放进 `<dest>/bin/node[.exe]`，许可随包放 `<dest>/LICENSE`，然后**真跑一次** `-v`
 * 证明这份二进制在目标平台上能执行（复制过来但跑不起来，是打包最常见的半成品）。
 */
export function ensureNodeRuntime({
  dest,
  version = NODE_RUNTIME_VERSION,
  platform = process.platform,
  arch = process.arch,
  log = () => {}
}) {
  const fields = { version, platform, arch }
  const fileName = nodeArchiveFile(fields)
  const members = nodeArchiveMembers(fields)
  const work = mkdtempSync(join(tmpdir(), 'mb-node-runtime-'))
  try {
    const archive = join(work, fileName)
    log(`下载 ${nodeArchiveUrl(fields)}`)
    download(nodeArchiveUrl(fields), archive)
    const shasumsPath = join(work, 'SHASUMS256.txt')
    log(`下载 ${nodeShasumsUrl(fields)}`)
    download(nodeShasumsUrl(fields), shasumsPath)
    const digest = verifyArchive({ archive, fileName, shasumsText: readFileSync(shasumsPath, 'utf8') })
    log(`SHA-256 通过：${digest.slice(0, 16)}…`)

    log(`解压 ${fileName}`)
    extract(archive, work)
    const archiveRoot = join(work, nodeArchiveRoot(fields))
    const binarySource = join(work, members.binary)
    const licenseSource = join(work, members.license)
    for (const [label, path] of [['可执行文件', binarySource], ['LICENSE', licenseSource]]) {
      if (!existsSync(path)) throw new Error(`压缩包里没有${label}：${path}`)
    }

    const binDir = join(dest, 'bin')
    mkdirSync(binDir, { recursive: true })
    const binaryTarget = join(binDir, nodeExecutableName(platform))
    copyFileSync(binarySource, binaryTarget)
    // chmod 只在 POSIX 有意义；Windows 跳过（node.exe 的可执行位由扩展名决定）。
    const mode = executableMode()
    if (mode !== null) chmodSync(binaryTarget, mode)
    copyFileSync(licenseSource, join(dest, 'LICENSE'))
    log(`已放好：${binaryTarget}（随包 LICENSE 一并）`)

    // Windows 上 binaryTarget 是 node.exe，execFileSync 可直接执行（不走 shell）。
    const reported = execFileSync(binaryTarget, ['-v'], { encoding: 'utf8' }).trim()
    const parsed = parseNodeVersion(reported)
    if (parsed === null) throw new Error(`随包 Node 报不出可识别的版本：${reported}`)
    // 真判据来自 dsh 的 engines，由调用方（stage 脚本）拿到 dsh 的 package.json 后再核一次；
    // 这里只核「这份二进制与它声称的版本一致」。
    if (parsed.major !== parseNodeVersion(version).major) {
      throw new Error(`随包 Node 版本与请求不符：要 ${version}，拿到 ${reported}`)
    }
    log(`随包 Node 可执行：${reported}`)
    return { binary: binaryTarget, license: join(dest, 'LICENSE'), version: reported, digest }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** 供调用方核「这份 Node 跑得动这个版本的 dsh」。 */
export function nodeFitsEngine(nodeVersion, enginesRange) {
  const parsed = parseNodeVersion(nodeVersion)
  if (parsed === null) return false
  return satisfiesEngine(enginesRange, parsed)
}

const entry = process.argv[1] === undefined ? '' : resolve(process.argv[1])
if (entry === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const readFlag = (name) => {
    const index = args.indexOf(`--${name}`)
    return index >= 0 ? args[index + 1] : undefined
  }
  const dest = readFlag('dest')
  if (dest === undefined) {
    console.error('fetch-node-runtime: 缺 --dest <dir>')
    process.exit(1)
  }
  try {
    ensureNodeRuntime({
      dest: resolve(dest),
      version: readFlag('version') ?? NODE_RUNTIME_VERSION,
      platform: readFlag('platform') ?? process.platform,
      arch: readFlag('arch') ?? process.arch,
      log: (line) => console.log(`fetch-node-runtime: ${line}`)
    })
  } catch (error) {
    console.error(`fetch-node-runtime: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
