/**
 * 过程事件**过 IPC 之后的形状**（渲染层契约）。
 *
 * 为什么单独一份而不是让渲染层去 import 仓储：渲染层到今天为止只依赖 `schemas/`，
 * 从没 import 过 `repositories/`（那条目录会带 `node:sqlite` 的依赖图）。所以这里只放
 * 「字段与取值」这一层，两边共用；它不是第二份实现——仓储那边用
 * `agentSessionEventWireMatchesRepository`（`AgentSessionEventService` 里）在编译期钉住两形状相同，
 * 谁改字段名，那一行就红。
 *
 * 只读：渲染层拿到的每一行都只用于展示。
 */
export type AgentSessionEventWire = {
  sessionId: string
  /** 一次启动一段；界面按它分段。 */
  runtimeEpoch: string
  /** 该 epoch 内从 0 单调递增；**顺序只认它**。 */
  seq: number
  kind: string
  turnId: string | null
  /** 观潮自己的形状（不是上游原始 JSON）。 */
  payload: Record<string, unknown>
  /** 记录时刻（UTC），不是事件发生时刻，也不是耗时。 */
  createdAt: string
}

/** 会话的一段 epoch（每次启动一段）。 */
export type AgentSessionEventEpochWire = {
  runtimeEpoch: string
  firstSeq: number
  lastSeq: number
  eventCount: number
  startedAt: string
  lastAt: string
}

/**
 * 读侧的原因码（与主进程 `AgentSessionEventsUnavailableReason` 同一组）。
 * 渲染层只能按这些码决定给什么出口：`invalid-input`/`session-not-found`/`ledger-*` 各有各的下一步。
 */
export const agentSessionEventsUnavailableReasons = [
  'invalid-input',
  'session-not-found',
  'ledger-unavailable',
  'ledger-schema-future',
  'ledger-version-unreadable',
  'ledger-read-failed'
] as const

export type AgentSessionEventsUnavailableReason = (typeof agentSessionEventsUnavailableReasons)[number]

export type AgentSessionEventsReadResult =
  | { ok: true; events: AgentSessionEventWire[] }
  | { ok: false; reason: AgentSessionEventsUnavailableReason; detail?: string }

export type AgentSessionEventEpochsReadResult =
  | {
      ok: true
      epochs: AgentSessionEventEpochWire[]
      /** 过程记录从什么时候开始（账本版本行的 updated_at）；读不出就是 null。 */
      ledgerSince: string | null
    }
  | { ok: false; reason: AgentSessionEventsUnavailableReason; detail?: string }
