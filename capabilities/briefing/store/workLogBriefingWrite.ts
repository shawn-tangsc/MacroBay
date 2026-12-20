import { BRIEFING_RABBIT_AGENT_ID } from '../agents/roles'
import { briefingActorDeclaration } from '../contracts/workLogActorDeclaration'

/**
 * 日报在殿上那一行（W4）的**内容、身份与补记策略**。
 *
 * 两条规矩来自当天评审：
 * - 标题只带参数、摘要只带计数（句子与拼法归殿上那份文案表）；
 * - 「已经有行」不等于「已经有内容」：2026-12-11 之前的写点只写 `{}`，遇到这种行**补一条 revision**，
 *   不原地 UPDATE（一行 = 一次状态变化，旧行留着是「当时只写了打卡」的证据）。
 *
 * 这里只产内容与决策，不碰库、不写行：读最新行由平台写点端口（`WorkRecordStorePort.latestOf` /
 * 产品 `workLog.detail(workKey).items.at(-1)`，形状一致）给，写入由平台/装配给。
 */
export type WorkLogBriefingContent = Readonly<{
  titleParams?: Readonly<Record<string, string | number>>
  payload?: Readonly<Record<string, unknown>>
}>

export type BriefingWriteDecision = 'write' | 'repair' | 'skip'

/** 平台写点端口 `latestOf` 返回行的最小子集（`titleParams`/`payload` 已解析；兼容旧库原始 JSON 串）。 */
export type BriefingWorkRecordLatest = Readonly<{
  titleParams?: Readonly<Record<string, unknown>> | string | null
  payload?: Readonly<Record<string, unknown>> | string | null
}>

/** 写点入参（平台 `WorkLogEntryInput` / `WorkRecordInput` 共用的内容部分组成）。 */
export type BriefingWorkRecord = Readonly<{
  actorKey: typeof BRIEFING_RABBIT_AGENT_ID
  workKey: string
  occurredAt: string
  titleKey: string
  titleParams?: Readonly<Record<string, string | number>>
  detailRef: Readonly<{ edition: string }>
  payload?: Readonly<Record<string, unknown>>
}>

/** 卯兔在殿上的 actor 键（能力声明唯一来源，产品不再写 `zodiac-rabbit` 字面量）。 */
export const BRIEFING_WORK_LOG_ACTOR_KEY: typeof BRIEFING_RABBIT_AGENT_ID =
  briefingActorDeclaration.actorKey as typeof BRIEFING_RABBIT_AGENT_ID

/** W4 的 work_key 唯一拼法：`briefing:<期次键>`。 */
export function briefingWorkKey(key: string): string {
  return `briefing:${key}`
}

/** 标题键取声明里 `.aiAction` 那条（W4 用）；声明缺这条是录入错误，当场抛。 */
function briefingTitleKey(): string {
  const titleKey = briefingActorDeclaration.titleKeys.find((key) => key.endsWith('.aiAction'))
  if (titleKey === undefined) throw new Error('briefing-work-record-title-key-missing')
  return titleKey
}

/**
 * W4 能力侧 `buildWorkRecord`：只产内容与身份，不写库。
 *
 * actor 取能力声明（`zodiac-rabbit`）、workKey 走唯一拼法、detailRef 指期次、标题键走声明；
 * `titleParams`/`payload` 原样来自日报的内容构造（`briefingWorkLogContent`）。
 */
export function buildBriefingWorkRecord(input: Readonly<{
  key: string
  occurredAt: string
  content?: WorkLogBriefingContent
}>): BriefingWorkRecord {
  if (BRIEFING_WORK_LOG_ACTOR_KEY !== BRIEFING_RABBIT_AGENT_ID) {
    throw new Error('briefing-work-log-actor-declaration-mismatch')
  }
  return Object.freeze({
    actorKey: BRIEFING_WORK_LOG_ACTOR_KEY,
    workKey: briefingWorkKey(input.key),
    occurredAt: input.occurredAt,
    titleKey: briefingTitleKey(),
    ...(input.content?.titleParams === undefined ? {} : { titleParams: input.content.titleParams }),
    detailRef: Object.freeze({ edition: input.key }),
    ...(input.content?.payload === undefined ? {} : { payload: input.content.payload })
  })
}

/**
 * 记录 → 写点 content（W4 实时补记与 W6 启动补记共用）：
 * 两张表都没有时返回 `undefined`，不编空对象。
 */
export function briefingWorkRecordContent(record: BriefingWorkRecord): WorkLogBriefingContent | undefined {
  if (record.titleParams === undefined && record.payload === undefined) return undefined
  return Object.freeze({
    ...(record.titleParams === undefined ? {} : { titleParams: record.titleParams }),
    ...(record.payload === undefined ? {} : { payload: record.payload })
  })
}

/**
 * 这一条链该不该写（决策端口）：没有行 → `write`；有行但最近一行内容为空 → `repair`（补一条 revision）；
 * 有内容 → `skip`（幂等）。
 *
 * 入参就是平台写点端口读出的最新行（`titleParams` / `payload` 两张表各一份）；
 * 不查库、不改行——写入留给调用方（那里才有写者与活动上下文）。
 */
export function briefingWriteDecision(latest: BriefingWorkRecordLatest | undefined): BriefingWriteDecision {
  if (latest === undefined) return 'write'
  // `payload.completeness` 是写者自己加的账簿（缺对象/缺摘要/缺证据），不是内容。
  // 只看它会把「只有打卡的行」当成有内容，于是旧行永远补不上（2026-12-15：e 条用例红的根因）。
  const payloadKeys = keysOf(latest.payload)
  const hasContent = payloadKeys.some((key) => key !== 'completeness')
  return emptyParams(latest.titleParams) && !hasContent ? 'repair' : 'skip'
}

function emptyParams(value: BriefingWorkRecordLatest['titleParams']): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed === '' || trimmed === '{}' || trimmed === 'null'
  }
  return Object.keys(value).length === 0
}

/** 解析 payload 的键；读不出来就当没有键（保守地走「无需补记」以外的判断，交给上层）。 */
function keysOf(value: BriefingWorkRecordLatest['payload']): readonly string[] {
  if (value === undefined || value === null) return Object.freeze([])
  if (typeof value === 'string') {
    if (value === '' || value === '{}') return Object.freeze([])
    try {
      const parsed: unknown = JSON.parse(value)
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? Object.keys(parsed as Record<string, unknown>)
        : Object.freeze([])
    } catch {
      return Object.freeze([])
    }
  }
  return Array.isArray(value) ? Object.freeze([]) : Object.keys(value)
}

/**
 * 启动补记的循环（W4/W5 共用）：一条一条补、已存在就跳过，扫到边界留具名日志。
 *
 * 写者与幂等判断仍由调用方给——这里不认识库结构。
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
