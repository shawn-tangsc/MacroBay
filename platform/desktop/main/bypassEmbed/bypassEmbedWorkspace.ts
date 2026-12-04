/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 旁路那份「它的数据」的两个预置动作（用户 2026-12-04：不想自己动手改名、也不想它写用户的 Documents）：
 *
 * 1. **工作区标题**：把 `default-workspace` 改成 `Tide`。
 *    - 存哪：`<DSH_HOME>/storages/workspace.json`（JSON，不是 SQLite）。实测真实文件形状：
 *      `tables.workspaces[<id>] = { path, title, sessionIds, createdAt, updatedAt }`，
 *      `global.defaultWorkspaceId` 指向默认那条。
 *    - 何时改：**它没在跑的时候**（起进程之前调用），避免和它的写入抢。
 *    - 幂等：已经是 `Tide` 就不写（判据是标题逐字相等），第二次启动不产生任何写入。
 *    - 安全：先备份（`.before-tide.bak`），写临时文件 + rename 原子替换，写完**读回校验**；
 *      解析不了就一个字节都不写（宁可保持默认名，也不把它的存档弄坏）。
 *
 * 2. **默认工作区目录**：把 `workspace-controller.documentsDirectory` 写进它自己的 profile 覆盖层
 *    `<DSH_HOME>/profiles/web/cordis.patch.yml`。
 *    - 为什么不是 `--patch` 参数：实测**安装版 CLI 不认 `--patch`**（`error: unknown option '--patch'`），
 *      只有 npm 版认；而 dev 期我们用的正是安装版。所以改走 profile 覆盖层——两个启动器都吃这一层。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** 用户 2026-12-04 定：工作区默认叫 Tide（不用中文，短、和观潮对得上）。 */
export const BYPASS_WORKSPACE_TITLE = 'Tide'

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
 * 把默认工作区的标题改成 `Tide`。**只在它没运行时调用。**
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
    writeFileSync(`${storePath}.before-tide.bak`, raw, 'utf8')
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
