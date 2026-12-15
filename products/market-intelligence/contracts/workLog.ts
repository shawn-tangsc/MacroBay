/**
 * 十二生肖殿（`mi_work_log`）的**共同信封**：两类事件、两套状态闭集、一套写入形状。
 *
 * 设计：`docs-private/10-development/zodiac-hall-work-log-2026-12-09.md` §2–§5。
 * 每只生肖自己的记录结构不在这里——那是 `workLogActors.ts` 的登记；两边共用下面这一组
 * `ZodiacActorKey`，SQL 的 CHECK 与登记表由守卫钉成同一份（`workLogStore.test.ts`）。
 *
 * 三条硬约束：
 * 1. 一行 = **一次状态变化**（同一次工作 `work_key` 相同、`revision` 递增），不原地 UPDATE；
 * 2. `status` 与 `event_kind` 的配对由 SQL CHECK 钉死，非法值在库里就进不来；
 * 3. 行标题只存键与参数，不存句子；`payload_json` 是该只自己的结构，不与别人共用一套写法。
 */

/** 12 只的键，与 `agentRoles` 的 `agentId` 同字（守卫两边逐条比）。 */
export const zodiacActorKeys = [
  'zodiac-rat',
  'zodiac-ox',
  'zodiac-tiger',
  'zodiac-rabbit',
  'zodiac-dragon',
  'zodiac-snake',
  'zodiac-horse',
  'zodiac-goat',
  'zodiac-monkey',
  'zodiac-rooster',
  'zodiac-dog',
  'zodiac-pig'
] as const

export type ZodiacActorKey = (typeof zodiacActorKeys)[number]

/**
 * 「小道童」自己写的记录用的 actor 键（用户 2026-12-13 定）。
 *
 * 为什么单独一个常量而不塞进 `zodiacActorKeys`：12 只那份清单是**殿的 12 格与生肖统计的唯一口径**，
 * 多一个进去就会把一个非生肖角色算成第 13 只。所以要写的是「可写入的角色」这一层，不是生肖这一层。
 */
export const chiefActorKey = 'chief' as const

/** 可以写入 `mi_work_log` 的角色 = 12 只生肖 ∪ {小道童}。**12 格/统计仍然只认 `zodiacActorKeys`**。 */
export const workLogWritableActorKeys = [...zodiacActorKeys, chiefActorKey] as const
export type WorkLogWritableActorKey = (typeof workLogWritableActorKeys)[number]

/**
 * 事件类型（一处定义）：
 * - `rule-trigger`：规则越线的结论；`ai-action`：一次 AI 动作；
 * - `web-backfill`：丑牛上网取证（补共识 / 补时刻 / 补官网）——用户 2026-12-10 要求这三类动作
 *   也要在殿上看得见；它只写「有结果的尝试」，`no-means` 与「这一拍没轮到」不写。
 */
export const workLogEventKinds = ['rule-trigger', 'ai-action', 'web-backfill'] as const
export type WorkLogEventKind = (typeof workLogEventKinds)[number]

/**
 * 规则触发的三个结论词，**直接复用** `mi_analysis_trigger_ledger.decision`：
 * `queued` 越线并排了一次运行 / `skipped` 越线但没跑 / `recorded` 只记事件。
 * 同一个概念不许两个名字，所以这里也不再造一套。
 */
export const workLogRuleTriggerStatuses = ['queued', 'skipped', 'recorded'] as const
export type WorkLogRuleTriggerStatus = (typeof workLogRuleTriggerStatuses)[number]

/**
 * AI 动作的五态。**「排队中」不进来**：那是运行表的状态，不是发生过的动作。
 * `abandoned` = 开始过、没产出、但不是出错（运行被 `superseded` / `stale` / `cancelled` 收掉）——
 * 没有它，殿按 `work_key` 折叠后会永久显示「进行中」，一条永远跑不完的假活。
 */
export const workLogAiActionStatuses = ['running', 'succeeded', 'failed', 'refused', 'abandoned'] as const
/**
 * 上网取证只有两态（用户 2026-12-10）：做成了 / 做了没成。没有 `running`——一次取证是一口气完成的，
 * 也没有 `refused`/`abandoned`（没手段与没轮到根本不写这一行）。
 */
export const workLogWebBackfillStatuses = ['succeeded', 'failed'] as const
export type WorkLogAiActionStatus = (typeof workLogAiActionStatuses)[number]

export type WorkLogStatus = WorkLogRuleTriggerStatus | WorkLogAiActionStatus

/**
 * 状态条的一格（设计 §6.2）：每只最近一条工作的 `occurred_at`，与**折叠后**仍是 `running` 的条数。
 * 两个数都来自 `mi_work_log` 的同一条查询，不另算；没有行的给 `null`，不是空字符串。
 */
export type WorkLogActorStatus = Readonly<{
  actorKey: WorkLogWritableActorKey
  lastOccurredAt: string | null
  running: number
  /**
   * 今天产出几件（Chief 2026-12-11 第 1 段：十二行与「今天还没出东西」共用这一个数）。
   * 口径：按 `work_key` 折叠后，状态 `succeeded` 且 `occurred_at >= since` 的条数。
   * 失败/跳过不是产出，不计；`since` 由调用方给（读者的「今天」，默认 UTC 当日零点）。
   */
  todayCount: number
  /**
   * 最近一件的**标题级一句**：给键与参数，由渲染层按两语表出句子（读口不拼人话）。
   * 一行为空（这只从没交过东西）时是 `null`，不是空对象也不编一句。
   */
  lastReport: Readonly<{
    workKey: string
    titleKey: string
    titleParams: Readonly<Record<string, unknown>>
    occurredAt: string
    status: WorkLogStatus
  }> | null
}>

export function workLogStatusesOf(kind: WorkLogEventKind): readonly WorkLogStatus[] {
  return kind === 'rule-trigger' ? workLogRuleTriggerStatuses : workLogAiActionStatuses
}

/** §5 的六个写点：一行日志由哪一处产生。登记表按它声明每只会写哪几个。 */
/** 写点编号（一处定义）：W7＝上网取证（补共识/时刻/官网），与 W4/W5 同为跨库事后补记。 */
export const workLogWritePoints = ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7'] as const
export type WorkLogWritePoint = (typeof workLogWritePoints)[number]

/**
 * 记录里某一格**缺席**时落哪个词。`available` 是「在」，不属于缺席，所以不在这张表里；
 * 其余四个与 `10-work-record.md` 的四态口径同字：确实没有 / 读不到 / 不在窗口 / 这一跑不适用。
 */
export const workLogFieldMissingStates = ['empty', 'unavailable', 'not-in-window', 'not-applicable'] as const
export type WorkLogFieldMissingState = (typeof workLogFieldMissingStates)[number]

/** `detail_ref_json` 允许指向的东西；只放指针，不复制读数。 */
export const workLogDetailRefKinds = [
  'run', 'snapshot', 'summary', 'edition', 'broadcast', 'table-row',
  /** 上网取证的明细指针（用户 2026-12-10）：指向值回补/元数据审计里那一条尝试。 */
  'web-backfill'
] as const
export type WorkLogDetailRefKind = (typeof workLogDetailRefKinds)[number]

export type WorkLogPayloadField = Readonly<{
  /** 字段名：这只生肖自己的结构里的那个键。 */
  name: string
  /** 这一格记什么；只记引用与判定，不复制读数。 */
  records: string
  /** 这一格缺席时落哪个词（上表四选一），读侧据此区分「没有」与「读不到」。 */
  whenMissing: WorkLogFieldMissingState
  /**
   * 给读者看的两语句子键：**每个键在 zh-CN / en-US 两侧都必须解析得出**（守卫钉）。
   * 不写的格子不进抽屉——`records` 是写给评审的说明，不是给读者的文案。
   */
  labelKeys?: readonly string[]
  /**
   * 闭集码 → 读者文案键（`{ asia: '…field.rooster.value.asia' }`）。
   *
   * 为什么需要它：`payload` 里存的是码，不是句子（零字面量）；抽屉直接 `String(raw)` 会把
   * `asia`、`true` 这种内部写法印给读者（Chief 2026-12-15）。**布尔值不用逐格声明**——
   * 读侧统一走 `field.boolean.yes/no`。
   */
  valueKeys?: Readonly<Record<string, string>>
  /**
   * 默认 `false`：只有显式 `true` 且 `labelKeys` 两侧都解析得出的字段才进抽屉。
   * 指针类（`snapshotId`、`recordRef`…）默认不显示，读者拿它们做不了任何事。
   */
  visible?: boolean
}>

/**
 * 一只生肖的登记（§4.1）。**数据登记，不放逻辑**：谁、启没启用、记录结构、在哪几个写点写、
 * 产生哪几类事件、标题用哪些键、细节指向什么、故意不记什么。
 */
export type WorkLogActorDeclaration = Readonly<{
  /** 12 只生肖，或非生肖的 `chief`（小道童的自测上报）。 */
  actorKey: WorkLogWritableActorKey
  /** 亥猪、午马为 `false`：状态条灰着，没有任何写点；灰是启用态，不是「日志里没有行」。 */
  enabled: boolean
  /** 这只自己的记录结构版本；结构一改就 +1，读侧按版本决定认不认识。 */
  payloadSchemaVersion: number
  payload: Readonly<{ fields: readonly WorkLogPayloadField[] }>
  writePoints: readonly WorkLogWritePoint[]
  eventKinds: readonly WorkLogEventKind[]
  /** 行标题的 i18n 键（两语都必须解析得出）；灰着的两只不给键。 */
  titleKeys: readonly string[]
  detailRef: readonly WorkLogDetailRefKind[]
  /** 故意不记什么，以及理由；缺这条的登记不算交。 */
  explicitlyExcluded: string
}>

/**
 * 写一行日志需要的东西。**调用方不传 `id` 与 `payload_schema_version`**：
 * `id` 由 `work_key` 与 `revision` 拼出，版本随登记表走——两处都能自造，就一定会漂。
 *
 * `rule-trigger` 必须带 `trigger_rule_id`（是「哪条规则越线」的唯一身份）；
 * `ai-action` 可空：一条动作可能不是规则叫醒的（手动/定时/日报/播报）。
 */
type WorkLogEntryEnvelope = Readonly<{
  /** 一次工作链的身份：`trigger:<账本行 id>` / `run:<runId>` / `briefing:<edition>` / `broadcast:<id>`。 */
  workKey: string
  /** 同一条链里的第几次状态变化，从 1 起。 */
  revision: number
  /** 写这一行的角色：12 只生肖，或「小道童」（`chief`，非生肖，不进 12 格与生肖统计）。 */
  actorKey: WorkLogWritableActorKey
  /** UTC ISO：这件事发生的时刻。 */
  occurredAt: string
  /** UTC ISO：写入时刻；崩溃补记与实时写靠它区分。 */
  recordedAt: string
  /** 行标题的 i18n 键；参数只放数字与名字，不放句子。 */
  titleKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  /** 指回细节（runId/snapshotId/edition/明细表键）；不复制正文。 */
  detailRef?: Readonly<Record<string, unknown>>
  /** 该只自己的记录结构（见登记表的 `payload`）。 */
  payload?: Readonly<Record<string, unknown>>
  /** 模块归属；无模块的触发（定时/手动/日报/播报）为 `null`。 */
  moduleId?: string | null
}>

export type WorkLogEntryInput =
  | (WorkLogEntryEnvelope & Readonly<{
    eventKind: 'rule-trigger'
    status: WorkLogRuleTriggerStatus
    triggerRuleId: string
  }>)
  | (WorkLogEntryEnvelope & Readonly<{
    eventKind: 'ai-action'
    status: WorkLogAiActionStatus
    triggerRuleId?: string | null
  }>)
  /**
   * 上网取证（补共识 / 补时刻 / 补官网）：一次尝试一行，`succeeded` / `failed` 两态
   * （没手段与没轮到的尝试根本不该走到这里）。明细在指针后面，正文不进日志。
   */
  | (WorkLogEntryEnvelope & Readonly<{
    eventKind: 'web-backfill'
    status: (typeof workLogWebBackfillStatuses)[number]
    triggerRuleId?: string | null
  }>)

/** 写进去的那一行：加上由库分配的游标与由登记表决定的版本。 */
export type WorkLogAppendedEntry = WorkLogEntryInput & Readonly<{
  seq: number
  id: string
  payloadSchemaVersion: number
}>

export const workLogPolicy = Object.freeze({
  /** 表名与设计稿逐字一致；写口与读口都从这里取，不许各写一遍。 */
  table: 'mi_work_log',
  /** 信封版本（`schema_version` 列）：字段集合改了才 +1，与每只自己的 `payloadSchemaVersion` 分开。 */
  schemaVersion: 1
})
