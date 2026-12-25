/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀第一期：**近 7 天实际用量并集**（只读会话日志，按会话→角色归属）。
 *
 * 为什么必须按映射归属：同样一个 `bash`，巳蛇用过不代表午马需要。日志里只有 sessionId；归属由
 * `buildToolScopeRoleMap` 从 DS Bot state（bot / segments / tasks / rooms）解析。读不到文件不补 0，
 * 调用方（策略计算）会把「读不到」的用量按缺失处理，并记日志。
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

import { readRosterMap } from './dshDsBotState.ts'
import { buildToolScopeRoleMap, readToolScopeBotState } from './dshToolScopeMapping.ts'

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const DAY_MS = 24 * 60 * 60 * 1000
export const TOOL_SCOPE_USAGE_WINDOW_DAYS = 7

export type ToolScopeUsageScan = Readonly<{
  ok: boolean
  reason?: 'state-unavailable' | 'sessions-unavailable'
  /** roleId → 去重排序后的工具名（MCP 为 mcp__macrobay__*，内置为裸名）。 */
  usage: Readonly<Record<string, readonly string[]>>
  files: number
  mappedSessions: number
  unreadable: number
}>

export function scanToolScopeUsage(input: {
  dshHome: string
  root: string
  now?: number
  /** 只看多久内写过的会话；缺省 7 天；用例可调。 */
  windowMs?: number
}): ToolScopeUsageScan {
  const now = input.now ?? Date.now()
  const since = now - (input.windowMs ?? TOOL_SCOPE_USAGE_WINDOW_DAYS * DAY_MS)
  const state = readToolScopeBotState(input.dshHome)
  if (state === undefined) {
    return Object.freeze({ ok: false, reason: 'state-unavailable', usage: Object.freeze({}), files: 0, mappedSessions: 0, unreadable: 0 })
  }
  let rosterMap: Record<string, string>
  try {
    rosterMap = readRosterMap(input.root)
  } catch {
    rosterMap = {}
  }
  const map = buildToolScopeRoleMap({ state, rosterMap })
  const found = new Map<string, Set<string>>()
  let files = 0
  let mappedSessions = 0
  let unreadable = 0
  const sessionsRoot = join(input.dshHome, 'sessions')
  let workspaces: string[]
  try {
    workspaces = readdirSync(sessionsRoot)
  } catch {
    return Object.freeze({ ok: false, reason: 'sessions-unavailable', usage: Object.freeze({}), files: 0, mappedSessions: 0, unreadable: 0 })
  }
  for (const workspace of workspaces) {
    let sessions: string[]
    try {
      sessions = readdirSync(join(sessionsRoot, workspace))
    } catch {
      continue
    }
    for (const sessionId of sessions) {
      const roleId = map.roleBySessionId[sessionId]
      if (roleId === undefined) continue
      const file = join(sessionsRoot, workspace, sessionId, 'session.v4.jsonl.zstd')
      try {
        const stat = statSync(file)
        if (!stat.isFile() || stat.mtimeMs < since) continue
      } catch {
        continue
      }
      files += 1
      const text = decodeSessionLog(file)
      if (text === undefined) {
        unreadable += 1
        continue
      }
      mappedSessions += 1
      let names = found.get(roleId)
      if (names === undefined) {
        names = new Set()
        found.set(roleId, names)
      }
      for (const name of toolCallNamesOf(text)) names.add(name)
    }
  }
  const usage: Record<string, string[]> = {}
  for (const [roleId, names] of found) usage[roleId] = [...names].sort()
  return Object.freeze({
    ok: true,
    usage: Object.freeze(usage),
    files,
    mappedSessions,
    unreadable
  })
}

/** 纯文本解析：只看 `tool/call` 事件的名字（与 dshRunUsage 的 pending 归因同一事件形状）。 */
export function toolCallNamesOf(text: string): string[] {
  const names = new Set<string>()
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    let event: { type?: unknown; data?: Record<string, unknown> }
    try {
      event = JSON.parse(line) as typeof event
    } catch {
      continue
    }
    if (event.type !== 'tool/call') continue
    const name = event.data?.name
    if (typeof name === 'string' && name.length > 0) names.add(name)
  }
  return [...names]
}

function decodeSessionLog(file: string): string | undefined {
  let raw: Buffer
  try {
    raw = readFileSync(file)
  } catch {
    return undefined
  }
  const parts: Buffer[] = []
  let offset = raw.indexOf(ZSTD_MAGIC)
  if (offset < 0) return undefined
  while (offset >= 0) {
    const next = raw.indexOf(ZSTD_MAGIC, offset + ZSTD_MAGIC.length)
    try {
      parts.push(zstdDecompressSync(raw.subarray(offset, next < 0 ? raw.length : next)))
    } catch {
      // 帧边界误命中/写到一半的尾帧：丢这一帧，不判整份日志不可读。
    }
    offset = next
  }
  return parts.length === 0 ? undefined : Buffer.concat(parts).toString('utf8')
}
