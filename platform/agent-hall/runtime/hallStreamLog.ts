/**
 * 殿的 zsh 监听帧：**主进程内存缓冲 + 本地 log 落盘（24 小时保留）**。
 *
 * - 每条在 `appendHallLine` 里脱敏 + 截断一次，然后追加到 `logs/zodiac-bus.log`（JSON Lines）；
 * - 只保留最近 24 小时（业务行与例行行同一时间窗；5000/500 行上限是额外安全帽）：
 *   启动加载、读取、写入时都清掉过期行并重写文件；
 * - `seq` 跨重启单调：加载时取已有最大 seq + 1，新行不会与旧行撞号；
 * - 读口分页：初始只给最近 100 条（`HALL_STREAM_LIMIT`），`beforeSeq` 向前翻更早、`afterSeq` 取增量；
 * - 落盘失败只记日志、不阻塞主流程；读失败抛错，由 IPC 转成 unavailable（与「确实为空」分开）；
 * - 推送只发 `{ maxSeq }`，按 `HALL_STREAM_COALESCE_MS` 合并节流。
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { emitAgentHallStream } from './events'
import {
  HALL_LINE_PART_KINDS,
  hallLinePartsWithFailure,
  type HallLinePart,
  type HallLinePartKind
} from '../contracts/stream'

export { HALL_LINE_PART_KINDS, hallLinePartsWithFailure }
export type { HallLinePart, HallLinePartKind }

/** 一次读口返回的最大行数（分页大小）。 */
export const HALL_STREAM_LIMIT = 100
export const HALL_STREAM_PAGE_SIZE = HALL_STREAM_LIMIT
/** 行文本上限（截断后的长度，含省略号）：正文/长输出不许整段挤进流水。 */
export const HALL_STREAM_TEXT_LIMIT = 200
/** 推送合并窗口（约一帧）：同一窗口内多条 append 只发一次 `{ maxSeq }`。 */
export const HALL_STREAM_COALESCE_MS = 16
/** §9.18 统一 24h 时间窗：业务动作行与例行行都只保留 24 小时；行数上限是额外安全帽。 */
export const HALL_STREAM_BUSINESS_RETENTION_MS = 24 * 60 * 60 * 1000
export const HALL_STREAM_BUSINESS_MAX_LINES = 5000
export const HALL_STREAM_ROUTINE_RETENTION_MS = 24 * 60 * 60 * 1000
export const HALL_STREAM_ROUTINE_MAX_LINES = 500
/** 兼容旧名：24 小时时间窗。 */
export const HALL_STREAM_RETENTION_MS = HALL_STREAM_ROUTINE_RETENTION_MS
/** 应用日志目录下的文件名。 */
export const HALL_STREAM_LOG_FILE_NAME = 'zodiac-bus.log'

export type HallLine = Readonly<{
  seq: number
  at: string
  text: string
  /** 分段（标题/结果/失败词）：拼接后必须与 `text` 逐字相同；拼不出时整行按纯文本渲染，不染色。 */
  parts?: readonly HallLinePart[]
  /** 标题段角色身份色的色名（14 色之一，壳层 actorColors 是唯一色值出处）；未知/解不出则缺省。 */
  roleColor?: string
  /** 产生这一行的角色身份（工作记录写入的 actorKey）；首页按角色筛选流水时只认它，不猜颜色/文本。 */
  actorKey?: string
  /** 定时采集行：整行一律例行灰（失败词仍单独标红）。 */
  routine?: true
  /** 规则拒收行：结果词后带完整原因，允许折行、不截断。 */
  wrap?: true
}>

export type HallStreamQuery = Readonly<{
  /** 向前翻页：取 seq < beforeSeq 的更早一页（最多 limit 条）。 */
  beforeSeq?: number
  /** 实时增量：取 seq > afterSeq 的更新行（最多 limit 条）。 */
  afterSeq?: number
  /** 页大小，默认/最大 100。 */
  limit?: number
  /** §9.18 服务端按 actorKey 集合过滤后再分页（角色卡/lead 含小弟）；不传＝全部。 */
  actorKeys?: readonly string[]
}>

export type HallStreamPage = Readonly<{
  lines: readonly HallLine[]
  /** 还有更早的行时：把这页最旧 seq 作为 beforeSeq 再取；null＝已到 24h 最早边界。 */
  nextBeforeSeq: number | null
  /** 还有更新的行时：把这页最新 seq 作为 afterSeq 再取；null＝没有更多更新行。 */
  nextAfterSeq: number | null
  hasMoreBefore: boolean
  hasMoreAfter: boolean
}>

export type HallStreamLog = (level: 'info' | 'warn', event: string, fields: Record<string, unknown>) => void

const REDACTED = '[redacted]'
const PATH_REDACTED = '[path]'

/** 写的一刻脱敏：凭据/token、本机绝对路径、换行与超长正文都不进缓冲/文件。 */
export function sanitizeHallLineText(raw: string, maxLength: number = HALL_STREAM_TEXT_LIMIT): string {
  let text = raw.replace(/\r?\n+/gu, ' ').replace(/\s+/gu, ' ').trim()
  // 凭据：Bearer/Basic、key=value、常见 token 前缀与 JWT。
  text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/giu, `$1 ${REDACTED}`)
  text = text.replace(
    /\b(api[_-]?key|token|secret|password|passwd|authorization|cookie)\b\s*[:=]\s*["']?[^\s"']+["']?/giu,
    `$1=${REDACTED}`
  )
  text = text.replace(/\b(?:sk|pk|ghp|gho|ghs|ghu|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/gu, REDACTED)
  text = text.replace(/\bAKIA[0-9A-Z]{16}\b/gu, REDACTED)
  text = text.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/gu, REDACTED)
  // 本机绝对路径：Windows 盘符、用户目录与通用 POSIX 绝对路径（URL 的 `//` 与路径段不误伤）。
  text = text.replace(/\b[A-Za-z]:\\[^\s"'`]+/gu, PATH_REDACTED)
  text = text.replace(
    /(^|[\s(=:'"`])\/(?:Users|home|root|private|var|tmp|opt|etc|usr|mnt|Volumes)\/[^\s"'`)]+/gu,
    `$1${PATH_REDACTED}`
  )
  text = text.replace(/(^|[\s(=:'"`])\/(?:[A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]*/gu, `$1${PATH_REDACTED}`)
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text
}

let lines: HallLine[] = []
let nextSeq = 1
let pendingMaxSeq = 0
let flushTimer: ReturnType<typeof setTimeout> | undefined
let filePath: string | undefined
let log: HallStreamLog | undefined
let nowFn: () => number = () => Date.now()
let loadError: Error | undefined
let writeBlockedLogged = false

function warn(event: string, fields: Record<string, unknown>): void {
  if (log !== undefined) log('warn', event, fields)
  else console.warn(JSON.stringify({ marker: event, ...fields }))
}

function scheduleStreamEvent(seq: number): void {
  pendingMaxSeq = Math.max(pendingMaxSeq, seq)
  if (flushTimer !== undefined) return
  flushTimer = setTimeout(() => {
    flushTimer = undefined
    const maxSeq = pendingMaxSeq
    pendingMaxSeq = 0
    if (maxSeq > 0) emitAgentHallStream({ maxSeq })
  }, HALL_STREAM_COALESCE_MS)
}

/**
 * 分段只在「脱敏后仍逐字重建原文」时保留：洗过 token/路径或截断过就不分段（渲染层按纯文本不染色）。
 * 脱敏仍只对整行做一次。
 */
function normalizedParts(
  parts: readonly HallLinePart[] | undefined,
  sanitizedText: string
): readonly HallLinePart[] | undefined {
  if (parts === undefined || parts.length === 0) return undefined
  let joined = ''
  const normalized: HallLinePart[] = []
  for (const part of parts) {
    if (typeof part?.text !== 'string') return undefined
    if (!(HALL_LINE_PART_KINDS as readonly string[]).includes(part.kind)) return undefined
    joined += part.text
    normalized.push(Object.freeze({ kind: part.kind, text: part.text }))
  }
  return joined === sanitizedText ? Object.freeze(normalized) : undefined
}

function ensureDirectory(): void {
  if (filePath === undefined) return
  mkdirSync(dirname(filePath), { recursive: true })
}

function rewriteFile(): void {
  if (filePath === undefined) return
  // 加载失败（文件损坏/不可读）时 fail-closed：不拿内存前缀覆盖原文件，留给明确修复路径。
  if (loadError !== undefined) return
  try {
    ensureDirectory()
    const content = lines.map((line) => `${JSON.stringify(line)}\n`).join('')
    writeFileSync(filePath, content, 'utf8')
  } catch (error) {
    warn('hall-stream-write-failed', {
      stage: 'rewrite',
      reason: error instanceof Error ? error.message : String(error)
    })
  }
}

function appendFile(line: HallLine): void {
  if (filePath === undefined) return
  if (loadError !== undefined) {
    if (!writeBlockedLogged) {
      writeBlockedLogged = true
      warn('hall-stream-write-blocked', { reason: loadError.message })
    }
    return
  }
  try {
    ensureDirectory()
    appendFileSync(filePath, `${JSON.stringify(line)}\n`, 'utf8')
  } catch (error) {
    warn('hall-stream-write-failed', {
      stage: 'append',
      reason: error instanceof Error ? error.message : String(error)
    })
  }
}

function lineOf(raw: unknown): HallLine | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const record = raw as Record<string, unknown>
  const seq = record.seq
  const at = record.at
  const text = record.text
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1) return undefined
  if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) return undefined
  if (typeof text !== 'string') return undefined
  const parts = Array.isArray(record.parts)
    ? record.parts
      .filter((part): part is HallLinePart => part !== null && typeof part === 'object'
        && typeof (part as HallLinePart).kind === 'string'
        && typeof (part as HallLinePart).text === 'string')
      .map((part) => Object.freeze({ kind: part.kind, text: part.text }))
    : undefined
  return Object.freeze({
    seq,
    at,
    text,
    ...(parts === undefined || parts.length === 0 ? {} : { parts: Object.freeze(parts) }),
    ...(typeof record.roleColor === 'string' && record.roleColor !== '' ? { roleColor: record.roleColor } : {}),
    ...(typeof record.actorKey === 'string' && record.actorKey !== '' ? { actorKey: record.actorKey } : {}),
    ...(record.routine === true ? { routine: true as const } : {}),
    ...(record.wrap === true ? { wrap: true as const } : {})
  })
}

function loadFromDisk(): void {
  lines = []
  nextSeq = 1
  loadError = undefined
  writeBlockedLogged = false
  if (filePath === undefined) return
  let raw: string
  try {
    raw = readFileSync(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    loadError = error instanceof Error ? error : new Error(String(error))
    warn('hall-stream-read-failed', { reason: loadError.message })
    return
  }
  let maxSeq = 0
  let invalidLine = false
  for (const rawLine of raw.split('\n')) {
    if (rawLine.trim() === '') continue
    let parsed: unknown
    try {
      parsed = JSON.parse(rawLine)
    } catch {
      invalidLine = true
      continue
    }
    const line = lineOf(parsed)
    if (line === undefined) {
      invalidLine = true
      continue
    }
    maxSeq = Math.max(maxSeq, line.seq)
    lines.push(line)
  }
  nextSeq = maxSeq + 1
  if (invalidLine) {
    loadError = new Error('hall-stream-line-invalid')
    warn('hall-stream-read-failed', { reason: loadError.message })
    return
  }
  pruneExpired(nowFn())
}

function pruneExpired(atMs: number): boolean {
  // 损坏/不可读时保持原文件原样（不裁剪、不重写）；读口会抛错，写入侧也禁止追加。
  if (loadError !== undefined) return false
  const businessCutoff = atMs - HALL_STREAM_BUSINESS_RETENTION_MS
  const routineCutoff = atMs - HALL_STREAM_ROUTINE_RETENTION_MS
  const business = lines.filter((line) => line.routine !== true && Date.parse(line.at) >= businessCutoff)
  const routine = lines.filter((line) => line.routine === true && Date.parse(line.at) >= routineCutoff)
  const keptBusiness = business.length > HALL_STREAM_BUSINESS_MAX_LINES
    ? business.slice(-HALL_STREAM_BUSINESS_MAX_LINES)
    : business
  const keptRoutine = routine.length > HALL_STREAM_ROUTINE_MAX_LINES
    ? routine.slice(-HALL_STREAM_ROUTINE_MAX_LINES)
    : routine
  const kept = [...keptBusiness, ...keptRoutine].sort((left, right) => left.seq - right.seq)
  if (kept.length === lines.length) return false
  lines = kept
  rewriteFile()
  return true
}

/** 配置落盘位置（平台装配在启动早期调用一次）；同时加载并裁剪 24h 内已有行。 */
export function configureHallStreamLog(input: Readonly<{
  filePath: string
  log?: HallStreamLog
  now?: () => number
}>): void {
  filePath = input.filePath
  log = input.log
  nowFn = input.now ?? (() => Date.now())
  loadFromDisk()
}

/** 写入口：唯一；脱敏/截断后追加落盘。落盘失败只记日志，不抛。 */
export function appendHallLine(input: Readonly<{
  text: string
  parts?: readonly HallLinePart[]
  roleColor?: string
  actorKey?: string
  routine?: boolean
  wrap?: boolean
}>): HallLine {
  // 规则拒收行必须完整显示原因：不按普通行上限截断（原因句可能比 200 字长）。
  const text = sanitizeHallLineText(input.text, input.wrap === true ? Number.POSITIVE_INFINITY : HALL_STREAM_TEXT_LIMIT)
  const parts = normalizedParts(input.parts, text)
  const roleColor = parts === undefined || typeof input.roleColor !== 'string' || input.roleColor.trim() === ''
    ? undefined
    : input.roleColor.trim()
  const actorKey = typeof input.actorKey === 'string' && input.actorKey.trim() !== ''
    ? input.actorKey.trim()
    : undefined
  const atMs = nowFn()
  pruneExpired(atMs)
  const line: HallLine = Object.freeze({
    seq: nextSeq++,
    at: new Date(atMs).toISOString(),
    text,
    ...(parts === undefined ? {} : { parts }),
    ...(roleColor === undefined ? {} : { roleColor }),
    ...(actorKey === undefined ? {} : { actorKey }),
    ...(input.routine === true ? { routine: true as const } : {}),
    ...(input.wrap === true ? { wrap: true as const } : {})
  })
  lines.push(line)
  const prunedAfter = pruneExpired(atMs)
  if (!prunedAfter) appendFile(line)
  scheduleStreamEvent(line.seq)
  return line
}

/** 解析读口查询：返回 null＝请求非法（IPC 转 rejected）。 */
export function parseHallStreamQuery(payload: unknown): HallStreamQuery | null {
  if (payload === undefined || payload === null) return {}
  if (typeof payload !== 'object' || Array.isArray(payload)) return null
  const record = payload as Record<string, unknown>
  const before = record.beforeSeq
  const after = record.afterSeq
  const limit = record.limit
  const rawActorKeys = record.actorKeys
  if (before !== undefined && after !== undefined) return null
  if (before !== undefined && (typeof before !== 'number' || !Number.isInteger(before) || before < 1)) return null
  if (after !== undefined && (typeof after !== 'number' || !Number.isInteger(after) || after < 0)) return null
  if (limit !== undefined && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > HALL_STREAM_PAGE_SIZE)) return null
  let actorKeys: readonly string[] | undefined
  if (rawActorKeys !== undefined) {
    if (!Array.isArray(rawActorKeys) || rawActorKeys.length === 0) return null
    const keys: string[] = []
    for (const key of rawActorKeys) {
      if (typeof key !== 'string' || key.trim() === '') return null
      if (!keys.includes(key.trim())) keys.push(key.trim())
    }
    actorKeys = Object.freeze(keys)
  }
  return {
    ...(before === undefined ? {} : { beforeSeq: before }),
    ...(after === undefined ? {} : { afterSeq: after }),
    ...(limit === undefined ? {} : { limit }),
    ...(actorKeys === undefined ? {} : { actorKeys })
  }
}

/**
 * 分页读口（24h 内）：
 * - 无游标：最近 `limit` 条；`nextBeforeSeq` 非空表示还能向前翻；
 * - `beforeSeq`：取更早一页（最多 limit 条）；
 * - `afterSeq`：取更新一页（最多 limit 条），用于实时增量不重不漏。
 * 读失败抛错；确实为空返回 `lines: []`。
 */
export function readHallStreamPage(query: HallStreamQuery = {}): HallStreamPage {
  if (loadError !== undefined) throw loadError
  pruneExpired(nowFn())
  const limit = query.limit ?? HALL_STREAM_PAGE_SIZE
  const actorKeys = query.actorKeys
  const filterByActor = (list: readonly HallLine[]): readonly HallLine[] =>
    actorKeys === undefined ? list : list.filter((line) => line.actorKey !== undefined && actorKeys.includes(line.actorKey))
  if (query.afterSeq !== undefined) {
    const newer = filterByActor(lines.filter((line) => line.seq > query.afterSeq!))
    const page = newer.slice(0, limit)
    const hasMoreAfter = newer.length > limit
    return Object.freeze({
      lines: Object.freeze(page),
      nextBeforeSeq: null,
      nextAfterSeq: hasMoreAfter ? page.at(-1)?.seq ?? null : null,
      hasMoreBefore: false,
      hasMoreAfter
    })
  }
  const candidates = filterByActor(query.beforeSeq === undefined ? lines : lines.filter((line) => line.seq < query.beforeSeq!))
  const page = candidates.slice(-limit)
  const hasMoreBefore = candidates.length > limit
  return Object.freeze({
    lines: Object.freeze(page),
    nextBeforeSeq: hasMoreBefore ? page[0]?.seq ?? null : null,
    nextAfterSeq: null,
    hasMoreBefore,
    hasMoreAfter: false
  })
}

/** 兼容旧读口：返回最近最多 100 条（24h 内），按 seq 升序。 */
export function readHallLines(): readonly HallLine[] {
  return readHallStreamPage({ limit: HALL_STREAM_PAGE_SIZE }).lines
}

/** 仅供用例：清空内存、seq 与待发推送（不删已落盘文件；重新 configure 可模拟重启读回）。 */
export function resetHallStreamForTests(): void {
  lines = []
  nextSeq = 1
  pendingMaxSeq = 0
  filePath = undefined
  log = undefined
  nowFn = () => Date.now()
  loadError = undefined
  writeBlockedLogged = false
  if (flushTimer !== undefined) clearTimeout(flushTimer)
  flushTimer = undefined
}
