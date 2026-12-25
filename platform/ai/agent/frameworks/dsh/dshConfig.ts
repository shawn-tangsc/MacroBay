import { existsSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

/**
 * Owner: platform/ai/agent/frameworks/dsh。权威：`docs-private/iterations/r49-embedded-agent-runtime/09-embed-dsh-web.md` §2.1。
 *
 * 「旁路」= 把 DSH 自己的 web 界面嵌进观潮的一个页面。本模块只管**怎么起、怎么停、怎么判失败**，
 * 不碰观潮现有 AI 代码，也不写账本。
 *
 * 两条路径只差一个配置项（设计稿的硬要求：换一条路径不改任何代码）：
 *  - 开发期：用本机已装那份 DSH 的**它自己的启动器**（`runtime/cli/bin/dsh`）。它用自家 Electron 跑自家
 *    app.asar，天然过它自己的指纹校验，也不需要先把 428 MB 解包出来。
 *  - 打包后：`<resources>/node` + `<resources>/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js`（npm 布局）。
 *    注意**不能用观潮自己的 Electron**：实测被指纹白名单拒绝（只认 43.0.0/44.0.0/44.7.0/45.0.0-alpha.6）。
 */

export type DshLaunch = {
  /** 一个便于报错时点名的标签，不是可执行文件路径。 */
  label: string
  command: string
  /** 放在用户参数之前的固定参数（启动器自己的参数）。 */
  argsPrefix: readonly string[]
}

/** 走它自己的启动器时，参数就是这一串；`--port 0` 由系统分配，绝不写死端口。 */
export const DSH_APP_ARGS = Object.freeze([
  '--profile',
  'web',
  '--host',
  '127.0.0.1',
  '--port',
  '0',
  '--no-open'
])

export type DshConfig = {
  launch: DshLaunch
  /** 旁路的私有根：HOME / DSH_HOME 都必须在它下面（启动前断言，绝不碰 ~/.dsh）。 */
  root: string
  /** 起进程到打印地址的上限。DSH web 冷启动要几秒，但超过这个数就是坏了。 */
  startTimeoutMs: number
  /**
   * 它的「默认工作区」父目录。默认工作区由它的 `workspaceController.initializeDefault` 建在
   * `<Documents>/deepseek-harness/default-workspace`，`Documents` 可用配置项 `documentsDirectory` 覆盖。
   * 我们把这一项指到旁路私有根下：**既不写用户的 Documents，也绝不可能指向用户的代码仓库**。
   */
  workspaceDirectory: string
  /** 观潮主进程 AppLog 的活动文件（工具收窄插件把 applied/failed 一行也写到这里，便于真机核对）。 */
  appLogFile?: string
}

const DEV_DSH_APP = '/Applications/DeepSeek Harness.app'
const DEV_DSH_LAUNCHER = join(DEV_DSH_APP, 'Contents/Resources/runtime/cli/bin/dsh')

/**
 * 安装包里 DSH 运行时都在这一个容器目录下（`<resources>/dsh/dsh`、`<resources>/dsh/node`，
 * 与 ds-bot 的 `dsh/ds-bot` 同一个根）。
 *
 * 容器里必须再套一层 `dsh/`：`electron-builder` 的 extraResources 拷贝会用 app-builder-lib 的
 * `createFilter`，它会把**来源根目录正下方**的 `node_modules` 整棵丢掉
 * （`if (relative === "node_modules") return false`，源码在 app-builder-lib/out/util/filter.js）。
 * 所以 `node_modules` 必须放在 `dsh/` 下一层：一条 extraResources 搬整个 staging 目录到 `dsh/`，
 * dsh 与 node 就在它下面。0.5.0 的 ds-bot 就是这么红的（包里只剩 package.json）。
 */
export const DSH_RESOURCES_DIR = join('dsh')

/** 打包后 dsh 的入口（相对 resources）：npm 布局。 */
export const BUNDLED_DSH_ENTRY_RELATIVE = join(
  DSH_RESOURCES_DIR,
  'dsh',
  'node_modules',
  '@deepseek-ai',
  'dsh',
  'lib',
  'bin.js'
)

/** 打包后随包 Node 的可执行文件（相对 resources）。Windows 必须带 `.exe`。 */
export function bundledNodeRelative(platform: NodeJS.Platform): string {
  return join(DSH_RESOURCES_DIR, 'node', 'bin', platform === 'win32' ? 'node.exe' : 'node')
}

export function resolveDshConfig(input: {
  userDataDir: string
  isPackaged: boolean
  resourcesPath: string
  /** 默认 `process.platform`。打包守卫用例显式传，好让两个目标平台的落点在同一个位置核。 */
  platform?: NodeJS.Platform
  env?: Readonly<Record<string, string | undefined>>
}): DshConfig {
  const env = input.env ?? process.env
  const root = join(input.userDataDir, 'agents', 'dsh')
  return {
    launch: resolveLaunch({ ...input, platform: input.platform ?? process.platform }, env),
    root,
    startTimeoutMs: 30_000,
    workspaceDirectory: join(root, 'workspace'),
    appLogFile: join(input.userDataDir, 'logs', 'app.log')
  }
}

function resolveLaunch(
  input: { isPackaged: boolean; resourcesPath: string; platform: NodeJS.Platform },
  env: Readonly<Record<string, string | undefined>>
): DshLaunch {
  // 开发期的显式覆盖：只为一件事——把起点指到另一个解包目录做对比试验，不必改代码。
  const override = env.MACROBAY_BYPASS_EMBED_COMMAND
  if (override !== undefined && override.length > 0) {
    const args = env.MACROBAY_BYPASS_EMBED_ARGS?.split(' ').filter((part) => part.length > 0) ?? []
    return { label: 'env override', command: override, argsPrefix: args }
  }

  if (input.isPackaged) {
    return {
      label: 'bundled dsh',
      // 打包后必须带普通 Node（按 dsh 自己 engines 取，实测 0.3.x 要 `^24.22.3 || >=26.13.1`），
      // 不能用 Electron 当 Node：见文件头。
      // Windows 的落点必须是 `node.exe`：spawn 一个没有扩展名的文件找不到它，`existsSync` 同样找不到。
      // 打包侧（electron-builder.yml 的 extraResources 与 staging 脚本）按同一个名字放，
      // `scripts/release/dsh-packaging.test.mjs` 钉住这条对应关系。
      command: join(input.resourcesPath, bundledNodeRelative(input.platform)),
      argsPrefix: [join(input.resourcesPath, BUNDLED_DSH_ENTRY_RELATIVE)]
    }
  }

  return { label: 'installed dsh launcher', command: DEV_DSH_LAUNCHER, argsPrefix: [] }
}

/**
 * 启动前断言三个目录都在旁路根下。
 *
 * 为什么必须断言：这两个变量一旦漏设/写错，DSH 会落回 `~/.dsh`——那是用户正在用的那份，
 * 写进去等于两套进程共用一个 profile（S0 那次就出现过一次漏设，把 `profiles/headless` 建到了真实家目录）。
 */
export function assertIsolatedHome(root: string, resolved: { home: string; dshHome: string }): void {
  for (const [name, value] of [['HOME', resolved.home], ['DSH_HOME', resolved.dshHome]] as const) {
    /**
     * 判据：同一个目录，或它的子孙。**必须用 path.relative 而不是字符串前缀比较**
     * （2026-12-15 Windows CI）：Windows 的 `join()` 产出反斜杠，`startsWith('${root}/')` 永远不成立，
     * 于是每一次启动都被这条自己人拦下——判据本意没变，只是比较方式不能只认 `/`。
     * `relative` 按平台的分隔符算；跨盘符时它直接回绝对路径，`isAbsolute` 能识别。
     */
    const rel = relative(resolve(root), resolve(value))
    const inside = rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
    if (!inside) {
      throw new Error(`dsh-home-escapes-root: ${name}=${value} 不在 ${root} 下`)
    }
  }
}

export function dshHomes(root: string): { home: string; dshHome: string } {
  return { home: join(root, 'home'), dshHome: join(root, 'dsh-home') }
}

/** 打包后那条路径必须先存在；缺了就是打包漏了东西，宁可起不来并说清原因，也不要一个 ENOENT。 */
export function preconditionFailure(launch: DshLaunch): string | null {
  if (launch.label === 'env override') return null
  return existsSync(launch.command) ? null : `launch-missing: ${launch.command}`
}
