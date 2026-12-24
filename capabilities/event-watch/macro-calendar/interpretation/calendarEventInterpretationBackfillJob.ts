
import type { MarketCalendarEvent } from '../../contracts/marketCalendarEventContracts'
import type {
  MacroCalendarInterpretationFacts, MacroCalendarInterpretationService
} from '../macroCalendarEventInterpretationService'
import { interpretationFactsOfEvent } from './calendarInterpretationFacts'
import { calendarInterpretationTier } from './calendarEventInterpretationPolicy'
import { isReleasePrimaryMetricKey, marketCalendarReleaseGroupByMetricKey } from '../marketCalendarReleaseGroups'

/**
 * **「发布到点 → 自动解读」的一次运行**（2026-12-15 改口径）。
 *
 * 用户原话：「自动解读补生成 是啥意思？我不需要你补生成啊」「已经过了就过了啊」
 * 「我要的是第一时间能拿到最新的发布的解读」「解读是解读，补值是补值」。
 *
 * 所以：
 * 1. **不再有定时扫描**：这里没有 handler、没有 schedule、没有「本月+上月」的按月扫；
 *    只由「发布到点」那条链在那一刻调用一次（与播报同一时刻 / 同一事件时刻）。
 * 2. **绝不挂在通用值写入口上**：网上回补也写值，挂在那儿就会「补到一个值 → 冒出一条解读」，
 *    正是用户说的把两件事搅在一起。
 * 3. 发布那一刻源的值还没到，允许在**发布后短窗**里等到值再出（只认刚发布的那一场，
 *    不扫历史、不补老场次）；窗口常量见 `calendarInterpretationReleaseWindowMs`。
 *
 * 三条硬规矩不变：档由 `calendarInterpretationTier` 一处判（high ∪ 一级/二级）；
 * `auto` 路径失败不重试；一次最多 `batchSize` 条，一份发布仍只出主指标一条。
 */
export type CalendarInterpretationBackfillDeps = Readonly<{
  /**
   * **发布后等值的短窗**（毫秒）：发布那一刻源的值还没到，就在这个窗里等到值再出。
   * 窗外的老场次**永不被自动生成**——「已经过了就过了」。
   *
   * 45 分钟：足够覆盖「发布后几分钟到十几分钟才落值」的常见情况（真库 CPI 那条 12-10 发布、
   * 观测时刻 12 月 10 日当天），又远小于「本月+上月」那种扫法，不会把昨天的场次带进来。
   */
  releaseWindowMs?: number
  /**
   * **有效事件读口**（与月页/详情同一份，2026-12-10 事故）：返回该月里「已发布 + 已有合并后
   * 实际值」的事件行。以前读 `mi_macro_calendar_revisions` 的 `lifecycle_state`，真库里
   * 只有 9 行 released，今天发布的 CPI 在那一张表里是 scheduled——于是永远进不了候选。
   */
  readEffectiveMonth: (input: Readonly<{ month: string; asOf: string; locale: 'zh-CN' | 'en-US' }>) => readonly MarketCalendarEvent[]
  /**
   * **按标准事件 UUID 直接取这一场**：触发那一刻播报链已经看见「实际值已落库、且在发布后
   * 45 分钟窗内」的事件，直接把它的 UUID 交给解读，不再按整月候选二次扫描
   * （2026-12-23 PCE 实测：触发窗内候选择 0，而事件值与状态都在库）。
   */
  readEventByKey?: (input: Readonly<{ eventKey: string; locale: 'zh-CN' | 'en-US' }>) => MarketCalendarEvent | undefined
  interpretation: Pick<MacroCalendarInterpretationService, 'read' | 'backfill' | 'autoRetryBlock'>
  now?: () => string
  readLocale: () => Promise<'zh-CN' | 'en-US'>
  /** 一轮最多生成几条：给模型调用留余量，也让作业时长可控。 */
  batchSize?: number
  /**
   * 每轮一行。字段见 `CalendarInterpretationBackfillLogLine`：
   * - `firstError` 是这一轮第一条被吞掉的异常（`eventKey: 名称: 消息前 120 字`）；
   * - 四格分桶（`readyCount / blockedTodayCount / pendingCount / erroredCount`）是**查「整轮
   *   一个都不处理」的唯一线索**：2026-12-11 真机出现 `candidates:48, skipped:48`，日志里没有
   *   USAGE、没有 NOT_ATTEMPTED、也没有 firstError，只能靠分桶看出是哪一格把 48 条全吃了。
   */
  log?: (line: CalendarInterpretationBackfillLogLine) => void
}>

export type CalendarInterpretationBackfillLogLine = CalendarInterpretationBackfillReport & Readonly<{ marker: string }>

export type CalendarInterpretationBackfillReport = Readonly<{
  candidates: number
  generated: number
  skipped: number
  /** 已经有解读：不用再花调用（不占名额）。 */
  readyCount: number
  /** 今天已失败、自动路径不会再试：不占名额。 */
  blockedTodayCount: number
  /** 真该试的条数（这一轮从里面取前 `batchSize` 条）。 */
  pendingCount: number
  /** 读候选时就抛、连「该不该试」都判不出来的条数。 */
  erroredCount: number
  firstError?: string
  /** 第一条被「今天已失败」挡住的候选，以及挡住它的那一行的写入时刻。 */
  firstBlocked?: Readonly<{ eventKey: string; generatedAt?: string }>
}>

/**
 * 日志字段**只在这里拼一次**（装配处直接转发）：2026-12-11 真机查不动的直接原因是
 * `wiring/calendarInterpretation.ts` 只挑了 `candidates/generated/skipped` 三个字段，
 * 作业算出来的 `firstError` 根本没进 `app.log`。白名单换个地方写就会再漏一次。
 */
export function calendarBackfillLogFields(line: CalendarInterpretationBackfillLogLine): Record<string, unknown> {
  return {
    candidates: line.candidates, generated: line.generated, skipped: line.skipped,
    readyCount: line.readyCount, blockedTodayCount: line.blockedTodayCount,
    pendingCount: line.pendingCount, erroredCount: line.erroredCount,
    ...(line.firstError === undefined ? {} : { firstError: line.firstError }),
    ...(line.firstBlocked === undefined ? {} : {
      firstBlocked: line.firstBlocked.generatedAt === undefined
        ? line.firstBlocked.eventKey
        : `${line.firstBlocked.eventKey}@${line.firstBlocked.generatedAt}`
    })
  }
}

const defaultBatchSize = 3

/** 默认「发布后等值」的窗：45 分钟（写法与理由见 deps.releaseWindowMs）。 */
export const calendarInterpretationReleaseWindowMs = 45 * 60_000



/**
 * **一次「发布落值 → 自动解读」的运行**（2026-12-15）。
 *
 * 用户原话：「自动解读补生成 是啥意思？我不需要你补生成啊」「已经过了就过了啊」
 * 「我要的是第一时间能拿到最新的发布的解读」。所以**定时扫描整月候选这条路整条撤掉**：
 * 这个函数不再注册任何 handler / schedule，只由「实际值落库那一刻」的触发点调用一次。
 *
 * 里面仍然保留「按月读有效事件」的读法，是因为落值那一刻我们拿到的可能只有一行标准表记录，
 * 而解读要的事实（期次、前值、往期）在有效事件读口里——**读法的存在不等于定时扫**。
 */
export function createCalendarInterpretationOnRelease(
  deps: CalendarInterpretationBackfillDeps
): Readonly<{ runOnce: (eventKeys?: readonly string[]) => Promise<CalendarInterpretationBackfillReport> }> {
  const runOnce = async (eventKeys?: readonly string[]): Promise<CalendarInterpretationBackfillReport> => {
    const now = deps.now?.() ?? new Date().toISOString()
    const locale = await deps.readLocale()
    const { candidates } = eventKeys !== undefined && eventKeys.length > 0 && deps.readEventByKey !== undefined
      ? candidatesFromKeys(deps, eventKeys, now, locale)
      : highTierCandidates(deps, now, locale)
    let generated = 0
    let skipped = 0
    /**
     * **先过滤再截断**（2026-12-10 的真 bug）：以前先 `slice(0, batchSize)` 再看状态，
     * 一旦前三条已经 `ready`，后面每条候选永远轮不到——2043 轮运行只产出 2 篇就是这个原因。
     * 现在把整月候选逐条读一遍，`ready` 的只计数、不再花调用；剩下的才按上限取前几条去生成。
     */
    let firstError: string | undefined
    const noteError = (eventKey: string, error: unknown): void => {
      if (firstError !== undefined) return
      const name = error instanceof Error ? error.name : typeof error
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 120)
      firstError = `${eventKey}: ${name}: ${message}`
    }
    let readyCount = 0
    let blockedTodayCount = 0
    let erroredCount = 0
    let firstBlocked: Readonly<{ eventKey: string; generatedAt?: string }> | undefined
    const pending: CalendarInterpretationCandidate[] = []
    for (const candidate of candidates) {
      try {
        const input = { eventKey: candidate.eventKey, locale }
        /**
         * **这一条不该进批次**的两类，算同一类（2026-12-11 真机）：
         * ① 已经有解读（`ready`）：不用再花调用；
         * ② 今天已经失败过、自动路径不会再试（`autoRetryBlock`）：以前它仍被排进前三名，
         *    生成器直接短接、`skipped+1`，**白吃一个 batchSize 名额**——20:00 那轮 3 格被吃掉 2 格，
         *    CPI 年率/月率永远轮不到。两类都不进 pending，名额让给真该试的。
         *
         * 两格分开数：只记一个 `skipped` 时，「skipped 正好等于 candidates」分不出是哪一格。
         */
        if (deps.interpretation.read(input, candidate.facts).state === 'ready') {
          readyCount += 1
          skipped += 1
          continue
        }
        const block = deps.interpretation.autoRetryBlock(input)
        if (block.blocked) {
          blockedTodayCount += 1
          skipped += 1
          firstBlocked ??= {
            eventKey: candidate.eventKey,
            ...(block.latestGeneratedAt === undefined ? {} : { generatedAt: block.latestGeneratedAt })
          }
          continue
        }
        pending.push(candidate)
      } catch (error) {
        erroredCount += 1
        skipped += 1
        // 读一条候选就抛：记下第一条（事件键 + 错误名 + 消息前 120 字），别只加一个数。
        noteError(candidate.eventKey, error)
      }
    }
    for (const candidate of pending.slice(0, deps.batchSize ?? defaultBatchSize)) {
      try {
        const result = await deps.interpretation.backfill({ eventKey: candidate.eventKey, locale }, candidate.facts)
        if (result.state === 'ready') generated += 1
        else skipped += 1
      } catch (error) {
        // 单条失败不拖垮整轮；它会在下一轮再看一次（失败标记由生成器落，`auto` 不重试模型调用）。
        // 但**不许静默**：第一条错误必须进这一轮那行日志，否则「skipped:3」没有任何线索。
        skipped += 1
        noteError(candidate.eventKey, error)
      }
    }
    const report: CalendarInterpretationBackfillLogLine = {
      marker: 'MI_CALENDAR_INTERPRETATION_BACKFILL',
      candidates: candidates.length, generated, skipped,
      readyCount, blockedTodayCount, pendingCount: pending.length, erroredCount,
      ...(firstError === undefined ? {} : { firstError }),
      ...(firstBlocked === undefined ? {} : { firstBlocked })
    }
    deps.log?.(report)
    return report
  }

  return { runOnce }
}

/** 一条候选：事件身份 + 有效事件读口给的合并值（正文与判据都按这一份）。 */
type CalendarInterpretationCandidate = Readonly<{
  eventKey: string
  facts: MacroCalendarInterpretationFacts
  scheduledDate: string
}>

/**
 * 当前月与上一个月里「已发布、有合并后的实际值、**该自动出解读**」的事件（去重后按发布日倒序）。
 *
 * 三条判据都读**有效事件读口**（月页/详情同一份）：
 * - `releaseStatus === 'published'`：revisions 那一边的 lifecycle 只认计划行，不能用；
 * - `providerActual` 非空：只有预期没有实际值的不进候选（解读讲不了「这次偏了多少」）；
 * - **该自动出**：判据只调 `calendarInterpretationTier`（用户 2026-12-14：high ∪ 一级/二级）。
 *   这里不许自己写 `importance === 'high'`——那正是「两处各判一套」的入口。
 *
 * **按发布日倒序**（最近优先，2026-12-11 改）：读者今天想看的正是刚发布的那几条；以前升序、
 * 每轮 3 条，48 个候选要排 16 轮（约 2.6 小时）才轮到当天。同一发布日按事件键升序定序（稳定）。
 */
function highTierCandidates(
  deps: CalendarInterpretationBackfillDeps,
  now: string,
  locale: 'zh-CN' | 'en-US'
): Readonly<{ candidates: readonly CalendarInterpretationCandidate[] }> {
  const anchor = new Date(now)
  const months: string[] = []
  for (let offset = 1; offset >= 0; offset -= 1) {
    const start = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - offset, 1))
    months.push(start.toISOString().slice(0, 7))
  }
  const byKey = new Map<string, CalendarInterpretationCandidate>()
  for (const month of months) {
    for (const event of deps.readEffectiveMonth({ month, asOf: now, locale })) {
      const candidate = candidateOfEvent(event, deps, now)
      if (candidate !== undefined) byKey.set(candidate.eventKey, candidate)
    }
  }
  return Object.freeze({ candidates: orderedCandidatesOf(byKey) })
}

/** 触发那一刻直接点名的事件：按 UUID 取这一场，仍过同一套档位/实际值/窗过滤。 */
function candidatesFromKeys(
  deps: CalendarInterpretationBackfillDeps,
  eventKeys: readonly string[],
  now: string,
  locale: 'zh-CN' | 'en-US'
): Readonly<{ candidates: readonly CalendarInterpretationCandidate[] }> {
  const byKey = new Map<string, CalendarInterpretationCandidate>()
  for (const eventKey of eventKeys) {
    let event: MarketCalendarEvent | undefined
    try { event = deps.readEventByKey!({ eventKey, locale }) } catch { event = undefined }
    if (event === undefined) continue
    const candidate = candidateOfEvent(event, deps, now)
    if (candidate !== undefined) byKey.set(candidate.eventKey, candidate)
  }
  return Object.freeze({ candidates: orderedCandidatesOf(byKey) })
}

function candidateOfEvent(
  event: MarketCalendarEvent,
  deps: CalendarInterpretationBackfillDeps,
  now: string
): CalendarInterpretationCandidate | undefined {
  if (event.releaseStatus !== 'published') return undefined
  /**
   * **判据只在一处**（用户 2026-12-14）：high 或一级/二级 → auto。这里不写第二份条件，
   * 否则服务侧门控与候选过滤迟早一个改、一个没改（PPI 年率就是这样只进了半条路）。
   */
  if (calendarInterpretationTier({
    importance: event.importance,
    ...(event.eventNameKey === undefined ? {} : { metricKey: event.eventNameKey })
  }) !== 'auto') return undefined
  const actual = event.providerActual?.displayValue
  if (actual === undefined || actual.trim() === '') return undefined
  /**
   * **只认刚发布的那一场**：发布时刻距这次触发不超过短窗。窗外的一律不进——
   * 老场次不补、不推（用户 2026-12-15：「已经过了就过了」）。
   */
  if (!withinReleaseWindow(event.scheduledAt, now, deps.releaseWindowMs ?? calendarInterpretationReleaseWindowMs)) return undefined
  /**
   * **事实只有一处拼法**（2026-12-13）：与读者点按钮后按 UUID 反查那一路共用
   * `interpretationFactsOfEvent`。存储身份仍是标准事件的 UUID（`calendarEventKeyOfIdentity`），
   * `revisions` 那侧的期次在 facts 里换形状，两套键各管一件事。
   */
  const facts = interpretationFactsOfEvent(event)
  if (facts === undefined) return undefined
  return Object.freeze({
    eventKey: event.eventKey,
    scheduledDate: event.scheduledAt.slice(0, 10),
    facts
  })
}

function orderedCandidatesOf(
  byKey: ReadonlyMap<string, CalendarInterpretationCandidate>
): readonly CalendarInterpretationCandidate[] {
  const ordered = [...byKey.values()].sort((left, right) =>
    right.scheduledDate.localeCompare(left.scheduledDate) || left.eventKey.localeCompare(right.eventKey))
  return collapseToOnePerRelease(ordered)
}

/**
 * 发布时刻是否在「刚发布」的窗内。
 *
 * 只挡**明确早于窗口**的场次；解析不出时刻的放行（不拿「读不到」当「过期」把真活挡掉）。
 * 未来的场次也放行：调用方是「发布到点」那一刻触发的，那一拍本不该有未来场次，
 * 真有时钟偏差也不该把刚到点这一场丢掉。
 */
function withinReleaseWindow(scheduledAt: string | undefined, now: string, windowMs: number): boolean {
  if (scheduledAt === undefined) return true
  const published = Date.parse(scheduledAt)
  const current = Date.parse(now)
  if (!Number.isFinite(published) || !Number.isFinite(current)) return true
  return current - published <= windowMs
}

/**
 * **一份发布只自动出一条**（用户 2026-12-15：ISM 服务业一份发布被切成四条推）。
 *
 * 判「同一场发布」用两张现成表：`releaseGroupOfMetricKey`（码 → 组）与**同一个发布日**——
 * 组 + 日期就是「这一份材料」。每个这样的键只留**一条**：
 * - 组里登记了主测度且在候选里 → 留它（`marketCalendarReleaseGroupPrimary`）；
 * - 主测度这一批没有值（例如 PCE 的季调码今天没落库）→ 留组内**事件键最小的那条**，
 *   宁可出一条分项，也不能整场发布一条解读都没有；
 * - 没有组的码（`evt.*` 决议/事件、表外辖区）原样各留一条——它们本来就不属于哪一场发布。
 *
 * 被留下的是分项时，它仍然是独立指标：读者点开照样能生成，只是不再**自动**推。
 */
function collapseToOnePerRelease(
  ordered: readonly CalendarInterpretationCandidate[]
): readonly CalendarInterpretationCandidate[] {
  const chosen = new Map<string, CalendarInterpretationCandidate>()
  for (const candidate of ordered) {
    const metricKey = candidate.facts.metricKey
    // 用**完整**的码→组表（164 码）：别名表只认少数跨源写法，拿它分组会把同族分项散成几条。
    const group = metricKey === undefined ? undefined : marketCalendarReleaseGroupByMetricKey[metricKey]
    if (group === undefined) { chosen.set(`solo:${candidate.eventKey}`, candidate); continue }
    const releaseKey = `${group}|${candidate.scheduledDate}`
    const current = chosen.get(releaseKey)
    if (current === undefined) { chosen.set(releaseKey, candidate); continue }
    // 已经留下主测度就什么都不换；否则新的这条是主测度才替换（其余按事件键先后保持先到）。
    const currentKey = current.facts.metricKey
    if (currentKey !== undefined && isReleasePrimaryMetricKey(currentKey, group)) continue
    if (metricKey !== undefined && isReleasePrimaryMetricKey(metricKey, group)) chosen.set(releaseKey, candidate)
  }
  return Object.freeze([...chosen.values()])
}