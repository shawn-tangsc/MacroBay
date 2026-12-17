/**
 * `agentHall.list` 的入参校验（B1 从产品 IPC 搬进通用层）：形状校验放在这里，
 * 读口不替调用方猜「你大概想查哪一段」。
 *
 * 两个游标都给＝非法请求（`cursor-conflict`）；认不出的键整条拒绝（不替调用方过滤）。
 */
import { workLogEventKinds, type WorkLogEventKind } from '../contracts/workLog'
import type { WorkLogListQueryInput } from './workLogShapes'

export type ParsedAgentHallList =
  | Readonly<{ state: 'ok'; input: WorkLogListQueryInput }>
  | Readonly<{ state: 'conflict' }>
  | Readonly<{ state: 'invalid' }>

function integerOf(value: unknown): number | undefined | null {
  if (value === undefined || value === null) return null
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined
}

function stringsOf(value: unknown): readonly string[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) return undefined
  return value as readonly string[]
}

export function parseAgentHallListInput(payload: unknown): ParsedAgentHallList {
  if (payload === undefined || payload === null) return { state: 'ok', input: {} }
  if (typeof payload !== 'object') return { state: 'invalid' }
  const raw = payload as Record<string, unknown>
  const afterSeq = integerOf(raw.afterSeq)
  const beforeSeq = integerOf(raw.beforeSeq)
  const limit = integerOf(raw.limit)
  if (afterSeq === undefined || beforeSeq === undefined || limit === undefined) return { state: 'invalid' }
  for (const key of ['reportableOnly', 'homeSentinels', 'includeUnproductive'] as const) {
    if (raw[key] !== undefined && typeof raw[key] !== 'boolean') return { state: 'invalid' }
  }
  if (afterSeq !== null && beforeSeq !== null) return { state: 'conflict' }
  const actorKeys = stringsOf(raw.actorKeys)
  const eventKinds = stringsOf(raw.eventKinds)
  if ((raw.actorKeys !== undefined && actorKeys === undefined) || (raw.eventKinds !== undefined && eventKinds === undefined)) {
    return { state: 'invalid' }
  }
  // 键集不在这里收紧到某产品的角色表：名册是开放集合（12 只 + 小弟 + 固定角色）；只拒空串。
  if (actorKeys !== undefined && actorKeys.some((key) => key.trim() === '')) return { state: 'invalid' }
  if (eventKinds !== undefined && !eventKinds.every((kind) => (workLogEventKinds as readonly string[]).includes(kind))) {
    return { state: 'invalid' }
  }
  return {
    state: 'ok',
    input: {
      ...(afterSeq === null ? {} : { afterSeq }),
      ...(beforeSeq === null ? {} : { beforeSeq }),
      ...(limit === null ? {} : { limit }),
      ...(actorKeys === undefined ? {} : { actorKeys }),
      ...(eventKinds === undefined ? {} : { eventKinds: eventKinds as readonly WorkLogEventKind[] }),
      ...(raw.reportableOnly === true ? { reportableOnly: true } : {}),
      ...(raw.homeSentinels === true ? { homeSentinels: true } : {}),
      ...(raw.includeUnproductive === true ? { includeUnproductive: true } : {})
    }
  }
}
