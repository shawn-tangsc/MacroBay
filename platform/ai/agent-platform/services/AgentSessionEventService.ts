import type {
  AgentSessionEventEpochSummary,
  AgentSessionEventRecord
} from '../repositories/agentSessionEvents'
import type {
  AgentSessionEventWire,
  AgentSessionEventEpochWire
} from '../schemas/sessionEventSchemas'
import type { AgentPlatformQueryAdapters, AgentPlatformStateStore } from './agentServiceTypes'

type SameShape<Left, Right> = Left extends Right ? (Right extends Left ? true : false) : false

/**
 * 渲染层契约（`schemas/sessionEventSchemas.ts`）与仓储行必须**同一形状**。
 * 任一字段改名或类型漂移，这里就从 `true` 变成 `false`，编译直接红——不用等界面读到一半才发现。
 */
export const agentSessionEventWireMatchesRepository: SameShape<
  Omit<AgentSessionEventRecord, 'kind'>,
  Omit<AgentSessionEventWire, 'kind'>
> = true
/**
 * `kind` 故意放宽成 `string`：渲染层必须能接住自己不认识的种类（闭集不在它这边）。
 * 但仓储的闭集必须仍然可赋给渲染层的宽松类型——这条保证「不会多出一个渲染层接不住的字面量」。
 */
export const agentSessionEventKindIsAssignableToWire: AgentSessionEventRecord['kind'] extends AgentSessionEventWire['kind'] ? true : false = true
export const agentSessionEventEpochWireMatchesRepository: SameShape<AgentSessionEventEpochSummary, AgentSessionEventEpochWire> = true

/**
 * 过程事件账本的**只读**门面（给界面用）。
 *
 * 四件事在这里定死，别让调用点各自判：
 *
 * ① **空与读不到不是一回事。** 账本表不在、版本比这个 build 新、版本行读不出、查询本身抛错，
 *    四种都回 `ok: false` 加具名 `reason`；只有「查过了、这一 epoch 确实没有行」才回空数组。
 *    折成同一个 `[]` 就是把「读不到」画成「没有」。
 *
 * ② **会话先存在，事件才有意义。** 每个读法先按会话编号确认会话在库里；不在就回
 *    `session-not-found`。这就是仓库里现有的会话归属判据（`listSessionMessages` 走同一条），
 *    不另造一套权限。查询本身永远带 `sessionId`，结构上读不到别的会话。
 *
 *    **限度（2026-12-03 定，别按「权限校验」理解）**：今天 IPC 层没有调用方身份
 *    （`agentIpc.ts` 里 `_event` 一律忽略，没有窗口级归属），单用户单渲染层。所以
 *    「不能读别人的会话」是**结构隔离**——查询按 `sessionId` 切分、会话不在库里就拒——
 *    不是权限校验：任何存在于库里的会话编号都能读到。将来多窗口/多用户时再来定归属口径，
 *    那时要加的是判据，不是在这层补一个猜测。
 *    「只许读当前选中会话」明确不采用：挡掉回看历史会话，而回看正是这一版的用途。
 *
 * ③ **顺序只看 `seq`。** 上游没有序号也没有事件 id，序号由翻译层按到达顺序发；按时间排会在
 *    重连后错位。这里不重排，交给仓储的 `order by seq`。
 *
 * ④ **只读。** 这里没有任何写口：渲染层要写事件，那得是运行时自己的事（recorder 在写端）。
 */

export type AgentSessionEventsUnavailableReason =
  /** 传进来的参数不成形（空 epoch、区间不是整数）：不是「没有」，是调用错了。 */
  | 'invalid-input'
  | 'session-not-found'
  /** 账本表不存在：库没跑过建表迁移，或者库不是这个 build 建的。 */
  | 'ledger-unavailable'
  /** 库里的账本版本比这个 build 新：形状读不懂，宁可说读不了也不硬读。 */
  | 'ledger-schema-future'
  /** 账本版本那一行读不出合法版本：库坏了，不猜。 */
  | 'ledger-version-unreadable'
  | 'ledger-read-failed'

export type AgentSessionEventReadResult =
  | { ok: true; events: readonly AgentSessionEventRecord[] }
  | { ok: false; reason: AgentSessionEventsUnavailableReason; detail?: string }

export type AgentSessionEventEpochListResult =
  | { ok: true; epochs: readonly AgentSessionEventEpochSummary[]; ledgerSince: string | null }
  | { ok: false; reason: AgentSessionEventsUnavailableReason; detail?: string }

function reasonFor(error: unknown): { reason: AgentSessionEventsUnavailableReason; detail?: string } {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'ledger-missing') return { reason: 'ledger-unavailable' }
  if (code === 'future-schema') return { reason: 'ledger-schema-future' }
  if (code === 'version-unreadable') return { reason: 'ledger-version-unreadable' }
  return {
    reason: 'ledger-read-failed',
    detail: error instanceof Error ? error.message : String(error)
  }
}

export class AgentSessionEventService {
  constructor(
    private readonly store: AgentPlatformStateStore,
    private readonly queries: AgentPlatformQueryAdapters
  ) {}

  /** 一个 epoch 的全部事件，按 seq 升序。 */
  async listByEpoch(input: {
    sessionId: string
    runtimeEpoch: string
  }): Promise<AgentSessionEventReadResult> {
    const queries = this.queries.sessionEvents
    if (!queries) return { ok: false, reason: 'ledger-unavailable' }
    if (typeof input.runtimeEpoch !== 'string' || input.runtimeEpoch.trim() === '') {
      return { ok: false, reason: 'invalid-input', detail: 'runtime-epoch' }
    }
    if (!(await this.sessionExists(input.sessionId))) return { ok: false, reason: 'session-not-found' }
    return this.read(() => queries.listByEpoch(input))
  }

  /** `[fromSeq, toSeq]` 两端都含的一段（折起的一段展开时用）。 */
  async listBySeqRange(input: {
    sessionId: string
    runtimeEpoch: string
    fromSeq: number
    toSeq: number
  }): Promise<AgentSessionEventReadResult> {
    const queries = this.queries.sessionEvents
    if (!queries) return { ok: false, reason: 'ledger-unavailable' }
    if (!Number.isInteger(input.fromSeq) || !Number.isInteger(input.toSeq) || input.fromSeq > input.toSeq) {
      // 区间本身不合法不是「没有这一段」：退回给调用方一个能判对的原因，不返回空数组。
      return { ok: false, reason: 'invalid-input', detail: 'seq-range' }
    }
    if (!(await this.sessionExists(input.sessionId))) return { ok: false, reason: 'session-not-found' }
    return this.read(() => queries.listBySeqRange(input))
  }

  /**
   * 这个会话一共有几段 epoch（每次启动一段）。界面靠它画「运行时重启过，以下是新的一段」，
   * 也靠它找到重启前那一段——只读最新 epoch 的话，重启前的过程就永远翻不回去了。
   */
  async listEpochs(input: { sessionId: string }): Promise<AgentSessionEventEpochListResult> {
    const queries = this.queries.sessionEvents
    if (!queries) return { ok: false, reason: 'ledger-unavailable' }
    if (!(await this.sessionExists(input.sessionId))) return { ok: false, reason: 'session-not-found' }
    try {
      return { ok: true, epochs: queries.listEpochs(input), ledgerSince: queries.ledgerSince?.() ?? null }
    } catch (error) {
      return { ok: false, ...reasonFor(error) }
    }
  }

  private async sessionExists(sessionId: string): Promise<boolean> {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') return false
    const state = await this.store.getState()
    return state.sessions.some((session) => session.id === sessionId)
  }

  private read(read: () => readonly AgentSessionEventRecord[]): AgentSessionEventReadResult {
    try {
      return { ok: true, events: read() }
    } catch (error) {
      return { ok: false, ...reasonFor(error) }
    }
  }
}
