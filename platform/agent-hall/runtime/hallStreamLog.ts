/**
 * 殿的 zsh 监听帧：**主进程纯内存环形缓冲，不是记录**（设计 §9.5）。
 *
 * - 上限 `HALL_STREAM_LIMIT = 100`：满了丢最旧；`seq` 进程内从 1 自增，退出应用即空；
 * - 结构只有 `{ seq, at, text, parts?, roleColor?, actorKey?, routine? }`；写入只走 `appendHallLine`；
 * - **写的一刻脱敏一次**：不带 token/凭据、不带本机绝对路径、不带正文（换行抹平 + 截断上限），
 *   读口与推送都读同一份干净内容；
 * - 不落库、不建表、不迁移、不做清理；与 `workLogPolicy` 的保留参数互不引用；
 * - 推送只发 `{ maxSeq }`，按 `HALL_STREAM_COALESCE_MS` 合并节流：同一批多条只发一次。
 */
import { emitAgentHallStream } from './events'
import {
  HALL_LINE_PART_KINDS,
  hallLinePartsWithFailure,
  type HallLinePart,
  type HallLinePartKind
} from '../contracts/stream'

export { HALL_LINE_PART_KINDS, hallLinePartsWithFailure }
export type { HallLinePart, HallLinePartKind }

export const HALL_STREAM_LIMIT = 100
/** 行文本上限（截断后的长度，含省略号）：正文/长输出不许整段挤进流水。 */
export const HALL_STREAM_TEXT_LIMIT = 200
/** 推送合并窗口（约一帧）：同一窗口内多条 append 只发一次 `{ maxSeq }`。 */
export const HALL_STREAM_COALESCE_MS = 16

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
}>

const REDACTED = '[redacted]'
const PATH_REDACTED = '[path]'

/** 写的一刻脱敏：凭据/token、本机绝对路径、换行与超长正文都不进缓冲。 */
export function sanitizeHallLineText(raw: string): string {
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
  return text.length > HALL_STREAM_TEXT_LIMIT ? `${text.slice(0, HALL_STREAM_TEXT_LIMIT - 1)}…` : text
}

let lines: HallLine[] = []
let nextSeq = 1
let pendingMaxSeq = 0
let flushTimer: ReturnType<typeof setTimeout> | undefined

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

/** 写入口：唯一；只截断与脱敏，不校验业务、不落库。 */
export function appendHallLine(input: Readonly<{
  text: string
  parts?: readonly HallLinePart[]
  roleColor?: string
  actorKey?: string
  routine?: boolean
}>): HallLine {
  const text = sanitizeHallLineText(input.text)
  const parts = normalizedParts(input.parts, text)
  const roleColor = parts === undefined || typeof input.roleColor !== 'string' || input.roleColor.trim() === ''
    ? undefined
    : input.roleColor.trim()
  const actorKey = typeof input.actorKey === 'string' && input.actorKey.trim() !== ''
    ? input.actorKey.trim()
    : undefined
  const line: HallLine = Object.freeze({
    seq: nextSeq++,
    at: new Date().toISOString(),
    text,
    ...(parts === undefined ? {} : { parts }),
    ...(roleColor === undefined ? {} : { roleColor }),
    ...(actorKey === undefined ? {} : { actorKey }),
    ...(input.routine === true ? { routine: true as const } : {})
  })
  lines.push(line)
  if (lines.length > HALL_STREAM_LIMIT) lines.splice(0, lines.length - HALL_STREAM_LIMIT)
  scheduleStreamEvent(line.seq)
  return line
}

/** 读口：最近最多 100 条，按 `seq` 升序（最旧在前）。 */
export function readHallLines(): readonly HallLine[] {
  return Object.freeze(lines.slice())
}

/** 仅供用例：模拟进程重启（缓冲清空、seq 回到 1）并清掉待发的合并推送。 */
export function resetHallStreamForTests(): void {
  lines = []
  nextSeq = 1
  pendingMaxSeq = 0
  if (flushTimer !== undefined) clearTimeout(flushTimer)
  flushTimer = undefined
}
