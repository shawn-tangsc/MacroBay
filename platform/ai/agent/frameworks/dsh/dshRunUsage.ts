/**
 * 从 DSH 自己的会话日志里读「这一单真实花了多少 token」。
 *
 * 为什么不走桥：host 桥的 `chat` 只回 `{ kind, text, seq, turn }`，没有 usage；
 * `readProgress().usage` 是**会话里 bot 文本的字符数**，不是 token（`steps`/`tokens` 是另给的进展信号）。DSH 的真实用量在会话日志里：
 * 每条 `assistant/message` 带 `usage = { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens }`，
 * 而触发它的 `user/message.source.rpcId` 就是产品给的幂等键——`analysis:<runId>:<轮次>`
 * （文本调用是 `text:<runId>:...`）。按 rpcId 归组、按 turn 归属，就能把一单多次调用的用量合计起来。
 *
 * 两条硬规矩：
 * - **只读事实**：日志里没有 usage 就返回 `undefined`，不拿字符数换算、不写 0；
 * - **同步、可缓存**：调用点在写工作记录时（同步），所以这里同步读；按文件 mtime+size 缓存解析结果。
 *
 * 会话文件是**多帧拼接**的 zstd（一次追加一帧）；Node 的 `zstdDecompressSync` 只解第一帧，
 * 所以这里按 zstd 魔数切帧逐帧解——实测 877 帧全部可解，不是猜。
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

import { dshProcessAccess } from './dshProcessAccess'

/** 一次产品调用的用量；`input` 是整份提示（含缓存命中与写入），`cached` 是其中命中的部分。 */
export type DshRunCallUsage = Readonly<{
  input: number
  output: number
  cached?: number
}>

export type DshRunUsageOptions = Readonly<{
  /** DSH 的 home（默认从已登记的访问口取）；测试可传临时目录。 */
  dshHome?: string
  /** 只看多久内写过的会话文件；默认 1 小时（工作记录就在运行收尾时写）。 */
  maxAgeMs?: number
  /** 最多看几个最近的会话文件；默认 32（这台机器上有一千多个历史会话目录，最近一小时内通常十几个）。 */
  maxFiles?: number
  /** 测试接缝：默认当前墙钟。 */
  now?: number
}>

/** 一个会话（如群房间）整段任务的真实用量汇总；缺项不补 0。 */
export type DshSessionUsage = Readonly<{
  input?: number
  output?: number
  cached?: number
  calls: number
}>

/** 一次模型调用（会话日志里一条带 usage 的 `assistant/message`）；`at` 是事件时间（毫秒，日志没写就没有）。 */
export type DshUsageEvent = Readonly<{
  at?: number
  input?: number
  output?: number
  cached?: number
}>

export type DshRoomUsageReasonCode =
  | 'room-id-missing'
  | 'dsh-home-missing'
  | 'room-not-found'
  | 'no-member-sessions'
  | 'member-session-unreadable'
  | 'no-usage'

/**
 * 一单整间房的用量明细（2026-12-26 降本基线）：
 * - `usage`：整单合计（与旧 `readDshRoomUsage` 同口径）；
 * - `byMember`：ds-bot `state.json` 里 `room.sessions[botId]` / `segments[botId]` 的**按角色**合计；
 * - `events`：按事件时间列出每次模型调用，供调用方按棒时间窗切分（没有 time 的事件不进 events）；
 * - 读不到时 `state:'unavailable'` 带固定 reasonCode，不补 0。
 */
export type DshRoomUsageDetail =
  | Readonly<{
    state: 'available'
    usage: DshSessionUsage
    byMember: Readonly<Record<string, DshSessionUsage>>
    events: readonly (DshUsageEvent & Readonly<{ botId?: string }>)[]
  }>
  | Readonly<{ state: 'unavailable'; reasonCode: DshRoomUsageReasonCode }>

/** DSH 会话日志里已经发出、还没拿到结果的工具调用（`tool/call` 已记、`tool/result` 未记）。 */
export type DshPendingToolCall = Readonly<{
  callId: string
  /** DSH 的公开工具名（MCP 工具是 `mcp__<serverName>__<rawName>`）。 */
  name: string
  /** 模型给的原始 JSON 字符串（未解析，便于与调用参数逐字对照）。 */
  arguments: string
}>

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const DEFAULT_MAX_AGE_MS = 60 * 60 * 1000
const DEFAULT_MAX_FILES = 32
/** 群任务可跑到 60 分钟，收口后再写记录：按会话精确读时给足 24 小时窗口。 */
const DEFAULT_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000
const CACHE_LIMIT = 16

type PendingCache = Readonly<{
  mtimeMs: number
  size: number
  pending: readonly DshPendingToolCall[]
}>

const pendingCache = new Map<string, PendingCache>()

type ParsedCache = Readonly<{
  mtimeMs: number
  size: number
  runs: ReadonlyMap<string, readonly DshRunCallUsage[]>
}>

const cache = new Map<string, ParsedCache>()

/**
 * 读一单的逐次用量。读不到（没有会话文件、日志里没有这一单、坏帧）一律 `undefined`，
 * **不抛、不返回空数组冒充「没花」**。
 */
export function readDshRunUsages(
  runId: string,
  options: DshRunUsageOptions = {}
): readonly DshRunCallUsage[] | undefined {
  const id = runId.trim()
  if (id === '') return undefined
  const home = options.dshHome ?? dshProcessAccess()?.dshHome
  if (home === undefined || home === '') return undefined
  const now = options.now ?? Date.now()
  const since = now - (options.maxAgeMs ?? DEFAULT_MAX_AGE_MS)
  const files = recentSessionFiles(home, since, options.maxFiles ?? DEFAULT_MAX_FILES)
  for (const file of files) {
    const runs = usagesOfFile(file)
    const found = runs?.get(id)
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * 读一个**会话**整段的真实用量（群房间 = 每次任务新建的独立 session，房间内全部
 * `assistant/message` 的 usage 都归这一单；不会串到别的群/别的任务）。
 *
 * 与 `readDshRunUsages` 的区别：群房间的消息没有 `analysis:`/`text:` 前缀的 rpcId，
 * 因此不按 rpcId 归组，直接按精确 sessionId 找到会话文件后汇总整份日志里每条带 usage 的
 * `assistant/message`（一条 = 一次模型调用）。读不到文件/没有 usage 返回 `undefined`，
 * 不拿字符数换算、不写 0。
 */
export function readDshSessionUsage(
  sessionId: string,
  options: DshRunUsageOptions = {}
): DshSessionUsage | undefined {
  const outcome = readDshSessionUsageOutcome(sessionId, options)
  return outcome.state === 'readable' ? outcome.usage : undefined
}

/**
 * 读一个会话的用量并区分「读到了但没有 usage」与「文件缺失/坏帧读不到」。
 * 房间汇总靠这个把「部分会话读不到」判成 unavailable，不拿部分和冒充整单。
 */
type SessionUsageOutcome =
  | Readonly<{ state: 'readable'; usage: DshSessionUsage | undefined }>
  | Readonly<{ state: 'unreadable' }>

function readDshSessionUsageOutcome(
  sessionId: string,
  options: DshRunUsageOptions
): SessionUsageOutcome {
  const id = sessionId.trim()
  if (id === '') return { state: 'unreadable' }
  const home = options.dshHome ?? dshProcessAccess()?.dshHome
  if (home === undefined || home === '') return { state: 'unreadable' }
  const now = options.now ?? Date.now()
  const since = now - (options.maxAgeMs ?? DEFAULT_SESSION_MAX_AGE_MS)
  const file = sessionFileOf(home, id, since)
  if (file === undefined) return { state: 'unreadable' }
  const text = decodeSessionLog(file)
  if (text === undefined) return { state: 'unreadable' }
  return { state: 'readable', usage: parseSessionUsage(text) }
}

/**
 * 读一个**群房间整单**的真实用量（2026-12-25 修复：房间会话本身没有 usage）。
 *
 * 真机事实：群任务房间的会话日志里只有 `group_relay` 等事件，`assistant/message` 不带
 * `usage`；真正花 token 的是各参与 bot 在群里各自的「群会话」（ds-bot 的
 * `room.sessions[botId]`，换过段的旧段在 `room.segments[botId]`；房间自己的会话/旧段在
 * `room.sessionId` / `room.parts`）。这些映射只认该 roomId 的房间记录，不按时间窗扫全部会话。
 *
 * 读不到房间记录、**任一参与 bot 群会话文件读不到**（会静默少算，不能拿部分和冒充整单）、
 * 或没有任何带 usage 的 bot 会话 → `undefined`（不补 0）。
 */
export function readDshRoomUsage(
  roomId: string,
  options: DshRunUsageOptions = {}
): DshSessionUsage | undefined {
  const detail = readDshRoomUsageDetail(roomId, options)
  return detail.state === 'available' ? detail.usage : undefined
}

/**
 * 整间房用量的明细版（2026-12-26 降本基线）：整单合计 + 按角色 + 每次调用事件时间 + 不可用原因码。
 * `readDshRoomUsage` 仍是它的合计投影，旧行为不变。
 */
export function readDshRoomUsageDetail(
  roomId: string,
  options: DshRunUsageOptions = {}
): DshRoomUsageDetail {
  const unavailable = (reasonCode: DshRoomUsageReasonCode): DshRoomUsageDetail => Object.freeze({ state: 'unavailable', reasonCode })
  const id = roomId.trim()
  if (id === '') return unavailable('room-id-missing')
  const home = options.dshHome ?? dshProcessAccess()?.dshHome
  if (home === undefined || home === '') return unavailable('dsh-home-missing')
  const room = roomOfState(home, id)
  if (room === undefined) return unavailable('room-not-found')
  const sessionIds = new Set<string>()
  /** 参与 bot 的群会话：这些文件读不到＝这一单少了某只 bot 的用量，不能拿部分和冒充整单。 */
  const requiredSessionIds = new Set<string>()
  /** 会话 → botId（ds-bot 房间的 sessions/segments 映射，按角色归属的唯一来源）。 */
  const sessionBot = new Map<string, string>()
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value.trim() !== '') sessionIds.add(value.trim())
  }
  const addRequired = (value: unknown, botId: string): void => {
    if (typeof value === 'string' && value.trim() !== '') {
      const trimmed = value.trim()
      sessionIds.add(trimmed)
      requiredSessionIds.add(trimmed)
      if (!sessionBot.has(trimmed)) sessionBot.set(trimmed, botId)
    }
  }
  add(room.sessionId)
  add(room.id)
  for (const part of arrayOf(room.parts)) add(recordOf(part)?.sessionId)
  for (const [botId, sessionId] of Object.entries(recordOf(room.sessions) ?? {})) addRequired(sessionId, botId)
  for (const [botId, segments] of Object.entries(recordOf(room.segments) ?? {})) {
    for (const segment of arrayOf(segments)) addRequired(recordOf(segment)?.sessionId, botId)
  }
  if (sessionIds.size === 0) return unavailable('no-member-sessions')
  if (requiredSessionIds.size === 0) return unavailable('no-member-sessions')
  let calls = 0
  let input = 0
  let output = 0
  let cached = 0
  let seenInput = false
  let seenOutput = false
  let seenCached = false
  let unreadable = false
  const byMember: Record<string, DshSessionUsage> = {}
  const events: Array<DshUsageEvent & Readonly<{ botId?: string }>> = []
  for (const sessionId of sessionIds) {
    const outcome = readDshSessionUsageOutcome(sessionId, options)
    if (outcome.state === 'unreadable') {
      // 房间自己的会话/旧段（room.sessionId / room.id / room.parts）只是顺带看有没有 usage；
      // 真正必须拿到的是参与 bot 的群会话。
      if (requiredSessionIds.has(sessionId)) unreadable = true
      continue
    }
    const usage = outcome.usage
    if (usage === undefined) continue
    calls += usage.calls
    if (usage.input !== undefined) {
      seenInput = true
      input += usage.input
    }
    if (usage.output !== undefined) {
      seenOutput = true
      output += usage.output
    }
    if (usage.cached !== undefined) {
      seenCached = true
      cached += usage.cached
    }
    const botId = sessionBot.get(sessionId)
    if (botId !== undefined) {
      const previous = byMember[botId]
      byMember[botId] = mergeMemberUsage(previous, usage)
    }
    const sessionEvents = sessionUsageEventsOf(room, sessionId, home, options)
    if (sessionEvents !== undefined) {
      for (const event of sessionEvents) {
        events.push(botId === undefined ? event : { ...event, botId })
      }
    }
  }
  if (unreadable) return unavailable('member-session-unreadable')
  if (calls === 0) return unavailable('no-usage')
  const frozenByMember: Record<string, DshSessionUsage> = {}
  for (const [botId, member] of Object.entries(byMember)) frozenByMember[botId] = Object.freeze({ ...member })
  events.sort((left, right) => (left.at ?? 0) - (right.at ?? 0))
  return Object.freeze({
    state: 'available',
    usage: Object.freeze({
      ...(seenInput ? { input } : {}),
      ...(seenOutput ? { output } : {}),
      ...(seenCached ? { cached } : {}),
      calls
    }),
    byMember: Object.freeze(frozenByMember),
    events: Object.freeze(events)
  })
}

function mergeMemberUsage(previous: DshSessionUsage | undefined, next: DshSessionUsage): DshSessionUsage {
  if (previous === undefined) return { ...next }
  return {
    ...(previous.input === undefined && next.input === undefined ? {} : { input: (previous.input ?? 0) + (next.input ?? 0) }),
    ...(previous.output === undefined && next.output === undefined ? {} : { output: (previous.output ?? 0) + (next.output ?? 0) }),
    ...(previous.cached === undefined && next.cached === undefined ? {} : { cached: (previous.cached ?? 0) + (next.cached ?? 0) }),
    calls: previous.calls + next.calls
  }
}

const eventCache = new Map<string, Readonly<{ mtimeMs: number; size: number; events: readonly DshUsageEvent[] }>>()

/** 某会话逐条 usage 事件（带 event.time）；读不到/没时间就不给，调用方不编。 */
function sessionUsageEventsOf(
  _room: Record<string, unknown>,
  sessionId: string,
  home: string,
  options: DshRunUsageOptions
): readonly DshUsageEvent[] | undefined {
  const now = options.now ?? Date.now()
  const since = now - (options.maxAgeMs ?? DEFAULT_SESSION_MAX_AGE_MS)
  const file = sessionFileOf(home, sessionId, since)
  if (file === undefined) return undefined
  let stat
  try {
    stat = statSync(file)
  } catch {
    return undefined
  }
  const hit = eventCache.get(file)
  if (hit !== undefined && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.events
  const text = decodeSessionLog(file)
  if (text === undefined) return undefined
  const events = parseUsageEvents(text)
  eventCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, events })
  if (eventCache.size > CACHE_LIMIT) {
    const oldest = eventCache.keys().next().value
    if (oldest !== undefined) eventCache.delete(oldest)
  }
  return events
}

function roomOfState(home: string, roomId: string): Record<string, unknown> | undefined {
  let raw: string
  try {
    raw = readFileSync(join(home, 'bot', 'state.json'), 'utf8')
  } catch {
    return undefined
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  const rooms = recordOf(recordOf(parsed)?.rooms)
  if (rooms === undefined) return undefined
  const direct = recordOf(rooms[roomId])
  if (direct !== undefined) return direct
  for (const candidate of Object.values(rooms)) {
    const room = recordOf(candidate)
    if (room !== undefined && room.id === roomId) return room
  }
  return undefined
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function arrayOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

/**
 * 读一个会话里**还没拿到结果**的 `tool/call`。
 *
 * 用途（2026-12-25 并发串账）：MCP 请求本身不带调用方身份，但 DSH 在真正执行工具**之前**
 * 先把 `tool/call` 写进该会话的日志（`dsh-tools/src/batch.ts` 的 start），执行完才写
 * `tool/result`。分析 run 在发起调用时已经知道自己用的是哪条会话，MCP 这一侧按
 * 「这条会话里有没有同名同参的待完成调用」就能把调用归到该 run，而不是猜进程全局。
 *
 * 读不到文件/没有该会话返回 `undefined`（不是空数组）；文件里确实没有待完成调用返回 `[]`。
 */
export function readDshSessionPendingToolCalls(
  sessionId: string,
  options: DshRunUsageOptions = {}
): readonly DshPendingToolCall[] | undefined {
  const id = sessionId.trim()
  if (id === '') return undefined
  const home = options.dshHome ?? dshProcessAccess()?.dshHome
  if (home === undefined || home === '') return undefined
  const now = options.now ?? Date.now()
  const since = now - (options.maxAgeMs ?? DEFAULT_SESSION_MAX_AGE_MS)
  const file = sessionFileOf(home, id, since)
  if (file === undefined) return undefined
  let stat
  try {
    stat = statSync(file)
  } catch {
    return undefined
  }
  const hit = pendingCache.get(file)
  if (hit !== undefined && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.pending
  const text = decodeSessionLog(file)
  if (text === undefined) return undefined
  const pending = parsePendingToolCalls(text)
  pendingCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, pending })
  if (pendingCache.size > CACHE_LIMIT) {
    const oldest = pendingCache.keys().next().value
    if (oldest !== undefined) pendingCache.delete(oldest)
  }
  return pending
}

/** 纯文本解析（用例可直接喂事件行）：`tool/call` 入账，`tool/result` 按 callId 销账。 */
export function parsePendingToolCalls(text: string): readonly DshPendingToolCall[] {
  const pending = new Map<string, DshPendingToolCall>()
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    let event: { type?: unknown; data?: Record<string, unknown> }
    try {
      event = JSON.parse(line) as typeof event
    } catch {
      continue
    }
    if (event.type === 'tool/call') {
      const callId = event.data?.callId
      const name = event.data?.name
      const args = event.data?.arguments
      if (typeof callId !== 'string' || typeof name !== 'string') continue
      pending.set(callId, {
        callId,
        name,
        arguments: typeof args === 'string' ? args : ''
      })
      continue
    }
    if (event.type === 'tool/result') {
      const message = event.data?.message as { toolCallId?: unknown; source?: { callId?: unknown } } | undefined
      const callId = typeof message?.toolCallId === 'string'
        ? message.toolCallId
        : (typeof message?.source?.callId === 'string' ? message.source.callId : undefined)
      if (callId !== undefined) pending.delete(callId)
    }
  }
  return [...pending.values()]
}

function sessionFileOf(home: string, sessionId: string, since: number): string | undefined {
  const root = join(home, 'sessions')
  let workspaces: string[]
  try {
    workspaces = readdirSync(root)
  } catch {
    return undefined
  }
  for (const workspace of workspaces) {
    const file = join(root, workspace, sessionId, 'session.v4.jsonl.zstd')
    try {
      const stat = statSync(file)
      if (stat.isFile() && stat.mtimeMs >= since) return file
    } catch {
      // 这个 workspace 下没有该会话，继续找。
    }
  }
  return undefined
}

function recentSessionFiles(home: string, since: number, limit: number): readonly string[] {
  const root = join(home, 'sessions')
  const candidates: Array<{ path: string; mtimeMs: number }> = []
  let workspaces: string[]
  try {
    workspaces = readdirSync(root)
  } catch {
    return []
  }
  for (const workspace of workspaces) {
    const dir = join(root, workspace)
    let sessions: string[]
    try {
      sessions = readdirSync(dir)
    } catch {
      continue
    }
    for (const session of sessions) {
      if (!session.startsWith('session-')) continue
      const file = join(dir, session, 'session.v4.jsonl.zstd')
      try {
        const stat = statSync(file)
        if (stat.isFile() && stat.mtimeMs >= since) candidates.push({ path: file, mtimeMs: stat.mtimeMs })
      } catch {
        // 没有这个文件/正被替换：跳过，不是「这一单没花」。
      }
    }
  }
  return candidates
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, limit)
    .map((entry) => entry.path)
}

function usagesOfFile(file: string): ReadonlyMap<string, readonly DshRunCallUsage[]> | undefined {
  let stat
  try {
    stat = statSync(file)
  } catch {
    return undefined
  }
  const hit = cache.get(file)
  if (hit !== undefined && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.runs
  const text = decodeSessionLog(file)
  if (text === undefined) return undefined
  const runs = parseUsage(text)
  cache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, runs })
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  return runs
}

/** 多帧 zstd：按魔数切帧逐帧解；任何一帧坏了只丢那一帧，不把整份日志判死。 */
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
    const frame = raw.subarray(offset, next < 0 ? raw.length : next)
    try {
      parts.push(zstdDecompressSync(frame))
    } catch {
      // 帧边界被压进正文里的偶发魔数、或写到一半的尾帧：跳过这一帧。
    }
    offset = next
  }
  return parts.length === 0 ? undefined : Buffer.concat(parts).toString('utf8')
}

type CallAccumulator = { input: number; output: number; cached?: number; seen: boolean }

function parseUsage(text: string): ReadonlyMap<string, readonly DshRunCallUsage[]> {
  const byRun = new Map<string, Map<string, CallAccumulator>>()
  let currentRun: string | undefined
  let currentCall: string | undefined
  /** `agent/inbox/spliced` 常挂在 turn/start 之前：先存着，开轮时再认领。 */
  let pendingRun: string | undefined
  let pendingCall: string | undefined
  let turnOpen = false
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    let event: { type?: unknown; data?: Record<string, unknown> }
    try {
      event = JSON.parse(line) as typeof event
    } catch {
      continue
    }
    if (event.type === 'turn/start') {
      turnOpen = true
      currentRun = pendingRun
      currentCall = pendingCall
      pendingRun = undefined
      pendingCall = undefined
      continue
    }
    if (event.type === 'turn/end') {
      // 一轮结束：下一轮由它自己的 rpcId 重新认领，避免把没带 id 的轮次算到上一单头上。
      turnOpen = false
      currentRun = undefined
      currentCall = undefined
      pendingRun = undefined
      pendingCall = undefined
      continue
    }
    // 任务的 rpcId 常挂在 `agent/inbox/spliced.inserted[].source` 上（并非每条 user/message 都带）；
    // 两种都认，先出现哪个就用哪个。
    if (event.type === 'agent/inbox/spliced') {
      const inserted = event.data?.inserted
      if (!Array.isArray(inserted)) continue
      for (const item of inserted) {
        const source = (item as { source?: { rpcId?: unknown } } | null)?.source
        const rpcId = typeof source?.rpcId === 'string' ? source.rpcId : undefined
        if (rpcId === undefined) continue
        const runId = runIdOfRpcId(rpcId)
        pendingRun = runId
        pendingCall = runId === undefined ? undefined : rpcId
        if (turnOpen) {
          currentRun = pendingRun
          currentCall = pendingCall
          pendingRun = undefined
          pendingCall = undefined
        }
        break
      }
      continue
    }
    if (event.type === 'user/message') {
      const message = event.data?.message as { source?: { rpcId?: unknown } } | undefined
      const source = (message?.source ?? (event.data?.source as { rpcId?: unknown } | undefined))
      const rpcId = typeof source?.rpcId === 'string' ? source.rpcId : undefined
      if (rpcId === undefined) continue
      const runId = runIdOfRpcId(rpcId)
      currentRun = runId
      currentCall = runId === undefined ? undefined : rpcId
      pendingRun = undefined
      pendingCall = undefined
      continue
    }
    if (event.type !== 'assistant/message' || currentRun === undefined || currentCall === undefined) continue
    const usage = event.data?.usage
    if (usage === null || typeof usage !== 'object') continue
    const record = usage as Record<string, unknown>
    const inputTokens = countOf(record.inputTokens)
    const outputTokens = countOf(record.outputTokens)
    const cacheRead = countOf(record.cacheReadTokens)
    const cacheWrite = countOf(record.cacheWriteTokens)
    if (inputTokens === undefined && outputTokens === undefined && cacheRead === undefined && cacheWrite === undefined) continue
    const calls = byRun.get(currentRun) ?? new Map<string, CallAccumulator>()
    const accumulator = calls.get(currentCall) ?? { input: 0, output: 0, seen: false }
    // DSH 的 inputTokens 是**未命中缓存**的那部分；input 取整份提示，cached 只取命中的那部分。
    accumulator.input += (inputTokens ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0)
    accumulator.output += outputTokens ?? 0
    if (cacheRead !== undefined) accumulator.cached = (accumulator.cached ?? 0) + cacheRead
    accumulator.seen = true
    calls.set(currentCall, accumulator)
    byRun.set(currentRun, calls)
  }
  const out = new Map<string, readonly DshRunCallUsage[]>()
  for (const [runId, calls] of byRun) {
    const usages = [...calls.values()]
      .filter((call) => call.seen)
      .map((call) => ({
        input: call.input,
        output: call.output,
        ...(call.cached === undefined ? {} : { cached: call.cached })
      }))
    if (usages.length > 0) out.set(runId, usages)
  }
  return out
}

/** 汇总整份会话日志里所有带 usage 的 `assistant/message`（一条 = 一次模型调用）。 */
function parseSessionUsage(text: string): DshSessionUsage | undefined {
  const events = parseUsageEvents(text)
  if (events.length === 0) return undefined
  let calls = 0
  let input = 0
  let output = 0
  let cached = 0
  let seenInput = false
  let seenOutput = false
  let seenCached = false
  for (const event of events) {
    calls += 1
    if (event.input !== undefined) {
      seenInput = true
      input += event.input
    }
    if (event.output !== undefined) {
      seenOutput = true
      output += event.output
    }
    if (event.cached !== undefined) {
      seenCached = true
      cached += event.cached
    }
  }
  if (calls === 0) return undefined
  return Object.freeze({
    ...(seenInput ? { input } : {}),
    ...(seenOutput ? { output } : {}),
    ...(seenCached ? { cached } : {}),
    calls
  })
}

/** 逐条带上 `event.time`（毫秒）的 usage 事件；没有 usage 的行跳过。 */
function parseUsageEvents(text: string): readonly DshUsageEvent[] {
  const events: DshUsageEvent[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    let event: { type?: unknown; data?: Record<string, unknown>; time?: unknown }
    try {
      event = JSON.parse(line) as typeof event
    } catch {
      continue
    }
    if (event.type !== 'assistant/message') continue
    const usage = event.data?.usage
    if (usage === null || typeof usage !== 'object') continue
    const record = usage as Record<string, unknown>
    const inputTokens = countOf(record.inputTokens)
    const outputTokens = countOf(record.outputTokens)
    const cacheRead = countOf(record.cacheReadTokens)
    const cacheWrite = countOf(record.cacheWriteTokens)
    if (inputTokens === undefined && outputTokens === undefined && cacheRead === undefined && cacheWrite === undefined) continue
    const hasInput = inputTokens !== undefined || cacheRead !== undefined || cacheWrite !== undefined
    events.push(Object.freeze({
      ...(typeof event.time === 'number' && Number.isFinite(event.time) ? { at: event.time } : {}),
      ...(hasInput ? { input: (inputTokens ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0) } : {}),
      ...(outputTokens === undefined ? {} : { output: outputTokens }),
      ...(cacheRead === undefined ? {} : { cached: cacheRead })
    }))
  }
  return events
}

/** `analysis:<runId>:<轮次>` / `text:<runId>:...`；runId 里没有冒号。 */
function runIdOfRpcId(rpcId: string): string | undefined {
  const analysis = /^analysis:([^:]+):/.exec(rpcId)
  if (analysis !== null) return analysis[1]
  const text = /^text:([^:]+):/.exec(rpcId)
  return text === null ? undefined : text[1]
}

function countOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined
}
