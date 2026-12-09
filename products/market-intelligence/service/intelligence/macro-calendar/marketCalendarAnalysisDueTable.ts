import type { DatabaseSync } from 'node:sqlite'

/**
 * 日历发布的「待跑表」（口径见 `docs-private/iterations/0.4.6-日历发布分析口径-20261127.md` §3.6）。
 *
 * 五列，不是四列：`status` 是闭集，**跳过理由不能混进状态**（那就成了自由文本），另起 `skip_reason`。
 * 四列本体是身份与时刻：`release_key`（`event_key|period_key|first_scheduled_date`）、`phase`、
 * `due_at`、`status`；唯一约束 `unique(release_key, phase)`，写入 `insert or ignore`——
 * `due_at` 由发布时刻算出来，update 它等于改历史，所以不做 upsert。
 *
 * 两行**在发布时一起写**（initial 与 review）：首份失败或被跳过时，读者该看到「那份没跑」，
 * 而不是「没有那份」。复盘真跑的前提仍是首份跑过，这条由扫描方在入队前判。
 *
 * 这个模块只碰这张表：判窗是纯函数，扫描方（`@platform/jobs` 的一分钟 interval）只调它。
 */

export const marketCalendarAnalysisPhases = ['initial', 'review'] as const
export type MarketCalendarAnalysisPhase = typeof marketCalendarAnalysisPhases[number]

export const marketCalendarAnalysisDueStatuses = ['pending', 'queued', 'done', 'skipped'] as const
export type MarketCalendarAnalysisDueStatus = typeof marketCalendarAnalysisDueStatuses[number]

/** 跳过理由闭集：只有「窗口过了」与「源关了」两种，其余一律不许写进来。 */
/**
 * 额度类拒绝码（2026-12-08 真库：那一场美国贸易账的账本是 `skipped / day-budget-exhausted`，
 * 待跑行却停在 `queued`，页面永远显示「排队中」）。
 *
 * 这一组**镜像** `analysisBudgetPolicy.reasonCodes` 里的额度码——不 import 那个模块，是为了不让
 * 日历表反过来依赖分析层（那样一个常量改动会牵出循环）；两份清单对不对得上由用例守。
 *
 * 不含 `interval-active`（合并窗）：那一条是「现在太近」，下一拍再来是对的，不该记成终态。
 */
export const marketCalendarAnalysisBudgetSkipReasons = [
  'day-budget-exhausted',
  'hour-budget-exhausted',
  'global-day-budget-exhausted',
  'module-day-budget-exhausted',
  'budget-observation-breaker'
] as const
export type MarketCalendarAnalysisBudgetSkipReason = typeof marketCalendarAnalysisBudgetSkipReasons[number]

export const marketCalendarAnalysisSkipReasons = [
  'window-expired', 'source-disabled', ...marketCalendarAnalysisBudgetSkipReasons
] as const
export type MarketCalendarAnalysisSkipReason = typeof marketCalendarAnalysisSkipReasons[number]

/** 这个理由码是不是「额度类拒绝」：只有这一组记终态，别的跳过理由照旧走原来的判定。 */
export function isMarketCalendarAnalysisBudgetSkipReason(reason: string): reason is MarketCalendarAnalysisBudgetSkipReason {
  return (marketCalendarAnalysisBudgetSkipReasons as readonly string[]).includes(reason)
}

export const marketCalendarAnalysisDuePolicy = Object.freeze({
  /** 首份：发布后多久开跑（+15 分钟）。 */
  initialDelayFromReleaseMs: 15 * 60 * 1_000,
  /** 复盘：发布后 60 分钟那份（**从发布算**，不是从首份算——口径 §4「+60 分钟及更后由复盘补」）。 */
  reviewDelayFromReleaseMs: 60 * 60 * 1_000,
  /** 过了这个窗口就不补：晚三小时的「事件反应」会变成事后回顾，容易写反。 */
  windowMs: 2 * 60 * 60 * 1_000
})

const table = 'mi_market_calendar_analysis_due'

/**
 * **判定时用的门槛**（Chief 2026-11-28）：只放数字，枚举不进这里。
 *
 * 为什么必须随行走：显示「超过 0.2pp」时读不到判定那一刻的常量——代码里的门槛明天可能改成
 * 0.3，昨天那行就会被今天的门槛解释（prints today's answer under yesterday's row）。
 * 两个口径各一对数：百分比按百分点（pp），裸数按相对比例（fraction，与 policy 里那个 0.05 同一口径）。
 */
export const marketCalendarAnalysisTriggerBasisKeys = [
  'thresholdPp', 'observedPp', 'thresholdRelativeFraction', 'observedRelativeFraction'
] as const
/**
 * 触发依据：一组数字（当时用的门槛与读数）+ **是哪个测度**过的线。
 *
 * 数字部分保持闭集（`triggerBasisKeys`）；测度是字符串，单独一个键——同一场发布里 COUNT 与 MOM
 * 的口径完全不同（相对 vs 个百分点），不记是哪一个，事后没人能复核「为什么这场排了」。
 */
export type MarketCalendarAnalysisTriggerBasis =
  Partial<Readonly<Record<typeof marketCalendarAnalysisTriggerBasisKeys[number], number>>> &
  Readonly<{ measureMetricKey?: string }>

/** 依据里的测度键（字符串）：不塞进数字闭集，否则「哪一条测度过的线」会被当成未知键拒掉。 */
const triggerBasisMeasureKey = 'measureMetricKey'

export type MarketCalendarAnalysisDueRow = Readonly<{
  releaseKey: string
  phase: MarketCalendarAnalysisPhase
  dueAt: string
  status: MarketCalendarAnalysisDueStatus
  skipReason?: MarketCalendarAnalysisSkipReason
  /** 判定那一刻用的门槛与读数；没有门槛可比（一级发布、FOMC）时缺席。 */
  triggerBasis?: MarketCalendarAnalysisTriggerBasis
}>

const createTableSql = `CREATE TABLE IF NOT EXISTS ${table} (
  release_key TEXT NOT NULL,
  phase TEXT NOT NULL,
  due_at TEXT NOT NULL,
  status TEXT NOT NULL,
  skip_reason TEXT,
  trigger_basis_json TEXT,
  PRIMARY KEY (release_key, phase)
)`

/** 身份键的唯一实现：三段缺一不写（拼一个不完整的身份，等于把两场发布合成一场）。 */
export function marketCalendarAnalysisReleaseKey(input: Readonly<{
  eventKey: string
  periodKey: string
  firstScheduledDate: string
}>): string {
  const parts = [input.eventKey, input.periodKey, input.firstScheduledDate].map((part) => part.trim())
  if (parts.some((part) => part === '')) throw new Error('market-calendar-analysis-release-key:empty-part')
  return parts.join('|')
}

/**
 * 从身份键里取回事件键：`<eventKey>|<periodKey>|<firstScheduledDate>` 的第一段。
 *
 * 与 `marketCalendarAnalysisReleaseKey` 同一份格式知识、同一文件；往返相等由用例钉住
 * （事件键不会带 `|`，三段拼接因此可逆）。运行行要靠它知道自己分析的是哪一场发布。
 */
export function eventKeyOfReleaseKey(releaseKey: string): string | undefined {
  const separator = releaseKey.indexOf('|')
  if (separator <= 0) return undefined
  const eventKey = releaseKey.slice(0, separator).trim()
  return eventKey.length === 0 ? undefined : eventKey
}

export type DueDecision =
  | Readonly<{ action: 'wait' }>
  | Readonly<{ action: 'enqueue' }>
  | Readonly<{ action: 'skip'; reason: MarketCalendarAnalysisSkipReason }>

/**
 * 到点没有、过窗没有。**两端同一侧比较**：一边 `<` 一边 `<=` 会在两次扫描之间留下
 * 「既没跑也没记」的空档，所以到点用 `>=`、过窗也用 `>=`（整点算过窗）。
 */
export function decideDueAction(input: Readonly<{
  status: MarketCalendarAnalysisDueStatus
  dueAt: string
  now: string
  sourceEnabled?: boolean
}>): DueDecision {
  if (input.status === 'done' || input.status === 'skipped') return { action: 'wait' }
  if (input.sourceEnabled === false) return { action: 'skip', reason: 'source-disabled' }
  const nowMs = Date.parse(input.now)
  const dueMs = Date.parse(input.dueAt)
  if (Number.isNaN(nowMs) || Number.isNaN(dueMs)) return { action: 'wait' }
  if (nowMs >= dueMs + marketCalendarAnalysisDuePolicy.windowMs) return { action: 'skip', reason: 'window-expired' }
  if (nowMs >= dueMs) return { action: 'enqueue' }
  return { action: 'wait' }
}

/**
 * 复盘能不能开：**先跑过首份才有「跟谁比」**。
 *
 * 首份被跳过（源关了 / 过窗）或还没跑完时，复盘不许入队——但也不许凭空消失：等到它自己的窗口
 * 也过完，就按同一套闭集理由记 `skipped`，读者看到的是「那份没跑」。
 * 这里不新造第三个理由：`window-expired` 说的就是「到该跑的时候，该在的东西不在」。
 */
export function decideReviewAction(input: Readonly<{
  reviewStatus: MarketCalendarAnalysisDueStatus
  reviewDueAt: string
  initialStatus: MarketCalendarAnalysisDueStatus
  now: string
  sourceEnabled?: boolean
}>): DueDecision {
  const base = decideDueAction({
    status: input.reviewStatus,
    dueAt: input.reviewDueAt,
    now: input.now,
    ...(input.sourceEnabled === undefined ? {} : { sourceEnabled: input.sourceEnabled })
  })
  if (base.action === 'skip') return base
  if (input.initialStatus === 'done') return base
  if (input.initialStatus === 'skipped') return { action: 'skip', reason: 'window-expired' }
  // 首份还在排队里：复盘等它。等过了自己的窗口还等不到，就记 skipped（上面那个 base 已经处理边界）。
  return { action: 'wait' }
}

export function createMarketCalendarAnalysisDueTable(database: DatabaseSync) {
  let prepared = false
  const ensure = () => {
    if (prepared) return
    database.exec(createTableSql)
    // 老库（本列上线前的五列版本）补一列：可空、幂等，不动任何已有行。
    const columns = database.prepare(`select name from pragma_table_info('${table}')`).all() as unknown as
      ReadonlyArray<{ name: string }>
    if (!columns.some((column) => column.name === 'trigger_basis_json')) {
      database.exec(`alter table ${table} add column trigger_basis_json text`)
    }
    prepared = true
  }

  return {
    /**
     * 发布时写两行（initial 与 review）。`insert or ignore`：同一场发布重复采集只算一次，
     * 已存在的行一个字都不改——`due_at` 是历史。
     */
    insertRelease(input: Readonly<{
      releaseKey: string
      /** 发布时刻（ISO）。两行都由它算出来。 */
      releasedAt: string
      /** 判定时用的门槛与读数；只放数字，塞别的进来抛错。 */
      triggerBasis?: MarketCalendarAnalysisTriggerBasis
    }>): readonly MarketCalendarAnalysisDueRow[] {
      ensure()
      const releaseMs = Date.parse(input.releasedAt)
      if (Number.isNaN(releaseMs)) throw new Error('market-calendar-analysis-due:invalid-release-time')
      const triggerBasisJson = encodeTriggerBasis(input.triggerBasis)
      const statement = database.prepare(
        `INSERT OR IGNORE INTO ${table} (release_key, phase, due_at, status, trigger_basis_json)
         VALUES (?, ?, ?, 'pending', ?)`
      )
      const rows: MarketCalendarAnalysisDueRow[] = []
      for (const phase of marketCalendarAnalysisPhases) {
        const delay = phase === 'initial'
          ? marketCalendarAnalysisDuePolicy.initialDelayFromReleaseMs
          : marketCalendarAnalysisDuePolicy.reviewDelayFromReleaseMs
        const dueAt = new Date(releaseMs + delay).toISOString()
        statement.run(input.releaseKey, phase, dueAt, triggerBasisJson)
        rows.push({
          releaseKey: input.releaseKey, phase, dueAt, status: 'pending',
          ...(input.triggerBasis === undefined ? {} : { triggerBasis: input.triggerBasis })
        })
      }
      return rows
    },

    /** 这一场这一阶段的那一行（读不到就是没写过，不拿别的阶段顶）。 */
    read(releaseKey: string, phase: MarketCalendarAnalysisPhase): MarketCalendarAnalysisDueRow | undefined {
      ensure()
      const row = database.prepare(
        `SELECT release_key, phase, due_at, status, skip_reason, trigger_basis_json FROM ${table}
         WHERE release_key = ? AND phase = ?`
      ).get(releaseKey, phase) as Record<string, unknown> | undefined
      return row === undefined ? undefined : toRecord(row)
    },

    /** 一分钟扫描：只捞「还没跑」的行，按到点时刻升序（先到先跑）。 */
    listOpen(limit = 50): readonly MarketCalendarAnalysisDueRow[] {
      ensure()
      const rows = database.prepare(
        `SELECT release_key, phase, due_at, status, skip_reason, trigger_basis_json FROM ${table}
         WHERE status IN ('pending', 'queued') ORDER BY due_at ASC LIMIT ?`
      ).all(limit) as unknown as Array<Record<string, unknown>>
      return rows.map(toRecord)
    },

    markQueued(releaseKey: string, phase: MarketCalendarAnalysisPhase): void {
      ensure()
      database.prepare(
        `UPDATE ${table} SET status = 'queued' WHERE release_key = ? AND phase = ? AND status = 'pending'`
      ).run(releaseKey, phase)
    },

    markDone(releaseKey: string, phase: MarketCalendarAnalysisPhase): void {
      ensure()
      database.prepare(`UPDATE ${table} SET status = 'done' WHERE release_key = ? AND phase = ?`).run(releaseKey, phase)
    },

    /** 跳过只认闭集理由；写入时把 `skip_reason` 与 `status` 一起改，不留「skipped 但没理由」的行。 */
    markSkipped(releaseKey: string, phase: MarketCalendarAnalysisPhase, reason: MarketCalendarAnalysisSkipReason): void {
      ensure()
      database.prepare(
        `UPDATE ${table} SET status = 'skipped', skip_reason = ? WHERE release_key = ? AND phase = ?`
      ).run(reason, releaseKey, phase)
    }
  }
}

export type MarketCalendarAnalysisDueTable = ReturnType<typeof createMarketCalendarAnalysisDueTable>

function toRecord(row: Record<string, unknown>): MarketCalendarAnalysisDueRow {
  const status = String(row.status) as MarketCalendarAnalysisDueStatus
  const skipReason = row.skip_reason === null || row.skip_reason === undefined
    ? undefined
    : String(row.skip_reason) as MarketCalendarAnalysisSkipReason
  const triggerBasis = decodeTriggerBasis(row.trigger_basis_json)
  return {
    releaseKey: String(row.release_key),
    phase: String(row.phase) as MarketCalendarAnalysisPhase,
    dueAt: String(row.due_at),
    status,
    ...(skipReason === undefined ? {} : { skipReason }),
    ...(triggerBasis === undefined ? {} : { triggerBasis })
  }
}

/** 只接受闭集里的、有限数字；一个字符串进来就是「写了枚举」，当场抛错而不是悄悄丢掉。 */
function encodeTriggerBasis(basis: MarketCalendarAnalysisTriggerBasis | undefined): string | null {
  if (basis === undefined) return null
  const entries: Array<[string, string | number]> = []
  for (const [key, value] of Object.entries(basis)) {
    if (key === triggerBasisMeasureKey) {
      if (typeof value !== 'string' || value.trim() === '') throw new Error('market-calendar-analysis-trigger-basis:measure-empty')
      entries.push([key, value])
      continue
    }
    if (!marketCalendarAnalysisTriggerBasisKeys.includes(key as never)) {
      throw new Error(`market-calendar-analysis-trigger-basis:unknown-key:${key}`)
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`market-calendar-analysis-trigger-basis:not-a-number:${key}`)
    }
    entries.push([key, value])
  }
  return entries.length === 0 ? null : JSON.stringify(Object.fromEntries(entries))
}

function decodeTriggerBasis(value: unknown): MarketCalendarAnalysisTriggerBasis | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>
    const entries = Object.entries(parsed).filter((entry): entry is [string, string | number] =>
      entry[0] === triggerBasisMeasureKey
        ? typeof entry[1] === 'string' && entry[1].trim() !== ''
        : marketCalendarAnalysisTriggerBasisKeys.includes(entry[0] as never)
          && typeof entry[1] === 'number' && Number.isFinite(entry[1]))
    return entries.length === 0 ? undefined : Object.fromEntries(entries)
  } catch { return undefined }
}
