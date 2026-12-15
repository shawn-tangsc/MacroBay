import type { StatusPillTone } from '@platform/ui/components/status-pill'

import type { AgentSessionEventWire } from '@platform/ai/agent-platform/schemas/sessionEventSchemas'

/**
 * 过程流的时间线模型（B 版左索引 + 右详情）。纯函数：只吃账本行，不碰 IPC、不看时钟。
 *
 * 三条口径写在这里，组件不再各自判：
 *
 * ① **状态点是「这一步的结果」，不是「这一步在跑」。** 只有 `tool-result.status` 与
 *    `turn-end.outcome` 有终态；`tool-call`、`turn-start` 这类行**没有状态**，索引上不画点——
 *    画一个灰点等于说「它卡住了」，那是我们不知道的事。
 *
 * ② **读不到的东西不补。** 产品工具没有输出摘要（只有哈希与时长），就不写「没有输出」；
 *    输入摘要只有 runtime 工具才有，产品工具那一行就整行不出现。字段缺 = 不画，不是写空。
 *
 * ③ **文案只给键。** 这里返回 `labelKey` 与「数据值」（工具名、模型名、状态词），
 *    句子由调用点用文案表解析；`data` 原样给，不在这里拼中文或英文。
 */

export type AgentProcessStatus = {
  labelKey: string
  tone: StatusPillTone
}

export type AgentProcessField = {
  labelKey: string
  /** 数据值（工具名、模型 id、毫秒数）：原样显示，不当文案解析。 */
  value?: string
  /** 文案键（来源、原因这类是句子而不是数据）：由调用点用文案表解析。 */
  valueKey?: string
}

export type AgentProcessRow = {
  seq: number
  runtimeEpoch: string
  kind: string
  /** 索引行标题的键（「调用工具」这类）。 */
  titleKey: string
  /** 标题后面跟的数据值：工具名、模型 id、诊断 subtype、不认识的类型名。 */
  subject: string | null
  /** 标题后面跟的是文案键时用它（例如「读者发起」），与 `subject` 二选一。 */
  subjectKey: string | null
  /** 这一行有没有终态。null = 这一步还没有结果（不画点）。 */
  status: AgentProcessStatus | null
  did: AgentProcessField[]
  got: AgentProcessField[]
  state: AgentProcessField[]
}

const CAUSE_KEYS: Record<string, string> = {
  reader: 'processFlow.cause.reader',
  channel: 'processFlow.cause.channel',
  scheduled: 'processFlow.cause.scheduled'
}

const STATUS_BY_TOOL_RESULT: Record<string, AgentProcessStatus> = {
  ok: { labelKey: 'processFlow.status.ok', tone: 'ok' },
  error: { labelKey: 'processFlow.status.error', tone: 'bad' },
  denied: { labelKey: 'processFlow.status.denied', tone: 'warn' },
  timeout: { labelKey: 'processFlow.status.timeout', tone: 'warn' },
  cancelled: { labelKey: 'processFlow.status.cancelled', tone: 'muted' }
}

const STATUS_BY_TURN_OUTCOME: Record<string, AgentProcessStatus> = {
  success: { labelKey: 'processFlow.status.success', tone: 'ok' },
  paused: { labelKey: 'processFlow.status.paused', tone: 'warn' },
  error: { labelKey: 'processFlow.status.failed', tone: 'bad' }
}

function readString(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key]
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function readNumber(payload: Record<string, unknown>, key: string): number | null {
  const value = payload[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** 摘要对象：`{ preview, length, truncated, sha256 }`，只有 runtime 工具有。 */
function readSummary(payload: Record<string, unknown>, key: string): {
  preview: string
  length: number
  truncated: boolean
} | null {
  const raw = payload[key]
  if (raw === null || typeof raw !== 'object') return null
  const summary = raw as { preview?: unknown; length?: unknown; truncated?: unknown }
  if (typeof summary.preview !== 'string') return null
  return {
    preview: summary.preview,
    length: typeof summary.length === 'number' ? summary.length : summary.preview.length,
    truncated: summary.truncated === true
  }
}

function toolNameOf(payload: Record<string, unknown>): string | null {
  return readString(payload, 'toolName')
}

function sourceKeyOf(payload: Record<string, unknown>): string | null {
  const source = payload.source
  if (source === 'runtime') return 'processFlow.source.runtime'
  if (source === 'product') return 'processFlow.source.product'
  return null
}

function buildToolFields(payload: Record<string, unknown>): AgentProcessField[] {
  const fields: AgentProcessField[] = []
  const tool = toolNameOf(payload)
  if (tool !== null) fields.push({ labelKey: 'processFlow.fields.tool', value: tool })
  const product = readString(payload, 'productId')
  if (product !== null) fields.push({ labelKey: 'processFlow.fields.product', value: product })
  const callId = readString(payload, 'toolCallId')
  if (callId !== null) fields.push({ labelKey: 'processFlow.fields.callId', value: callId })
  return fields
}

/**
 * 一行账本 → 一行时间线。
 * 没有终态的行 `status = null`（索引不画点）；详情里「拿到什么」缺就整行不出现。
 */
export function buildAgentProcessRow(event: AgentSessionEventWire): AgentProcessRow {
  const payload = event.payload
  const base = {
    seq: event.seq,
    runtimeEpoch: event.runtimeEpoch,
    kind: event.kind
  }

  switch (event.kind) {
    case 'turn-start': {
      const cause = readString(payload, 'cause')
      const causeKey = cause === null ? null : CAUSE_KEYS[cause] ?? null
      return {
        ...base,
        titleKey: 'processFlow.kind.turnStart',
        subject: null,
        subjectKey: causeKey,
        status: null,
        did: causeKey === null ? [] : [{ labelKey: 'processFlow.fields.outcome', valueKey: causeKey }],
        got: [],
        state: []
      }
    }
    case 'turn-end': {
      const outcome = readString(payload, 'outcome')
      const status = outcome === null ? null : STATUS_BY_TURN_OUTCOME[outcome] ?? null
      const stopReason = readString(payload, 'stopReasonMessage') ?? readString(payload, 'stopReasonKind')
      const error = readSummary(payload, 'error')
      const state: AgentProcessField[] = []
      if (outcome !== null) state.push({ labelKey: 'processFlow.fields.outcome', value: outcome })
      if (stopReason !== null) state.push({ labelKey: 'processFlow.fields.subtype', value: stopReason })
      return {
        ...base,
        titleKey: 'processFlow.kind.turnEnd',
        subject: outcome,
        subjectKey: null,
        status,
        did: [],
        got: error === null ? [] : [{ labelKey: 'processFlow.detail.got', value: error.preview }],
        state
      }
    }
    case 'assistant-text': {
      const text = readString(payload, 'text') ?? ''
      const model = readString(payload, 'modelId')
      return {
        ...base,
        titleKey: 'processFlow.kind.assistantText',
        subject: model,
        subjectKey: null,
        status: null,
        did: model === null ? [] : [{ labelKey: 'processFlow.fields.model', value: model }],
        got: text === '' ? [] : [{ labelKey: 'processFlow.detail.got', value: text }],
        state: []
      }
    }
    case 'tool-call': {
      const summary = readSummary(payload, 'input')
      return {
        ...base,
        titleKey: 'processFlow.kind.toolCall',
        subject: toolNameOf(payload),
        subjectKey: null,
        status: null,
        did: buildToolFields(payload),
        got: summary === null ? [] : [{ labelKey: 'processFlow.detail.got', value: summary.preview }],
        state: sourceKeyOf(payload) === null
          ? []
          : [{ labelKey: 'processFlow.fields.tool', valueKey: sourceKeyOf(payload) as string }]
      }
    }
    case 'tool-result': {
      const status = readString(payload, 'status')
      const output = readSummary(payload, 'output')
      const error = readSummary(payload, 'error')
      const message = readString(payload, 'message')
      const durationMs = readNumber(payload, 'durationMs')
      const errorCode = readString(payload, 'errorCode')
      const outputHash = readString(payload, 'outputHash')
      const got: AgentProcessField[] = []
      if (output !== null) got.push({ labelKey: 'processFlow.detail.got', value: output.preview })
      else if (error !== null) got.push({ labelKey: 'processFlow.detail.got', value: error.preview })
      else if (message !== null) got.push({ labelKey: 'processFlow.detail.got', value: message })
      // 产品工具只给哈希：写「输出已记录」而不是「没有输出」（没有说的是另一件事）。
      else if (outputHash !== null) got.push({ labelKey: 'processFlow.detail.got', value: outputHash })
      const state: AgentProcessField[] = []
      if (status !== null) state.push({ labelKey: 'processFlow.fields.outcome', value: status })
      if (durationMs !== null) state.push({ labelKey: 'processFlow.fields.duration', value: `${durationMs} ms` })
      if (errorCode !== null) state.push({ labelKey: 'processFlow.fields.errorCode', value: errorCode })
      return {
        ...base,
        titleKey: 'processFlow.kind.toolResult',
        subject: status,
        subjectKey: null,
        status: status === null ? null : STATUS_BY_TOOL_RESULT[status] ?? null,
        did: buildToolFields(payload),
        got,
        state
      }
    }
    case 'approval': {
      const phase = readString(payload, 'phase')
      const decision = readString(payload, 'decision')
      const decidedBy = readString(payload, 'decidedBy')
      const message = readString(payload, 'message')
      const isDecision = phase === 'decision'
      const state: AgentProcessField[] = []
      if (decision !== null) state.push({ labelKey: 'processFlow.fields.approval', value: decision })
      if (decidedBy !== null) state.push({ labelKey: 'processFlow.fields.approval', value: decidedBy })
      if (message !== null) state.push({ labelKey: 'processFlow.detail.got', value: message })
      return {
        ...base,
        titleKey: isDecision ? 'processFlow.kind.approvalDecision' : 'processFlow.kind.approvalRequest',
        subject: toolNameOf(payload),
        subjectKey: null,
        status: null,
        did: buildToolFields(payload),
        got: [],
        state
      }
    }
    case 'runtime-diagnostic': {
      const subtype = readString(payload, 'subtype') ?? readString(payload, 'source')
      const message = readString(payload, 'message')
      return {
        ...base,
        titleKey: 'processFlow.kind.runtimeDiagnostic',
        subject: subtype,
        subjectKey: null,
        status: null,
        did: [],
        got: message === null ? [] : [{ labelKey: 'processFlow.detail.got', value: message }],
        state: []
      }
    }
    case 'unknown': {
      const chunkType = readString(payload, 'chunkType')
      return {
        ...base,
        titleKey: 'processFlow.kind.unknown',
        subject: chunkType,
        subjectKey: null,
        status: null,
        did: [],
        got: [],
        state: []
      }
    }
    default:
      return {
        ...base,
        titleKey: 'processFlow.kind.other',
        subject: event.kind,
        subjectKey: null,
        status: null,
        did: [],
        got: [],
        state: []
      }
  }
}

export function buildAgentProcessRows(events: readonly AgentSessionEventWire[]): AgentProcessRow[] {
  return [...events]
    .sort((left, right) => left.seq - right.seq)
    .map((event) => buildAgentProcessRow(event))
}
