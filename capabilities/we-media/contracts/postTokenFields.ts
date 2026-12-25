/**
 * 帖子工作记录终态里的 token 字段（2026-12-25）。
 *
 * 群任务的房间会话日志没有 usage（只有 `group_relay` 等事件），真实用量在各参与 bot 的群会话里。
 * 平台 `readDshRoomUsage(roomId)` 按 ds-bot state.json 里这间房的 `sessions` / `segments` / `parts`
 * 映射汇总整单；读不到（房间不在 state.json、参与会话都没有 usage）就写 `tokensUnavailable: true`，
 * 不补 0。同一条记录多次写终态每次都读整单、不累加。
 *
 * 所有能写出终态的写者（业务收口、发布写回、兜底补记、重启清扫）都走这里，避免某条路径只继承
 * `running` 版 payload 而把 token 两个字段都漏掉（真机 seq=17190 成功行）。
 */
import { readDshRoomUsage } from '@platform/ai/agent/capabilities/runtime'

/** 只按 roomId 读整单；缺 roomId 或读不到 → `tokensUnavailable: true`。 */
export function terminalTokenFieldsOf(roomId: string | undefined): Readonly<Record<string, unknown>> {
  if (roomId === undefined || roomId.trim() === '') return { tokens: undefined, tokensUnavailable: true }
  const usage = readDshRoomUsage(roomId)
  return usage === undefined
    ? { tokens: undefined, tokensUnavailable: true }
    : { tokens: usage, tokensUnavailable: undefined }
}

/**
 * 写终态时要并进 payload 的 token 补丁：读不到但库里最新版已有真实 `tokens` 时保留它，
 * 不拿 unavailable 盖掉已经记下的用量。
 */
export function tokenPatchOf(
  latest: Readonly<Record<string, unknown>> | undefined,
  roomId: string | undefined
): Readonly<Record<string, unknown>> {
  const fields = terminalTokenFieldsOf(roomId)
  return fields.tokens === undefined && latest?.tokens !== undefined
    ? { tokens: latest.tokens, tokensUnavailable: undefined }
    : fields
}

/** 从 detailRef / payload 里取这一单的 roomId（拿不到就是 undefined，不猜）。 */
export function roomIdOfRecord(record: Readonly<Record<string, unknown>> | undefined): string | undefined {
  if (record === undefined) return undefined
  const direct = record.roomId
  if (typeof direct === 'string' && direct.trim() !== '') return direct.trim()
  const detailRef = record.detailRef
  if (detailRef !== null && typeof detailRef === 'object') {
    const nested = (detailRef as { roomId?: unknown }).roomId
    if (typeof nested === 'string' && nested.trim() !== '') return nested.trim()
  }
  return undefined
}
