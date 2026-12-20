import type { DatabaseSync } from 'node:sqlite'

import { slotForTriggerKey } from '@capabilities/shared-contracts'
import type { WorkLogRunContentProvider } from '@platform/agent-hall/contracts/workLogRunContent'

import { isSessionOpenTrigger } from '../analysis/sessionOpenPlanRule'
import { SESSION_OPEN_SUMMARY_MISSING, sessionOpenWorkLogSummary } from './sessionOpenWorkLog'

/**
 * 盘口成功行的内容（④ 层从产品的 `store/workLogLateRows.ts` 搬入）：
 * 取到正文前两段就写 `payload.summary`；取不到就**不写这个字段**，只留一行内部记录
 * （`SESSION_OPEN_SUMMARY_MISSING` 是诊断码，不许上屏——产品裁决 2026-12-11）。
 *
 * 另两格只存**时区无关的事实**（Chief 2026-12-15 拍口子）：`session` 从触发键推（三场闭集），
 * `queuedAt` 原样取这一跑自己的排队时刻（UTC）。「是不是迟到补跑」**不落库**：它跟着读者时区变，
 * 存下来就会出现「同一跑在殿上说否、在时间轴上说是」。那一格由殿读口按当前读者时区、
 * 用与时间轴同一个 `slotCatchUpOf` 现算。
 *
 * `focusRef` 没有生产者也没有读口，**不编、不写**——空着比造一个假引用好。
 */
export type SessionOpenRowRun = Readonly<{
  runId: string
  triggerKey: string
  /** 这一跑排队的那一刻，UTC 原值（不换算、不改写）。 */
  queuedAt: string
}>

export type SessionOpenRowContent = Readonly<{ payload: Readonly<Record<string, unknown>> }>

/** 纯投影：运行事实（触发键、排队时刻）加上摘要（前两段，若有）→ 这一行的 payload。 */
export function sessionOpenRowPayload(
  input: Readonly<{ triggerKey: string; queuedAt: string; summary?: string }>
): SessionOpenRowContent | undefined {
  const payload: Record<string, unknown> = {}
  if (input.summary !== undefined) payload.summary = input.summary
  const slot = slotForTriggerKey(input.triggerKey)
  if (slot !== null) {
    payload.session = slot
    payload.queuedAt = input.queuedAt
  }
  return Object.keys(payload).length === 0 ? undefined : { payload }
}

/**
 * 平台 `WorkLogRunContentProvider` 规范入参（W2）：写点只把它放进 provider 列表，能力不感知产品。
 * 只认三场开盘的成功运行；其余状态/触发键返回 `undefined`，沿用原产品分支的判据。
 */
export const sessionOpenWorkLogRunContentProvider: WorkLogRunContentProvider = (input) =>
  input.status === 'succeeded' && isSessionOpenTrigger(input.triggerKey)
    ? sessionOpenRowContent(input.database, { runId: input.runId, triggerKey: input.triggerKey, queuedAt: input.queuedAt })
    : undefined

export function sessionOpenRowContent(database: DatabaseSync, run: SessionOpenRowRun): SessionOpenRowContent | undefined {
  const summary = sessionOpenSummaryOf(database, run.runId)
  const content = sessionOpenRowPayload({
    triggerKey: run.triggerKey,
    queuedAt: run.queuedAt,
    ...(summary === undefined ? {} : { summary })
  })
  if (summary === undefined) {
    try {
      console.warn(JSON.stringify({ marker: 'MI_WORKLOG_SUMMARY_MISSING', runId: run.runId, reason: SESSION_OPEN_SUMMARY_MISSING }))
    } catch {
      /* 记不上也不影响这一笔 */
    }
  }
  return content
}

/** 这一跑最新那份摘要里的 `sessionNarrative`；读不到/解析不出都返回 undefined。 */
function sessionOpenSummaryOf(database: DatabaseSync, runId: string): string | undefined {
  const row = database.prepare(`select payload_json from ${'mi_analysis_summaries'} where analysis_run_id=? order by version desc limit 1`).get(runId) as { payload_json?: unknown } | undefined
  if (row === undefined || typeof row.payload_json !== 'string') return undefined
  try {
    // 摘要行存的是整份 AnalysisSummary：叙述在 `payload.sessionNarrative`，
    // 将来若把它提到顶层也照样认（两处都读，不猜）。
    const record = JSON.parse(row.payload_json) as {
      sessionNarrative?: Record<string, unknown>
      payload?: { sessionNarrative?: Record<string, unknown> }
    }
    return sessionOpenWorkLogSummary(record.payload?.sessionNarrative ?? record.sessionNarrative)
  } catch {
    return undefined
  }
}
