/**
 * Owner: scripts/release。随包 DSH 升级入口的**纯函数**：改常量、校验精确版本、校验 Node 是否还够用。
 *
 * 为什么要有这个入口：升级随包 DSH 今天得手改 `bypass-dsh-layout.mjs` 的 `DSH_PINNED_VERSION`，
 * 再自己记得看 dsh 新声明的 `engines.node` 有没有超过随包 Node（v24.24.0）——漏了就是「装得进去、
 * 跑不起来」，而产物里看不出来。一条命令把版本钉进去、把这条判据核掉、再跑钉住它的两条用例。
 *
 * 副作用（写文件、跑用例）留在 `update-dsh-version.mjs`；这里只留可被用例钉住的判据。
 */
import { DSH_PINNED_VERSION, NODE_RUNTIME_VERSION, parseNodeVersion, satisfiesEngine } from './bypass-dsh-layout.mjs'

/** 钉住版本那一行在源码里的唯一形状。改写用整行替换，不做全局文本替换。 */
const PINNED_LINE = /^export const DSH_PINNED_VERSION = '([^']+)'$/mu

export function readPinnedDshVersion(source) {
  const match = PINNED_LINE.exec(String(source))
  if (match === null) throw new Error('bypass-dsh-layout.mjs 里找不到 `export const DSH_PINNED_VERSION = \'…\'` 这一行')
  return match[1]
}

/**
 * 把钉住的那一行换成新版本。**只允许命中一次**：命中两次说明文件里长出了第二个真源，
 * 那时候改哪一行都是猜。
 */
export function replacePinnedDshVersion(source, version) {
  const text = String(source)
  const matches = text.match(new RegExp(PINNED_LINE.source, 'gmu')) ?? []
  if (matches.length === 0) throw new Error('bypass-dsh-layout.mjs 里找不到 DSH_PINNED_VERSION 这一行，拒绝盲改')
  if (matches.length > 1) throw new Error(`DSH_PINNED_VERSION 出现了 ${matches.length} 次，版本真源必须只有一个`)
  return text.replace(PINNED_LINE, `export const DSH_PINNED_VERSION = '${version}'`)
}

/** 精确版本：`0.3.1` / `0.3.0-rc.2`；`latest`、区间、分支都不算。 */
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u

export function parseUpdateArgs(argv) {
  const args = [...argv]
  const readFlag = (name) => {
    const index = args.indexOf(`--${name}`)
    return index >= 0 ? args[index + 1] : undefined
  }
  const to = readFlag('to')
  if (to === undefined) throw new Error('缺 --to <精确版本>，例如：pnpm dsh:update --to 0.3.1')
  if (!EXACT_VERSION.test(to.trim())) {
    throw new Error(`--to 必须是精确版本（拿到 "${to}"）：latest / 区间 / 分支都会让同一个 tag 两次构建装成两版`)
  }
  const engines = readFlag('engines')
  return {
    to: to.trim(),
    // 离线或在内网里 `npm view` 够不着时，用 --engines 显式给出目标版本的 engines。
    engines: engines === undefined ? null : engines.trim(),
    dryRun: args.includes('--dry-run')
  }
}

/**
 * 随包 Node 够不够跑这个版本的 dsh。**不够要明确让人升 Node，不许静默通过**：
 * 这正是「Electron 内置 node 24.17 被它指纹白名单拒掉」那条教训的版本维版本。
 */
export function assertNodeAcceptsEngines(enginesRange, nodeVersion = NODE_RUNTIME_VERSION) {
  const parsed = parseNodeVersion(nodeVersion)
  if (parsed === null) throw new Error(`NODE_RUNTIME_VERSION 认不出来：${nodeVersion}`)
  let ok
  try {
    ok = satisfiesEngine(enginesRange, parsed)
  } catch (error) {
    throw new Error(
      `目标版本声明的 engines.node 是 "${enginesRange}"，现在的判定器不认识这种写法：` +
        `${error instanceof Error ? error.message : String(error)}。先改 satisfiesEngine，再来升级。`
    )
  }
  if (!ok) {
    throw new Error(
      `dsh 声明的 engines.node 是 "${enginesRange}"，随包 Node ${nodeVersion} 不满足。\n` +
        `  要升 Node：改 scripts/release/bypass-dsh-layout.mjs 的 NODE_RUNTIME_VERSION（fetch-node-runtime 会按它取官方发行版），\n` +
        `  再跑一次这条命令。**不要**把这条判据放宽——版本不满足时产物装得上、跑不起来。`
    )
  }
  return nodeVersion
}

/** 升级之后要跑的命令（打印给人看；不自动执行下载，网络这一步留给人决定）。 */
export function nextSteps({ version, platform = 'darwin', arch = 'arm64' }) {
  return [
    `pnpm stage:bypass-dsh:${platform}-${arch}   # 重新 stage（会从 npm 装 dsh@${version}、按该版本重建 node_modules）`,
    'pnpm build',
    `pnpm build:info ${platform} ${arch} --require-clean`,
    `ELECTRON_MIRROR=<镜像> pnpm exec electron-builder --mac dmg --${arch}   # 或直接用 pnpm dist:mac`,
    '装到干净机器上核：Resources/bypass-dsh/dsh/.../package.json 的 version 与 Resources/bypass-dsh/node/bin/node -v'
  ]
}

/** 当前钉住的版本，给 CLI 打日志用。 */
export { DSH_PINNED_VERSION, NODE_RUNTIME_VERSION }
