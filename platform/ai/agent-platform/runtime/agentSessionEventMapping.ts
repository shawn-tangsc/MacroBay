import { createHash } from 'node:crypto'

import type { AgentSessionEventKind } from '../repositories/agentSessionEvents'
import { isChannelSession } from './channelToolApproval'
import type { AgentRuntimeSessionChunk } from './runtimeTypes'

/**
 * 过程事件账本：驱动 chunk → 账本事件的翻译（r49 技术设计 §3.2 / §3.3）。
 *
 * 这一层是**纯函数**：不碰库、不看时间、不分配序号。同一个 chunk 进来永远得到同一份
 * `{ kind, payload }`，所以映射可以单独测，写入层的幂等与顺序问题也不会混进这里。
 *
 * 三条口径写死在映射里，不留给调用方猜：
 *
 * ① **账本记的是「发生了什么」，不是「界面上滚了什么」。** 逐字文本与思考流给界面用，
 *    不落账本：一次回答会写几百行，而且读者真正读到的整段文本在轮末才定稿
 *    （`assistant-text` 由 `recordTurnEnd` 记，不在 chunk 里记）。
 *
 * ② **工具的输出/输入只留摘要 + 长度 + 哈希**（§3.1「不入库的东西」）。完整输出可能几 MB，
 *    整段落库会让库不可控。摘要永远拿得到：序列化失败也不许抛（一个循环引用的工具输出
 *    不能把这一轮打断）。
 *
 * ③ **审批事件不从这里出。** `tool-approval-request` / `tool-approval-resolved` 两种 chunk
 *    返回 `null`：审批的唯一记录点是运行时的 `requestToolApproval` / 裁决路径，那里才知道
 *    「谁裁决的、按什么理由」。两处都记会得到同一件事两行账。
 *
 * 没有生产者的种类（`compaction`、`reader-input`、`upstream-request`、`session-state`）这里
 * **一行都不写**：压缩还没验证、插话与逐次上游请求今天拿不到可信信号，先留位不造假。
 */

export type AgentSessionLedgerEventDraft = {
  kind: AgentSessionEventKind
  payload: Record<string, unknown>
}

/** 一轮是被谁触发的。闭集，新增调度入口必须回来加分支。 */
export type AgentSessionTurnCause = 'reader' | 'channel' | 'scheduled'

/** `tool-result.status` 的闭集：两个来源的写法不同，账本里只留一套。 */
export type AgentSessionToolResultStatus = 'ok' | 'error' | 'denied' | 'timeout' | 'cancelled'

/** 摘要留多少字。超出的部分只留长度与哈希。 */
const LEDGER_PREVIEW_LIMIT = 2000

export type AgentSessionLedgerSummary = {
  preview: string
  length: number
  truncated: boolean
  sha256: string
}

function serializeForLedger(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === undefined) return ''
  try {
    const serialized = JSON.stringify(value)
    if (typeof serialized === 'string') return serialized
  } catch {
    // 循环引用、代理对象之类的值：摘要必须永远拿得到，不许把一个工具输出变成一轮的失败。
  }
  return String(value)
}

export function summarizeForLedger(value: unknown): AgentSessionLedgerSummary {
  const text = serializeForLedger(value)
  return {
    preview: text.length > LEDGER_PREVIEW_LIMIT ? text.slice(0, LEDGER_PREVIEW_LIMIT) : text,
    length: text.length,
    truncated: text.length > LEDGER_PREVIEW_LIMIT,
    sha256: createHash('sha256').update(text).digest('hex')
  }
}

/**
 * 这一轮是谁触发的。
 *
 * 今天只有三个入口会调 `AgentSessionRuntimeService.sendMessage`，所以这一格是可穷举的：
 *   手机通道    `ChannelInboundExecutionCoordinator` 分发前 `markChannelSession`（已在跑）
 *   定时任务    `AgentTaskDispatchService` 用 `createId('task-dispatch')` 生成 runId
 *   其余        渲染层 IPC（读者自己发的）
 *
 * 定时任务那条是**调用方的既有约定**，不是上游给的信号。新增第四种入口时这里必须加分支，
 * 否则它会落成 `reader`——而「这轮是谁跑的」正是读者分不清的那件事。
 */
export function resolveAgentSessionTurnCause(input: {
  sessionId: string
  runId: string | null
}): AgentSessionTurnCause {
  if (isChannelSession(input.sessionId)) return 'channel'
  if (input.runId !== null && input.runId.startsWith('task-dispatch-')) return 'scheduled'
  return 'reader'
}

function mapProductToolResultStatus(status: string): {
  status: AgentSessionToolResultStatus
  rawStatus?: string
} {
  switch (status) {
    case 'completed':
      return { status: 'ok' }
    case 'failed':
      return { status: 'error' }
    case 'denied':
      return { status: 'denied' }
    case 'timeout':
      return { status: 'timeout' }
    case 'cancelled':
      return { status: 'cancelled' }
    default:
      // 产品工具新加了一个我们没见过的终态：闭集不许长出新值，但原值也不许丢，
      // 所以归一成 error 并把原值留在 rawStatus 里——读者能看出这是「不认识」而不是「坏了」。
      return { status: 'error', rawStatus: status }
  }
}

export function mapRuntimeChunkToLedgerEvent(
  chunk: AgentRuntimeSessionChunk
): AgentSessionLedgerEventDraft | null {
  switch (chunk.type) {
    // 流式文本：轮末整段才记（见 recordTurnEnd → assistant-text）。
    case 'assistant-text-update':
      return null

    // 思考流属于界面的推理视图，不是过程事实，也不在 12 类里。
    case 'reasoning-start':
    case 'reasoning-delta':
    case 'reasoning-end':
      return null

    // 参数是流式回填的：「开始」的判据是 input-available（那一刻输入已完整）。
    // 逐个 delta 落库只会把一次调用记成几十行。
    case 'tool-input-start':
    case 'tool-input-delta':
      return null

    // 审批只由运行时那两个方法记（单一记录点），chunk 这条路不重复记。
    case 'tool-approval-request':
    case 'tool-approval-resolved':
      return null

    case 'tool-input-available':
      return {
        kind: 'tool-call',
        payload: {
          source: 'runtime',
          toolCallId: chunk.toolCallId,
          toolName: chunk.toolName,
          input: summarizeForLedger(chunk.input)
        }
      }

    case 'tool-output-available':
      return {
        kind: 'tool-result',
        payload: {
          source: 'runtime',
          toolCallId: chunk.toolCallId,
          status: 'ok',
          output: summarizeForLedger(chunk.output)
        }
      }

    case 'tool-output-error':
      return {
        kind: 'tool-result',
        payload: {
          source: 'runtime',
          toolCallId: chunk.toolCallId,
          status: 'error',
          error: summarizeForLedger(chunk.errorText)
        }
      }

    case 'tool-output-denied':
      return {
        kind: 'tool-result',
        payload: {
          source: 'runtime',
          toolCallId: chunk.toolCallId,
          status: 'denied',
          message: chunk.message
        }
      }

    case 'product-tool-call-start':
      return {
        kind: 'tool-call',
        payload: {
          source: 'product',
          toolCallId: chunk.toolCallId,
          toolName: chunk.toolName,
          productId: chunk.productId,
          ...(chunk.asOf === undefined ? {} : { asOf: chunk.asOf })
        }
      }

    case 'product-tool-call-finish': {
      const normalized = mapProductToolResultStatus(chunk.status)
      return {
        kind: 'tool-result',
        payload: {
          source: 'product',
          toolCallId: chunk.toolCallId,
          status: normalized.status,
          ...(normalized.rawStatus === undefined ? {} : { rawStatus: normalized.rawStatus }),
          ...(chunk.durationMs === undefined ? {} : { durationMs: chunk.durationMs }),
          ...(chunk.outputHash === undefined ? {} : { outputHash: chunk.outputHash }),
          ...(chunk.errorCode === undefined ? {} : { errorCode: chunk.errorCode })
        }
      }
    }

    // 控制信号（版本、崩溃、被截断……）是诊断，不是某一步工具动作。
    // 认不出的 subtype 也照样落这一行并带上 subtype：不许丢、不许当没发生。
    case 'runtime-control':
      return {
        kind: 'runtime-diagnostic',
        payload: {
          source: chunk.source,
          subtype: chunk.subtype,
          ...(chunk.message === undefined ? {} : { message: chunk.message })
        }
      }

    default: {
      // 编译期锚：新增一种 chunk 却不给它一个 kind，这里会 type error。
      // 运行期兜底：落 unknown 并带上原始 type，仍然不许静默丢掉。
      const unexpected: never = chunk
      const chunkType = (unexpected as { type?: unknown }).type
      return {
        kind: 'unknown',
        payload: { chunkType: typeof chunkType === 'string' ? chunkType : null }
      }
    }
  }
}
