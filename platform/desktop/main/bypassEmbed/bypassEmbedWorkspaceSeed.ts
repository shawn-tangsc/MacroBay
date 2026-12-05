/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 让旁路**第一次**打开就显示 `macrobay-workspace`。
 *
 * ## 为什么不能只靠「起进程前改名」
 *
 * 改名那套（`ensureDefaultWorkspaceTitle`）读的是 `<DSH_HOME>/storages/workspace.json`。
 * 但首启时那份存档还不存在——它是浏览器端第一次 `workspace/initializeDefault` 时才写出来的。
 * 于是第一次永远是它的自动名 `default-workspace`（界面上显示成本地化的「默认工作区」），
 * 第二次启动才会被改过来。每个新用户第一次看到的都是错的。
 *
 * ## 做法：首启前把整份存档种子写好
 *
 * 实测（临时 DSH_HOME + 真启动 + 无头浏览器）：
 *  - 存档里有工作区且 `global.initialized: true` ⇒ 它的 `initializeDefault` 判定「没有首次初始化的事」，
 *    直接采用我们的存档；
 *  - 存档结构取自它自己写出来的那一份（`unit.version: 2`），字段一个不多一个不少；
 *  - **路径必须用 realpath**：它把 `/tmp/x` 与 `/private/tmp/x` 当成两个目录，
 *    路径对不上就会把这一行丢掉（表现：界面显示「Choose workspace」）。这一点踩过一次。
 *
 * ## 四条硬约束
 *
 * 1. **文件存在就一个字节不写**：用户改过的名字、它自己建的工作区、坏存档、将来变了结构的存档，
 *    全都不碰。
 * 2. **种子只在「存档不存在」时写**，写完读回校验（能解析、版本与标题都对）。
 * 3. **写坏了要退回去**：读回校验失败就删掉我们刚写的那份，让它自己建——那只是名字不对，
 *    不会变成打不开。
 * 4. **失败不静默**：写不进去返回具名原因，调用方留日志；页面照常起。
 *
 * ## 结构变了怎么办
 *
 * `WORKSPACE_STORE_UNIT_VERSION` 是我们量过的那一版（2）。它将来改结构时，按平台自己的规矩会
 * 把旧版本原地迁移；真正要担心的是「新版本不再认这一版」，所以这条常量旁边写明：**改它之前先重新量一次**。
 * 另外有一条用例锁住「存档已存在（含坏档、含不认识的版本）时我们一个字节不写」。
 */

import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

/** 它那份存档的单元名与版本（量自 0.2.2-rc.5 真写出来的文件）。**改之前先重新量一次**。 */
export const WORKSPACE_STORE_UNIT_NAME = 'workspace'
export const WORKSPACE_STORE_UNIT_VERSION = 2

/** 它首启工作区的固定叶子目录名（`default-directory.ts` 的 `DEFAULT_WORKSPACE_DIRECTORY`）。 */
export const DEFAULT_WORKSPACE_LEAF = 'default-workspace'

/** 首启工作区目录：`<documentsDirectory>/deepseek-harness/default-workspace`。 */
export function defaultWorkspacePath(documentsDirectory: string): string {
  return join(documentsDirectory, 'deepseek-harness', DEFAULT_WORKSPACE_LEAF)
}

export function buildWorkspaceSeed(input: {
  /** 必须是它认的那条路径（realpath）。 */
  path: string
  title: string
  id?: string
  now?: () => Date
}): Record<string, unknown> {
  const id = input.id ?? randomUUID()
  const now = (input.now?.() ?? new Date()).toISOString()
  return {
    unit: { name: WORKSPACE_STORE_UNIT_NAME, version: WORKSPACE_STORE_UNIT_VERSION },
    global: {
      initialized: true,
      workspaceIds: [id],
      archivedSessionIds: [],
      pinnedSessionIds: [],
      defaultWorkspaceId: id
    },
    tables: {
      workspaces: {
        [id]: {
          path: input.path,
          title: input.title,
          sessionIds: [],
          createdAt: now,
          updatedAt: now
        }
      }
    }
  }
}

export type WorkspaceSeedResult = 'written' | 'skipped: exists' | `skipped: ${string}` | `failed: ${string}`

/**
 * 首启前写种子存档。**存档已存在就什么都不做**（那是用户的，或者它自己建的）。
 *
 * @param workspaceDirectory 观潮给它的 documentsDirectory（`<root>/workspace`）。
 */
export function ensureWorkspaceSeed(input: {
  dshHome: string
  workspaceDirectory: string
  title: string
}): WorkspaceSeedResult {
  const storeFile = join(input.dshHome, 'storages', 'workspace.json')
  try {
    if (existsSync(storeFile)) return 'skipped: exists'
  } catch (error) {
    return `failed: stat ${error instanceof Error ? error.message : String(error)}`
  }
  if (input.title.trim().length === 0) return 'skipped: empty-title'

  const directory = defaultWorkspacePath(input.workspaceDirectory)
  let canonical: string
  try {
    mkdirSync(directory, { recursive: true })
    // 它按 realpath 比对目录（实测）：种子里写 `/tmp/...` 会被当成另一个工作区丢掉。
    canonical = realpathSync(directory)
  } catch (error) {
    return `failed: directory ${error instanceof Error ? error.message : String(error)}`
  }

  const seed = buildWorkspaceSeed({ path: canonical, title: input.title })
  const text = JSON.stringify(seed, null, 2)
  const temp = `${storeFile}.seed-${process.pid}.tmp`
  try {
    mkdirSync(join(input.dshHome, 'storages'), { recursive: true })
    // 原子落盘：先写临时文件再改名，半截文件不会被它读到。
    writeFileSync(temp, text, 'utf8')
    renameSync(temp, storeFile)
  } catch (error) {
    try { rmSync(temp, { force: true }) } catch { /* 临时文件删不掉不影响结果 */ }
    return `failed: write ${error instanceof Error ? error.message : String(error)}`
  }

  // 读回校验：解析得开、单元版本对、标题与路径就是我们要的那份。不合格就撤掉，让它自己建。
  try {
    const readBack = JSON.parse(readFileSync(storeFile, 'utf8')) as {
      unit?: { name?: unknown; version?: unknown }
      tables?: { workspaces?: Record<string, { title?: unknown; path?: unknown }> }
    }
    const rows = Object.values(readBack.tables?.workspaces ?? {})
    const ok = readBack.unit?.name === WORKSPACE_STORE_UNIT_NAME
      && readBack.unit?.version === WORKSPACE_STORE_UNIT_VERSION
      && rows.length === 1
      && rows[0]?.title === input.title
      && rows[0]?.path === canonical
    if (!ok) {
      rmSync(storeFile, { force: true })
      return 'failed: read-back mismatch'
    }
    return 'written'
  } catch (error) {
    try { rmSync(storeFile, { force: true }) } catch { /* 留给它自己建 */ }
    return `failed: read-back ${error instanceof Error ? error.message : String(error)}`
  }
}
