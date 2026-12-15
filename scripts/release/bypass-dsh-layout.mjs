/**
 * Owner: scripts/release。旁路（内嵌 DSH）打进安装包后的布局与取 Node 的判据——**纯函数，无副作用**。
 *
 * 为什么单独一个模块：`stage-bypass-dsh.mjs` 一被 import 就会真装包，「布局对不对」这种判据不能
 * 挂在它身上。这里只回答四个问题，全部能被用例钉住：
 *  1. 安装包里它落在哪（`<resources>/dsh`、`<resources>/node/bin/node`）——必须与
 *     `platform/desktop/main/bypassEmbed/bypassEmbedConfig.ts` 算出来的路径一致；
 *  2. 要取哪一份官方 Node 发行版（文件名、URL、压缩包里那两个成员）；
 *  3. 哈希清单怎么读（缺条目 = 失败，不是「跳过」）；
 *  4. 取到的 Node 是否满足 dsh 自己声明的 engines（`^24.22.3 || >=26.13.1` 这类区间）。
 *
 * 权威：`docs-private/iterations/r49-embedded-agent-runtime/09-embed-dsh-web.md` §2.0/§2.1。
 */

/** staging 根，相对仓库根。`electron-builder.yml` 的 `from:` 与 dist 脚本的 `--dest` 都指它。 */
export const BYPASS_STAGE_DIR = 'build/bypass-dsh'
export const DSH_STAGE_SUBDIR = 'dsh'
export const NODE_STAGE_SUBDIR = 'node'

/**
 * 随包 dsh 的版本。**钉死，不用 `latest`**（设计稿 §2.1「版本：钉精确版本，随应用发版，不自动升级」）。
 * 理由：同一个 tag 两次构建必须装同一版——`latest` 会在上游发新版那天静默换掉安装包内容，
 * 而产物里看不出来。升级这是一个明确的改动：改这里 + 跑一遍 `pnpm stage:bypass-dsh`。
 */
export const DSH_PINNED_VERSION = '0.3.0-rc.2'

const EXACT_VERSION_SHAPE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u

/**
 * 决定这次要装哪一版：不给就用钉住的那一版；给了就必须是精确版本。
 * `latest` / `^0.3.0` / `main` 这类都要抛——它们让「同一 tag 同一版」不再成立。
 */
export function resolveDshVersion(requested) {
  const version = (requested ?? DSH_PINNED_VERSION).trim()
  if (!EXACT_VERSION_SHAPE.test(version)) {
    throw new Error(
      `dsh 版本必须是精确版本（拿到 "${version}"）：latest、区间、分支都会让同一个 tag 两次构建装成两版`
    )
  }
  return version
}

/**
 * 随包 Node 的版本。**钉死，不跟 `node -v`**：日志里那台机器的 node 是 22，跑不动 dsh；
 * 而 24 的补丁版本一变，打出来的包内容就会变——发版产物必须可复现。
 * 下限不是这里拍的：真正放行的是 dsh 自己 package.json 里的 engines（见 `satisfiesEngine`）。
 */
export const NODE_RUNTIME_VERSION = '24.24.0'

/**
 * Windows 的可执行文件必须带 `.exe`：`spawn('…/bin/node')` 找不到 `node.exe`，
 * `existsSync('…/bin/node')` 同样找不到。两处（这里与 bypassEmbedConfig）按平台取名字。
 */
export function nodeExecutableName(platform) {
  return platform === 'win32' ? 'node.exe' : 'node'
}

/** 相对 staging 根：随包 Node 的可执行文件。 */
export function stagedNodeBinaryRelative(platform) {
  return `${NODE_STAGE_SUBDIR}/bin/${nodeExecutableName(platform)}`
}

/** 相对 staging 根 / 相对 `<resources>`：dsh 的入口（npm 布局）。 */
export function dshEntryRelative() {
  return `${DSH_STAGE_SUBDIR}/node_modules/@deepseek-ai/dsh/lib/bin.js`
}

/**
 * 相对 staging 根：嵌套依赖的最低证据。依赖被扁平化时这个路径不存在（实测会报
 * `Cannot find package …/dsh/node_modules/@deepseek-ai/dsh-app-boot`）。
 */
export function dshAppBootRelative() {
  return `${DSH_STAGE_SUBDIR}/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-app-boot`
}

// ── 官方 Node 发行版 ─────────────────────────────────────────────────────────

/** nodejs.org 的 OS 命名与 Node 的 `process.platform` 不是一套：win32 → win。 */
export function nodeDistOs(platform) {
  switch (platform) {
    case 'darwin':
      return 'darwin'
    case 'linux':
      return 'linux'
    case 'win32':
      return 'win'
    default:
      throw new Error(`取 Node 发行版：不支持的平台 ${platform}`)
  }
}

function normalizeVersion(version) {
  const text = String(version).trim()
  return text.startsWith('v') ? text.slice(1) : text
}

/** `node-v24.24.0-darwin-arm64.tar.gz` / `node-v24.24.0-win-x64.zip`。 */
export function nodeArchiveFile({ version, platform, arch }) {
  const extension = platform === 'win32' ? 'zip' : 'tar.gz'
  return `node-v${normalizeVersion(version)}-${nodeDistOs(platform)}-${arch}.${extension}`
}

/** 压缩包内的顶层目录名（= 文件名去掉扩展名）。 */
export function nodeArchiveRoot({ version, platform, arch }) {
  return nodeArchiveFile({ version, platform, arch }).replace(/\.(?:tar\.gz|zip)$/u, '')
}

/**
 * 压缩包里要留下的两个成员：可执行文件 + LICENSE。
 * 许可必须随分发（与 ds-bot 那条同一条理由），所以只留二进制不留许可是不合格的产物。
 */
export function nodeArchiveMembers(fields) {
  const root = nodeArchiveRoot(fields)
  return {
    binary: fields.platform === 'win32' ? `${root}/node.exe` : `${root}/bin/node`,
    license: `${root}/LICENSE`
  }
}

export function nodeDistBaseUrl(version) {
  return `https://nodejs.org/dist/v${normalizeVersion(version)}`
}

export function nodeArchiveUrl(fields) {
  return `${nodeDistBaseUrl(fields.version)}/${nodeArchiveFile(fields)}`
}

export function nodeShasumsUrl(fields) {
  return `${nodeDistBaseUrl(fields.version)}/SHASUMS256.txt`
}

/**
 * `SHASUMS256.txt` 的每一行是 `<sha256>  <文件名>`（两个空格）。返回 文件名 → 小写哈希。
 * 注释行与空行跳过；同一条目出现两次且不一致 = 清单坏了，直接失败（不取第一条了事）。
 */
export function parseShasums(text) {
  const entries = new Map()
  for (const raw of String(text).split(/\r?\n/u)) {
    const line = raw.trim()
    if (line.length === 0 || line.startsWith('#')) continue
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/u.exec(line)
    if (match === null) continue
    const [, hash, name] = match
    const fileName = name.trim()
    const previous = entries.get(fileName)
    if (previous !== undefined && previous !== hash.toLowerCase()) {
      throw new Error(`SHA-256 清单里 ${fileName} 有两个不同的哈希`)
    }
    entries.set(fileName, hash.toLowerCase())
  }
  return entries
}

/** 取某个文件的期望哈希；**清单里没有它就是不通过**（不是「跳过校验」）。 */
export function expectedDigest(shasumsText, fileName) {
  const digest = parseShasums(shasumsText).get(fileName)
  if (digest === undefined) {
    throw new Error(`SHA-256 清单里没有 ${fileName}：拒绝在无校验的情况下用这份压缩包`)
  }
  return digest
}

// ── Node 版本与 engines ─────────────────────────────────────────────────────

const VERSION_SHAPE = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/u
// `^24.22.3` / `>=26.13.1` / `>=24.9`：补丁号可以省，省了按 0 算。
const ENGINE_SHAPE = /^(\^|>=|>|=)?\s*(\d+)\.(\d+)(?:\.(\d+))?$/u

/** `v24.24.0` / `24.24.0` / `24.24.0-nightly…` → `{ major, minor, patch }`；认不出就 null。 */
export function parseNodeVersion(text) {
  const match = VERSION_SHAPE.exec(String(text).trim())
  if (match === null) return null
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) }
}

export function compareVersions(a, b) {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch
}

/**
 * dsh 的 engines 只用这三种写法（`^24.22.3 || >=26.13.1`）。**认不出的写法要抛**：
 * 上游换了区间表达方式时，宁可让打包红一次，也不要猜着放行一个跑不起来的 Node。
 */
export function satisfiesEngine(range, version) {
  const alternatives = String(range)
    .split('||')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
  if (alternatives.length === 0) return false
  for (const alternative of alternatives) {
    const match = ENGINE_SHAPE.exec(alternative)
    if (match === null) {
      throw new Error(`无法判定的 engines 区间：${alternative}（写法变了就改 satisfiesEngine，别猜）`)
    }
    const [, operator, major, minor, patch] = match
    const floor = { major: Number(major), minor: Number(minor), patch: Number(patch ?? 0) }
    const order = compareVersions(version, floor)
    if (operator === '^') {
      // 只处理 major > 0 的常见区间：>= floor 且同一 major。
      if (order >= 0 && version.major === floor.major) return true
    } else if (operator === '>=') {
      if (order >= 0) return true
    } else if (operator === '>') {
      if (order > 0) return true
    } else if (order === 0) {
      return true
    }
  }
  return false
}
