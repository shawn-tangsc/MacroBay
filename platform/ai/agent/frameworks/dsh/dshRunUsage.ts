/**
 * 从 DSH 自己的会话日志里读「这一单真实花了多少 token」。
 *
 * 为什么不走桥：host 桥的 `chat` 只回 `{ kind, text, seq, turn }`，没有 usage；
 * `readProgress().usage` 是**会话里 bot 文本的字符数**，不是 token。DSH 的真实用量在会话日志里：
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

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const DEFAULT_MAX_AGE_MS = 60 * 60 * 1000
const DEFAULT_MAX_FILES = 32
const CACHE_LIMIT = 16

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
