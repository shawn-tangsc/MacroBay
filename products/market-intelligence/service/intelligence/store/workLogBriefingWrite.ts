import type { DatabaseSync } from 'node:sqlite'

import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'

/**
 * 日报在殿上那一行的**内容与补记策略**（2026-12-11 从 `workLogWritePoints.ts` 抽出来：
 * 那份文件已到 500 行门禁，而这里只做一件事）。
 *
 * 两条规矩来自当天评审：
 * - 标题只带参数、摘要只带计数（句子与拼法归殿上那份文案表）；
 * - 「已经有行」不等于「已经有内容」：2026-12-11 之前的写点只写 `{}`，遇到这种行**补一条 revision**，
 *   不原地 UPDATE（一行 = 一次状态变化，旧行留着是「当时只写了打卡」的证据）。
 */
export type WorkLogBriefingContent = Readonly<{
  titleParams?: Readonly<Record<string, string | number>>
  payload?: Readonly<Record<string, unknown>>
}>

export type BriefingWriteDecision = 'write' | 'repair' | 'skip'

/**
 * 这一条链该不该写：没有行 → 写；有行但最近一行内容为空 → 补一条 revision；有内容 → 跳过（幂等）。
 *
 * 只读这一张表，不改任何行；真正的写入留给调用方（那里才有写者与活动上下文）。
 */
export function briefingWriteDecision(database: DatabaseSync, workKey: string): BriefingWriteDecision {
  const rows = database.prepare(
    `select title_params_json, payload_json from ${workLogPolicy.table} where work_key=? order by revision desc limit 1`
  ).all(workKey) as Array<{ title_params_json?: string | null; payload_json?: string | null }>
  const latest = rows[0]
  if (latest === undefined) return 'write'
  const empty = (value: string | null | undefined): boolean =>
    value === undefined || value === null || value === '' || value === '{}' || value === 'null'
  // `payload.completeness` 是写者自己加的账簿（缺对象/缺摘要/缺证据），不是内容。
  // 只看它会把「只有打卡的行」当成有内容，于是旧行永远补不上（2026-12-15：e 条用例红的根因）。
  const payloadKeys = keysOf(latest.payload_json)
  const hasContent = payloadKeys.some((key) => key !== 'completeness')
  return empty(latest.title_params_json) && !hasContent ? 'repair' : 'skip'
}

/** 解析 payload 的键；读不出来就当没有键（保守地走「无需补记」以外的判断，交给上层）。 */
function keysOf(raw: string | null | undefined): readonly string[] {
  if (typeof raw !== 'string' || raw === '' || raw === '{}') return Object.freeze([])
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.keys(parsed as Record<string, unknown>)
      : Object.freeze([])
  } catch {
    return Object.freeze([])
  }
}

/**
 * 启动补记的循环（W4/W5 共用）：一条一条补、已存在就跳过，扫到边界留具名日志。
 *
 * 从 `workLogWritePoints.ts` 抽出来的是**循环**，写者与幂等判断仍由调用方给——这里不认识库结构。
 */
export function runBackfill(input: Readonly<{
  kind: 'briefing' | 'broadcast'
  entries: readonly Readonly<{ key: string; occurredAt: string; failureCode?: string; content?: WorkLogBriefingContent }>[]
  window?: Readonly<{ limit: number; scanned: number; oldestAt?: string | null }>
  write: (entry: Readonly<{ key: string; occurredAt: string; failureCode?: string; content?: WorkLogBriefingContent }>) => boolean
}>): number {
  let written = 0
  for (const entry of input.entries) {
    if (input.write(entry)) written += 1
  }
  if (input.window !== undefined && input.window.scanned >= input.window.limit) {
    console.warn('MI_WORK_LOG_BACKFILL_WINDOW_REACHED', {
      kind: input.kind, scanned: input.window.scanned, limit: input.window.limit, oldestAt: input.window.oldestAt ?? null
    })
  }
  return written
}
