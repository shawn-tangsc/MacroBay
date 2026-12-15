import type { AgentSessionEventWire } from '@platform/ai/agent-platform/schemas/sessionEventSchemas'

import { buildAgentProcessRow, type AgentProcessRow } from './agentProcessViewModel'

/**
 * 时间线的**派生事实**：哪些调用没有结果、哪条审批还在等人、有几条不认识、
 * 哪一段能折起来。全部从账本行算出来，没有新字段、没有猜测。
 *
 * 两条口径：
 * ① 「没有结果」只在**这一轮已经结束**时才判：轮次还在跑的时候没有结果是正常的，
 *    这时候说「中途停了」就是替它报丧。
 * ② 折起是**视图规则**，不是账本事实：参数是前端常量，账本里没有 `folded` 字段。
 */

/** 连续多少行工具行才折。参考数据契约 §1.6 的示例（20）。 */
export const PROCESS_FOLD_THRESHOLD = 20

export type AgentProcessApprovalState =
  | { kind: 'waiting' }
  | {
      kind: 'decided'
      decision: 'allow' | 'deny'
      decidedBy: string
      /** 从请求到裁决的毫秒数；两端任一缺就读不到（null），不拿别的字段凑。 */
      waitedMs: number | null
    }

export type AgentProcessTimelineItem =
  | {
      type: 'row'
      row: AgentProcessRow
      /** 同一 toolCallId 只有 call 没有 result，且这一轮已经结束。 */
      callWithoutResult: boolean
      approval: AgentProcessApprovalState | null
    }
  | { type: 'epoch-break' }
  | { type: 'unknown-summary'; count: number; chunkTypes: string[] }
  | { type: 'folded'; runtimeEpoch: string; fromSeq: number; toSeq: number; count: number }

function isToolRow(kind: string): boolean {
  return kind === 'tool-call' || kind === 'tool-result'
}

function readString(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key]
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function parseTime(value: string): number | null {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function buildAgentProcessTimeline(input: {
  events: readonly AgentSessionEventWire[]
  /** 当前这一段之前还有更早的段（这个会话重启过运行时）。 */
  hasOlderEpoch: boolean
}): AgentProcessTimelineItem[] {
  const events = [...input.events].sort((left, right) => left.seq - right.seq)

  const endedTurnIds = new Set<string>()
  const resultCallIds = new Set<string>()
  const approvalDecisions = new Map<string, AgentSessionEventWire>()
  const approvalRequests = new Map<string, AgentSessionEventWire>()

  for (const event of events) {
    const payload = event.payload
    if (event.kind === 'turn-end') {
      const turnId = readString(payload, 'turnId') ?? event.turnId
      if (turnId !== null) endedTurnIds.add(turnId)
    }
    if (event.kind === 'tool-result') {
      const callId = readString(payload, 'toolCallId')
      if (callId !== null) resultCallIds.add(callId)
    }
    if (event.kind === 'approval') {
      const approvalId = readString(payload, 'approvalId')
      if (approvalId === null) continue
      if (readString(payload, 'phase') === 'decision') approvalDecisions.set(approvalId, event)
      else approvalRequests.set(approvalId, event)
    }
  }

  const unknownEvents = events.filter((event) => event.kind === 'unknown')
  const unknownTypes = [...new Set(
    unknownEvents
      .map((event) => readString(event.payload, 'chunkType'))
      .filter((value): value is string => value !== null)
  )]

  const items: AgentProcessTimelineItem[] = []
  if (input.hasOlderEpoch) items.push({ type: 'epoch-break' })

  let unknownSummaryPlaced = false
  for (const event of events) {
    const row = buildAgentProcessRow(event)
    const payload = event.payload
    const callId = readString(payload, 'toolCallId')
    const callWithoutResult =
      event.kind === 'tool-call'
      && callId !== null
      && !resultCallIds.has(callId)
      && event.turnId !== null
      && endedTurnIds.has(event.turnId)

    let approval: AgentProcessApprovalState | null = null
    const approvalId = readString(payload, 'approvalId')
    if (event.kind === 'approval' && approvalId !== null) {
      const decisionEvent = approvalDecisions.get(approvalId)
      if (decisionEvent === undefined) {
        approval = { kind: 'waiting' }
      } else {
        const requestEvent = approvalRequests.get(approvalId)
        const decidedBy = readString(decisionEvent.payload, 'decidedBy') ?? 'unknown'
        const decision = readString(decisionEvent.payload, 'decision') === 'allow' ? 'allow' : 'deny'
        const requestAt = requestEvent === undefined ? null : parseTime(requestEvent.createdAt)
        const decidedAt = parseTime(decisionEvent.createdAt)
        approval = {
          kind: 'decided',
          decision,
          decidedBy,
          waitedMs: requestAt === null || decidedAt === null || decidedAt < requestAt ? null : decidedAt - requestAt
        }
      }
    }

    if (!unknownSummaryPlaced && event.kind === 'unknown') {
      unknownSummaryPlaced = true
      items.push({ type: 'unknown-summary', count: unknownEvents.length, chunkTypes: unknownTypes })
    }

    items.push({ type: 'row', row, callWithoutResult, approval })
  }

  return foldLongToolRuns(items)
}

/**
 * 连续的工具行过长就折成一行。只折 `tool-call` / `tool-result`，而且**不折不完整的调用**
 * （有调用无结果的那一行要留在外面，那是读者必须看见的事实）。
 */
function foldLongToolRuns(items: readonly AgentProcessTimelineItem[]): AgentProcessTimelineItem[] {
  const folded: AgentProcessTimelineItem[] = []
  let run: Array<Extract<AgentProcessTimelineItem, { type: 'row' }>> = []

  const flushRun = (): void => {
    if (run.length === 0) return
    const allPlainTools = run.every((item) => isToolRow(item.row.kind) && !item.callWithoutResult)
    if (allPlainTools && run.length >= PROCESS_FOLD_THRESHOLD) {
      const first = run[0]!
      const last = run[run.length - 1]!
      folded.push({
        type: 'folded',
        runtimeEpoch: first.row.runtimeEpoch,
        fromSeq: first.row.seq,
        toSeq: last.row.seq,
        count: last.row.seq - first.row.seq + 1
      })
    } else {
      folded.push(...run)
    }
    run = []
  }

  for (const item of items) {
    if (item.type === 'row' && isToolRow(item.row.kind)) {
      run.push(item)
      continue
    }
    flushRun()
    folded.push(item)
  }
  flushRun()
  return folded
}
