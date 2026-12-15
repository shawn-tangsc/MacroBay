/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 旁路 Bot 存档的读写：**名单映射**（我们自己的 `dsbot-roster.json`）、**已有 bot 名字**、
 * **会话目录是否存在**。从 `bypassEmbedDsBotRoster` 拆出来（那个文件到 500 行上限），逻辑未动。
 *
 * 三条仍是原来的口径：
 * - 映射存在我们自己的私有位置，不塞进它的 state.json；
 * - 读不到就返回空，不抛；
 * - 会话目录按 `sessions/<workspace>/<id>/` 判断（bot id 就是会话 id）。
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 名单 → 我们建出来的 bot id 的映射。
 *
 * 为什么必须有它：幂等如果按**显示名**比对，用户一改名（例如把 Chief 改成「小道童一卦」），
 * 下次启动按名字找不到 → 又建一个，花名册里就出现两个。bot id 才是稳定身份（它就是会话 id）。
 */
export type RosterMap = Record<string, string>

export function rosterMapPath(root: string): string {
  return join(root, 'dsbot-roster.json')
}

export function readRosterMap(root: string): RosterMap {
  try {
    const parsed = JSON.parse(readFileSync(rosterMapPath(root), 'utf8')) as { bots?: RosterMap }
    return parsed.bots ?? {}
  } catch {
    return {}
  }
}

/**
 * 整份文件（不只是 bots）：快照字段与**任何我们不认识的字段**都要原样留着。
 *
 * 2026-12-10：`writeRosterMap` 以前整份覆盖成 `{version, bots}`——加了快照之后，
 * 任何一次 bot id 变更都会把快照抹掉，第二天又变成「首启」再重置一遍。
 */
export type RosterFile = {
  version: 1
  bots: RosterMap
  /** 角色 id → 人设哈希（用来判「只改了一句话」）。 */
  appliedInstructions?: Record<string, string>
  /** 角色 id → 能力名数组（用来判「能力集合变了」）。 */
  appliedCapabilities?: Record<string, string[]>
  /** MCP 工具清单的整体指纹（用来判「加了工具」）。 */
  appliedToolCatalog?: string
  [key: string]: unknown
}

/** 读整份文件；读不到或形状不对就返回 null（由调用方决定「首启」还是报错）。 */
export function readRosterFile(root: string): RosterFile | null {
  try {
    const parsed = JSON.parse(readFileSync(rosterMapPath(root), 'utf8')) as Partial<RosterFile>
    if (parsed === null || typeof parsed !== 'object') return null
    const bots = parsed.bots
    if (bots === null || typeof bots !== 'object') return null
    return { ...parsed, version: 1, bots: bots as RosterMap }
  } catch {
    return null
  }
}

/** 写整份文件：**只覆盖我们认识的键，其余原样保留**。 */
export function writeRosterFile(root: string, file: RosterFile): void {
  mkdirSync(root, { recursive: true })
  writeFileSync(rosterMapPath(root), JSON.stringify({ ...file, version: 1 }, null, 2), 'utf8')
}

export function writeRosterMap(root: string, map: RosterMap): void {
  // 保留快照与未知字段：整份重置会让「下次启动该不该重置」永远判不出来。
  const existing = readRosterFile(root)
  writeRosterFile(root, { ...(existing ?? {}), version: 1, bots: map })
}

/** 读 bot 存档里已有的角色名字（幂等判断用）；读不到就当没有。 */
export function readBotNames(dshHome: string): string[] {
  try {
    const parsed = JSON.parse(readFileSync(join(dshHome, 'bot', 'state.json'), 'utf8')) as {
      bots?: Record<string, { name?: unknown }>
    }
    return Object.values(parsed.bots ?? {})
      .map((bot) => bot.name)
      .filter((name): name is string => typeof name === 'string')
  } catch {
    return []
  }
}

/**
 * 读共享能力库里已保存的技能（挂载幂等用：内容逐字相同就不重写）。
 * 只读 `kind` 与 `content` 两个字段；读不到就当空库，让调用方照常写一次。
 */
export function readCapabilityLibrary(dshHome: string): Record<string, { kind: string; content?: string }> {
  try {
    const parsed = JSON.parse(readFileSync(join(dshHome, 'bot', 'state.json'), 'utf8')) as {
      capabilities?: { items?: Record<string, { kind?: unknown; content?: unknown }> }
    }
    const items = parsed.capabilities?.items ?? {}
    const out: Record<string, { kind: string; content?: string }> = {}
    for (const [name, item] of Object.entries(items)) {
      if (typeof item.kind !== 'string') continue
      out[name] = { kind: item.kind, ...(typeof item.content === 'string' ? { content: item.content } : {}) }
    }
    return out
  } catch {
    return {}
  }
}

/** 这个 bot id 在会话库里有没有目录（`sessions/<workspace>/<id>/`）。 */
export function sessionDirExists(dshHome: string, sessionId: string): boolean {
  const root = join(dshHome, 'sessions')
  try {
    if (!existsSync(root)) return false
    for (const workspace of readdirSync(root, { withFileTypes: true })) {
      if (!workspace.isDirectory()) continue
      if (existsSync(join(root, workspace.name, sessionId))) return true
    }
    return false
  } catch {
    return false
  }
}

/**
 * 一个会话目录的总字节数；读不到返回 undefined（**不返回 0**：0 会被读成「没有历史」）。
 * 只在「退役某角色、要如实报删掉了多大」时用。
 */
export function sessionDirBytes(dshHome: string, sessionId: string): number | undefined {
  const root = join(dshHome, 'sessions')
  try {
    for (const workspace of readdirSync(root, { withFileTypes: true })) {
      if (!workspace.isDirectory()) continue
      const dir = join(root, workspace.name, sessionId)
      if (!existsSync(dir)) continue
      let total = 0
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile()) continue
        total += statSync(join(dir, entry.name)).size
      }
      return total
    }
    return undefined
  } catch {
    return undefined
  }
}
