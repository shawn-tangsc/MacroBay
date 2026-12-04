/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 旁路那份「它的数据」的两个预置动作（用户 2026-12-04：不想自己动手改名、也不想它写用户的 Documents）：
 *
 * 1. **工作区标题**：把 `default-workspace` 改成 `macrobay-workspace`（唯一常量见下）。
 *    - 存哪：`<DSH_HOME>/storages/workspace.json`（JSON，不是 SQLite）。实测真实文件形状：
 *      `tables.workspaces[<id>] = { path, title, sessionIds, createdAt, updatedAt }`，
 *      `global.defaultWorkspaceId` 指向默认那条。
 *    - 何时改：**它没在跑的时候**（起进程之前调用），避免和它的写入抢。
 *    - 幂等：已经是 目标名就不写（判据是标题逐字相等），第二次启动不产生任何写入。
 *    - 安全：先备份（`.before-rename.bak`），写临时文件 + rename 原子替换，写完**读回校验**；
 *      解析不了就一个字节都不写（宁可保持默认名，也不把它的存档弄坏）。
 *
 * 2. **默认工作区目录**：把 `workspace-controller.documentsDirectory` 写进它自己的 profile 覆盖层
 *    `<DSH_HOME>/profiles/web/cordis.patch.yml`。
 *    - 为什么不是 `--patch` 参数：实测**安装版 CLI 不认 `--patch`**（`error: unknown option '--patch'`），
 *      只有 npm 版认；而 dev 期我们用的正是安装版。所以改走 profile 覆盖层。
 *    - **这一层在安装版启动器下确实被读**（2026-12-04 实测判据）：故意写类型非法值
 *      `documentsDirectory: 123` 时，安装版日志出现
 *      `dsh: warning: 1 entry did not activate` +
 *      `workspace-controller (@deepseek-ai/dsh-api-workspace-controller): ValidationError: invalid config`
 *      `at …/profiles/web/#workspace-controller`；换成合法值后 0 警告、正常打印地址。
 *      ——即「层被读、id 与字段名都对」已证；剩下「重启后工作区目录确实落在这里」属**待真机验**
 *      （首次创建工作区由它的前端调用，headless 触发不了）。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * 工作区默认名。用户 2026-12-04 定死：`macrobay-workspace`（就用产品自己的名字，不再问）。
 * **全仓只有这一个常量**——以后改名只改这一处。
 */
export const BYPASS_WORKSPACE_TITLE = 'macrobay-workspace'

/** 它的自动标题。只有等于这个值时界面才显示「默认工作区」。 */
export const DEFAULT_WORKSPACE_TITLE = 'default-workspace'

export type WorkspaceTitleResult =
  | 'renamed'
  | 'already'
  | 'no-store'
  | 'no-default-workspace'
  | `failed: ${string}`

type WorkspaceStore = {
  global?: { defaultWorkspaceId?: string; workspaceIds?: string[] }
  tables?: { workspaces?: Record<string, { title?: string; updatedAt?: string }> }
}

export function workspaceStorePath(dshHome: string): string {
  return join(dshHome, 'storages', 'workspace.json')
}

/**
 * 把默认工作区的标题改成 `BYPASS_WORKSPACE_TITLE`。**只在它没运行时调用。**
 *
 * 返回具名结果：调用方据此决定是「静默跳过」（已经是 / 还没建）还是「留一条日志」（真失败）。
 */
export function ensureDefaultWorkspaceTitle(input: {
  dshHome: string
  now?: () => Date
  title?: string
}): WorkspaceTitleResult {
  const title = input.title ?? BYPASS_WORKSPACE_TITLE
  const storePath = workspaceStorePath(input.dshHome)
  if (!existsSync(storePath)) return 'no-store'

  let raw: string
  try {
    raw = readFileSync(storePath, 'utf8')
  } catch (error) {
    return `failed: read ${error instanceof Error ? error.message : String(error)}`
  }

  let store: WorkspaceStore
  try {
    store = JSON.parse(raw) as WorkspaceStore
  } catch (error) {
    // 解析不了就一个字节都不写：这是我们看不懂的存档，写坏了比留着默认名严重得多。
    return `failed: parse ${error instanceof Error ? error.message : String(error)}`
  }

  const workspaces = store.tables?.workspaces ?? {}
  const defaultId = store.global?.defaultWorkspaceId
  const target =
    (defaultId !== undefined ? workspaces[defaultId] : undefined) ??
    Object.values(workspaces).find((workspace) => workspace.title === DEFAULT_WORKSPACE_TITLE)

  if (target === undefined) return 'no-default-workspace'
  if (target.title === title) return 'already'

  const updated: WorkspaceStore = {
    ...store,
    tables: {
      ...store.tables,
      workspaces: {
        ...workspaces,
        ...Object.fromEntries(
          Object.entries(workspaces).map(([id, workspace]) => [
            id,
            workspace === target
              ? { ...workspace, title, updatedAt: (input.now?.() ?? new Date()).toISOString() }
              : workspace
          ])
        )
      }
    }
  }

  try {
    // 备份先落盘：真出事时用户手里还有原样那一份。
    writeFileSync(`${storePath}.before-rename.bak`, raw, 'utf8')
    const temporary = `${storePath}.tmp-${process.pid}`
    writeFileSync(temporary, JSON.stringify(updated, null, 4), 'utf8')
    renameSync(temporary, storePath)
  } catch (error) {
    return `failed: write ${error instanceof Error ? error.message : String(error)}`
  }

  // 读回校验：写完不算成功，读回来标题是目标值才算。
  try {
    const readBack = JSON.parse(readFileSync(storePath, 'utf8')) as WorkspaceStore
    const titles = Object.values(readBack.tables?.workspaces ?? {}).map((workspace) => workspace.title)
    return titles.includes(title) ? 'renamed' : 'failed: read-back mismatch'
  } catch (error) {
    return `failed: read-back ${error instanceof Error ? error.message : String(error)}`
  }
}

/**
 * 把 `documentsDirectory` 写进它自己的 profile 覆盖层。
 *
 * 这一层是「用户覆盖层」（它自己的 `cordis.yml` 注释也写着：改 `cordis.patch.yml`，不改 `cordis.yml`），
 * 我们只追加/替换 `workspace-controller` 那一条，别的条目原样保留。
 */
export function ensureProfileWorkspaceDirectory(input: {
  dshHome: string
  documentsDirectory: string
  profile?: string
}): 'written' | 'already' | `failed: ${string}` {
  const profile = input.profile ?? 'web'
  const file = join(input.dshHome, 'profiles', profile, 'cordis.patch.yml')
  const entry = ['- id: workspace-controller', '  config:', `    documentsDirectory: ${JSON.stringify(input.documentsDirectory)}`].join('\n')

  try {
    mkdirSync(dirname(file), { recursive: true })
    const existing = existsSync(file) ? readFileSync(file, 'utf8') : ''
    if (existing.includes(`documentsDirectory: ${JSON.stringify(input.documentsDirectory)}`)) return 'already'
    // 文件里可能是 `[]`（空的用户层）：先把它换成空串，再追加我们的条目，保持「一条数组」的形状。
    const base = existing.trim() === '[]' || existing.trim() === '' ? '' : `${existing.trimEnd()}\n`
    writeFileSync(file, `${base}${entry}\n`, 'utf8')
    return 'written'
  } catch (error) {
    return `failed: ${error instanceof Error ? error.message : String(error)}`
  }
}

/**
 * 残留进程的判据（2026-12-04 实测撞到）：观潮被强退时子进程会变成孤儿（ppid=1），
 * 只按「上次记录里的 pid」清理会漏——记录早被下一次启动覆盖了。
 * 所以再加一条更稳的判据：**命令行是 `--profile web`，且它打开着我们私有根下的文件**。
 * 两条同时成立才是我们的进程；别的窗口/用户自己开的 DSH 不会被误杀。
 */
export type BypassProcessSnapshot = {
  pid: number
  command: string
  /** 它当前打开着的文件路径（`lsof` 的 n 行）。 */
  openPaths: readonly string[]
}

export function isBypassOrphan(candidate: BypassProcessSnapshot, root: string): boolean {
  if (!candidate.command.includes('cli.js') || !candidate.command.includes('--profile web')) return false
  const normalizedRoot = root.endsWith('/') ? root.slice(0, -1) : root
  return candidate.openPaths.some((path) => path === normalizedRoot || path.startsWith(`${normalizedRoot}/`))
}

export function selectBypassOrphans(candidates: readonly BypassProcessSnapshot[], root: string): number[] {
  return candidates.filter((candidate) => isBypassOrphan(candidate, root)).map((candidate) => candidate.pid)
}
