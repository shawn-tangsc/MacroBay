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
import { readDshRoomUsageDetail, roleKeyOfDshBotId, type DshUsageEvent } from '@platform/ai/agent/capabilities/runtime'

export type PostTokenStep = Readonly<{ index: number; actor?: string; at: string }>

/** 从记录 payload 的 `steps` 取切分时间点；形状不对就返回 undefined（不猜）。 */
export function tokenStepsOf(payload: unknown): readonly PostTokenStep[] | undefined {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const raw = (payload as { steps?: unknown }).steps
  if (!Array.isArray(raw)) return undefined
  const out: PostTokenStep[] = []
  for (const item of raw) {
    if (item === null || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    if (typeof row.index !== 'number' || typeof row.at !== 'string') continue
    out.push({ index: row.index, ...(typeof row.actor === 'string' ? { actor: row.actor } : {}), at: row.at })
  }
  return out.length === 0 ? undefined : out
}

/** 把逐次调用事件按「交付时刻」切进 9 棒：事件落在 (上一步交付, 本步交付] 就归本步。 */
function stepUsageOf(
  events: readonly (DshUsageEvent & Readonly<{ botId?: string }>)[],
  steps: readonly PostTokenStep[] | undefined
): Readonly<{ steps: readonly Readonly<Record<string, unknown>>[]; complete: boolean; reason?: string }> | undefined {
  if (steps === undefined || steps.length === 0) return undefined
  const timed = steps
    .map((step) => ({ step, atMs: Date.parse(step.at) }))
    .filter((entry) => Number.isFinite(entry.atMs))
    .sort((left, right) => left.atMs - right.atMs)
  if (timed.length === 0) return undefined
  const withTime = events.filter((event) => typeof event.at === 'number' && Number.isFinite(event.at))
  if (events.length === 0) return undefined
  const untimed = withTime.length < events.length
  const buckets = new Map<number, { step: PostTokenStep; calls: number; input: number; output: number; cached: number }>()
  for (const { step } of timed) buckets.set(step.index, { step, calls: 0, input: 0, output: 0, cached: 0 })
  for (const event of withTime) {
    const at = event.at ?? 0
    const holder = timed.find((entry) => at <= entry.atMs) ?? timed[timed.length - 1]!
    const bucket = buckets.get(holder.step.index)!
    bucket.calls += 1
    bucket.input += event.input ?? 0
    bucket.output += event.output ?? 0
    bucket.cached += event.cached ?? 0
  }
  return {
    steps: [...buckets.values()].map((bucket) => Object.freeze({
      index: bucket.step.index,
      ...(bucket.step.actor === undefined ? {} : { actor: bucket.step.actor }),
      calls: bucket.calls,
      input: bucket.input,
      output: bucket.output,
      cached: bucket.cached
    })),
    complete: !untimed,
    ...(untimed ? { reason: 'events-untimed' } : {})
  }
}

/** 只按 roomId 读整单（+ 按角色、按棒）；缺 roomId 或读不到 → `tokensUnavailable: true` + 原因码。 */
export function terminalTokenFieldsOf(
  roomId: string | undefined,
  steps?: readonly PostTokenStep[]
): Readonly<Record<string, unknown>> {
  if (roomId === undefined || roomId.trim() === '') {
    return { tokens: undefined, tokensUnavailable: true, tokensReason: 'room-id-missing' }
  }
  const detail = readDshRoomUsageDetail(roomId)
  if (detail.state === 'unavailable') {
    return { tokens: undefined, tokensUnavailable: true, tokensReason: detail.reasonCode }
  }
  const byStep = stepUsageOf(detail.events, steps)
  const byMemberMap: Record<string, { input?: number; output?: number; cached?: number; calls: number }> = {}
  for (const [botId, usage] of Object.entries(detail.byMember)) {
    const key = roleKeyOfDshBotId(botId) ?? 'other'
    const previous = byMemberMap[key]
    if (previous === undefined) byMemberMap[key] = { ...usage }
    else {
      byMemberMap[key] = {
        ...(previous.input === undefined && usage.input === undefined ? {} : { input: (previous.input ?? 0) + (usage.input ?? 0) }),
        ...(previous.output === undefined && usage.output === undefined ? {} : { output: (previous.output ?? 0) + (usage.output ?? 0) }),
        ...(previous.cached === undefined && usage.cached === undefined ? {} : { cached: (previous.cached ?? 0) + (usage.cached ?? 0) }),
        calls: previous.calls + usage.calls
      }
    }
  }
  const byMember = Object.keys(byMemberMap).length === 0 ? undefined : byMemberMap
  return {
    tokens: {
      ...detail.usage,
      ...(byMember === undefined ? {} : { byMember }),
      ...(byStep === undefined ? {} : { steps: byStep.steps, stepsComplete: byStep.complete, ...(byStep.reason === undefined ? {} : { stepsReason: byStep.reason }) })
    },
    tokensUnavailable: undefined,
    tokensReason: undefined
  }
}

/**
 * 写终态时要并进 payload 的 token 补丁：读不到但库里最新版已有真实 `tokens` 时保留它，
 * 不拿 unavailable 盖掉已经记下的用量。
 */
export function tokenPatchOf(
  latest: Readonly<Record<string, unknown>> | undefined,
  roomId: string | undefined,
  steps?: readonly PostTokenStep[]
): Readonly<Record<string, unknown>> {
  const fields = terminalTokenFieldsOf(roomId, steps)
  const latestTokens = latest?.tokens !== null && typeof latest?.tokens === 'object' && !Array.isArray(latest.tokens)
    ? latest.tokens as Record<string, unknown>
    : undefined
  if (fields.tokens !== undefined && latestTokens !== undefined) {
    const current = fields.tokens as Record<string, unknown>
    if (current.steps === undefined && latestTokens.steps !== undefined) current.steps = latestTokens.steps
    if (current.byMember === undefined && latestTokens.byMember !== undefined) current.byMember = latestTokens.byMember
  }
  return fields.tokens === undefined && latest?.tokens !== undefined
    ? { tokens: latest.tokens, tokensUnavailable: undefined, tokensReason: undefined }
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
