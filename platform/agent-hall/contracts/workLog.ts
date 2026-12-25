/**
 * 殿工作记录（`mi_work_log`）的**共同信封**——通用层版本。
 *
 * 迁移来源：产品侧的旧契约（H 阶段，2026-12-17；旧路径留薄壳到 C8）。
 * 与产品版的唯一差别：**不认任何具体角色**。`actorKey` 是字符串，能不能写由名册端口判
 * （`actorRoster.ts`），怎么渲染由声明注册表判（`actorDeclarations.ts`），这里只放信封与状态机。
 *
 * 三条硬约束（沿用）：
 * 1. 一行 = **一次状态变化**（同一次工作 `workKey` 相同、`revision` 递增），不原地 UPDATE；
 * 2. `status` 与事件的配对由 SQL CHECK 钉死，非法值在库里就进不来；
 * 3. 行标题只存键与参数，不存句子；`payload` 是写方自己的结构，不与别人共用一套写法。
 */
import type { LocalizedText } from '../../product-manifest'

/** 一次工作的六类动作（用户 2026-12-17：开始、完成、停了、交接都要留痕，统一入口）。 */
export const workLogActions = ['start', 'update', 'handoff', 'finish', 'stop', 'fail'] as const
export type WorkLogAction = (typeof workLogActions)[number]

/**
 * 统一生命周期：六类动作都落在这七个状态上，不再按事件类型各有一套。
 *
 * `skipped`（条件不成立、没干活）与 `refused`（驳回，是不干活的正常判断，不是失败）保留，
 * 但它们是**同一套状态机里的终态**，不是另一张表。
 */
export const workLogLifecycleStatuses = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'stopped',
  'skipped',
  'refused'
] as const
export type WorkLogLifecycleStatus = (typeof workLogLifecycleStatuses)[number]

/** 动作 → 状态 的唯一映射。`start` 首次从 `queued` 起，之后一律 `running`。 */
export const WORK_LOG_ACTION_STATUS: Readonly<Record<WorkLogAction, WorkLogLifecycleStatus>> = Object.freeze({
  start: 'running',
  update: 'running',
  handoff: 'running',
  finish: 'succeeded',
  stop: 'stopped',
  fail: 'failed'
})

/**
 * 旧事件的旧状态值 → 新生命周期的映射（迁移判据可跑红：旧闭集里每个值都要在这里）。
 * `recorded` 是「只记事件」，语义等于办成了；`abandoned` 是「开始过、没产出、没出错」＝停了。
 */
export const LEGACY_WORK_LOG_STATUS_MAP: Readonly<Record<string, WorkLogLifecycleStatus>> = Object.freeze({
  queued: 'queued',
  skipped: 'skipped',
  recorded: 'succeeded',
  running: 'running',
  succeeded: 'succeeded',
  failed: 'failed',
  refused: 'refused',
  abandoned: 'stopped',
  stopped: 'stopped'
})

/**
 * 事件类型闭集。
 *
 * 前三种是历史行（旧写入路径留下的，读侧要能解释）；`work` 是**新写入的统一类型**：
 * 六类动作都落成 `work`，状态走统一生命周期。不在旧类型上硬塞新状态，是为了让历史行与
 * 新行各自可解释——迁移不改写老行。
 */
export const workLogEventKinds = ['rule-trigger', 'ai-action', 'web-backfill', 'work'] as const
export type WorkLogEventKind = (typeof workLogEventKinds)[number]

export const workLogRuleTriggerStatuses = ['queued', 'skipped', 'recorded'] as const
export type WorkLogRuleTriggerStatus = (typeof workLogRuleTriggerStatuses)[number]
export const workLogAiActionStatuses = ['running', 'succeeded', 'failed', 'refused', 'abandoned'] as const
export type WorkLogAiActionStatus = (typeof workLogAiActionStatuses)[number]
export const workLogWebBackfillStatuses = ['succeeded', 'failed'] as const
export type WorkLogWebBackfillStatus = (typeof workLogWebBackfillStatuses)[number]

/** 旧行里出现过的全部状态值（迁移与守卫按它做闭集校验）。 */
export type WorkLogStatus =
  | WorkLogRuleTriggerStatus
  | WorkLogAiActionStatus
  | WorkLogWebBackfillStatus
  | WorkLogLifecycleStatus

/** 新写入用的统一事件类型。 */
export const WORK_LOG_UNIFIED_EVENT_KIND = 'work' as const

/**
 * 结论正文进工作记录 payload 的保留键（S5 §9.5）：整份结论存这里。
 * 与各写方自己的 payload 字段并列，不覆盖它们的键。
 */
export const WORK_LOG_ANALYSIS_SUMMARY_KEY = 'analysisSummary' as const

/**
 * 写点的统一状态词（A3a）：新行一律写生命周期状态（`stopped`/`succeeded`/`running`/…）。
 *
 * 入参可以是旧状态词（`abandoned`/`recorded`/…）或已经是新词；认不出的直接抛——
 * 宁可在写点炸，也不往库里写一个 CHECK 不认的状态。历史行不改写，读侧仍按
 * `LEGACY_WORK_LOG_STATUS_MAP` 理解旧词。
 */
export function unifiedWriteStatusOf(status: string): WorkLogLifecycleStatus {
  const mapped = LEGACY_WORK_LOG_STATUS_MAP[status]
  if (mapped === undefined) throw new Error(`agent-hall: unknown work log status: ${status}`)
  return mapped
}

export function workLogStatusesOf(kind: WorkLogEventKind): readonly WorkLogStatus[] {
  if (kind === 'rule-trigger') return workLogRuleTriggerStatuses
  if (kind === 'web-backfill') return workLogWebBackfillStatuses
  if (kind === WORK_LOG_UNIFIED_EVENT_KIND) return workLogLifecycleStatuses
  return workLogAiActionStatuses
}

/** 运行被中断或过期后补记结束行的细原因码：这类结束的行 `occurred_at` 用运行开始时刻，不是补记时刻。 */
export const RECONCILED_RUN_DETAIL_CODES: readonly string[] = ['runtime-stopped', 'run-stalled', 'restart-expired']

/** 写点编号：W7＝上网取证（补共识/时刻/官网），与 W4/W5 同为跨库事后补记。 */
export const workLogWritePoints = ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7'] as const
export type WorkLogWritePoint = (typeof workLogWritePoints)[number]

/** 记录里某一格**缺席**时落哪个词（四态口径；`available` 是「在」，不在这张表里）。 */
export const workLogFieldMissingStates = ['empty', 'unavailable', 'not-in-window', 'not-applicable'] as const
export type WorkLogFieldMissingState = (typeof workLogFieldMissingStates)[number]

/** `detailRef` 允许指向的东西；只放指针，不复制读数。 */
export const workLogDetailRefKinds = [
  'run',
  'snapshot',
  'summary',
  'edition',
  'broadcast',
  'table-row',
  'web-backfill'
] as const
export type WorkLogDetailRefKind = (typeof workLogDetailRefKinds)[number]

export type WorkLogPayloadField = Readonly<{
  /** 字段名：写方自己结构里的那个键。 */
  name: string
  /** 这一格记什么；只记引用与判定，不复制读数。 */
  records: string
  /** 缺席时落哪个词，读侧据此区分「没有」与「读不到」。 */
  whenMissing: WorkLogFieldMissingState
  /** 给读者看的两语句子键（两语都必须解析得出）。不写的格子不进抽屉。 */
  labelKeys?: readonly string[]
  /** 闭集码 → 读者文案键；布尔值不用逐格声明（统一走 `field.boolean.yes/no`）。 */
  valueKeys?: Readonly<Record<string, string>>
  /** 默认 `false`：只有显式 `true` 且 `labelKeys` 两侧都解析得出才进抽屉。 */
  visible?: boolean
}>

/**
 * 一个 actor 的登记（数据，不放逻辑）：记录结构、在哪几个写点写、产生哪类事件、标题键、细节指针。
 *
 * **它只决定「怎么渲染」**：没有登记的 actor 照样能写（可写性由名册判），读侧用缺省渲染。
 */
export type WorkLogActorDeclaration = Readonly<{
  actorKey: string
  /** `false`：状态条灰着、没有任何写点。灰是启用态，不是「日志里没有行」。 */
  enabled: boolean
  /** 自己的记录结构版本；结构一改就 +1，读侧按版本决定认不认识。 */
  payloadSchemaVersion: number
  payload: Readonly<{ fields: readonly WorkLogPayloadField[] }>
  writePoints: readonly WorkLogWritePoint[]
  eventKinds: readonly WorkLogEventKind[]
  /** 行标题的 i18n 键（两语都必须解析得出）；灰着的 actor 不给键。 */
  titleKeys: readonly string[]
  detailRef: readonly WorkLogDetailRefKind[]
  /** 故意不记什么，以及理由；缺这条的登记不算交。 */
  explicitlyExcluded: string
}>

export type WorkLogActorStatus = Readonly<{
  actorKey: string
  lastOccurredAt: string | null
  running: number
  /** 今天产出几件：按 `workKey` 折叠后 `succeeded` 且 `occurredAt >= since` 的条数。 */
  todayCount: number
  /** 最近一件的标题级一句（键 + 参数，读口不拼人话）；没有行时是 `null`。 */
  lastReport: Readonly<{
    workKey: string
    titleKey: string
    titleParams: Readonly<Record<string, unknown>>
    occurredAt: string
    status: WorkLogStatus
  }> | null
}>

/**
 * 交接：同一 `workKey` 上的一行，不是新开一条链。
 * A 交 B：A 写 `{ event: 'handoff', handoff: { to: B } }`；B 接：B 写 `start` 带 `acceptedFrom` + `parentRevision`。
 */
export type WorkLogHandoff = Readonly<{ to: string }>

type WorkLogEntryEnvelope = Readonly<{
  /** 工作链身份：一条链从发起到最后一棒都是它。 */
  workKey: string
  /** 同一条链里的第几次状态变化，从 1 起。 */
  revision: number
  /** 写这一行的 actor（按**实际执行者**，不许改写）。 */
  actorKey: string
  /** UTC ISO：这件事发生的时刻。 */
  occurredAt: string
  /** UTC ISO：写入时刻；崩溃补记与实时写靠它区分。 */
  recordedAt: string
  /** 行标题的 i18n 键；参数只放数字与名字，不放句子。 */
  titleKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  /** 指回细节（runId/snapshotId/edition/明细表键）；不复制正文。 */
  detailRef?: Readonly<Record<string, unknown>>
  /** 写方自己的记录结构（见声明里的 `payload`）。 */
  payload?: Readonly<Record<string, unknown>>
  /** 模块归属；无模块的触发（定时/手动/日报/播报）为 `null`。 */
  moduleId?: string | null
  /** §9.18 可选：默认 true（每条工作记录写一行 zsh 流水）；postgen 等已有细粒度步骤行的链传 false，避免逐版重复。 */
  streamLine?: false
}>

/** 六类动作的写入形状（新写入一律用它，旧 `WorkLogEntryInput` 只给历史行）。 */
export type WorkLogRecordInput = WorkLogEntryEnvelope &
  Readonly<{
    event: WorkLogAction
    /** 交接专用：交给谁、为什么（键，不存句子）。 */
    handoff?: WorkLogHandoff
    reasonKey?: string
    /** 接手专用：从谁那里接、接的是哪一行。 */
    acceptedFrom?: string
    parentRevision?: number
    /** `start` 的首次落点；缺省按 `running`。 */
    fromQueued?: boolean
    /** 条件不成立没干活（`skipped`）或驳回（`refused`）。 */
    terminal?: 'skipped' | 'refused'
  }>

/** 旧写入形状（历史行；新代码不许再用）。 */
export type WorkLogEntryInput =
  | (WorkLogEntryEnvelope &
      Readonly<{ eventKind: 'rule-trigger'; status: WorkLogRuleTriggerStatus; triggerRuleId: string }>)
  | (WorkLogEntryEnvelope &
      Readonly<{ eventKind: 'ai-action'; status: WorkLogAiActionStatus; triggerRuleId?: string | null }>)
  | (WorkLogEntryEnvelope &
      Readonly<{ eventKind: 'web-backfill'; status: WorkLogWebBackfillStatus; triggerRuleId?: string | null }>)
  | (WorkLogEntryEnvelope &
      Readonly<{ eventKind: 'work'; status: WorkLogLifecycleStatus; triggerRuleId?: string | null }>)

export type WorkLogAppendedEntry = WorkLogEntryInput &
  Readonly<{ seq: number; id: string; payloadSchemaVersion: number }>

/** 殿上按能力（lead）聚合的一格。 */
export type WorkLogCapabilityCell = Readonly<{
  leadActorKey: string
  title: LocalizedText
  lastOccurredAt: string | null
  running: number
  todayCount: number
  /** 小弟写的行也在这条活动条里，但每行仍带真实 `actorKey`（显示归并 ≠ 改写归属）。 */
  recent: readonly WorkLogActorStatus['lastReport'][]
}>

export const workLogPolicy = Object.freeze({
  /** 表名（通用层不再带产品前缀）。旧名 `mi_work_log` 只活在迁移常量里。 */
  table: 'agent_hall_work_log',
  /** 信封版本（`schema_version` 列）：字段集合改了才 +1，与每个 actor 的 `payloadSchemaVersion` 分开。 */
  schemaVersion: 1
})
