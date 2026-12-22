import { CALENDAR_PRODUCT_ID, calendarJobId } from '../../application/eventWatchIdentity'
import type { DatabaseSync } from 'node:sqlite'
import type { JobRuntime } from '@platform/jobs'

import { narwhalExchangeClosuresUrl, narwhalHolidaysPolicy, narwhalHolidaysUrl } from './narwhalHolidaysPolicy'
import { parseNarwhalExchangeClosures, parseNarwhalHolidays, type NarwhalDayNotesParse } from './narwhalHolidaysParser'
import { countCalendarDayNotesWithoutName, readCalendarDayNoteFetchStates, recordCalendarDayNoteFetch, writeCalendarDayNotes } from './calendarDayNotesStore'
import { beginCalendarCollectionStreamLine, failCollectionStream } from '../calendarCollectionStreamLine'

/**
 * 休市表的年度拉取作业（R47 技术方案 §4）：**一个源、两类数据、一年两次请求**。
 *
 * 四条口径都写在这一个文件里：
 * 1. **表新鲜时 0 请求**：`(year, scope)` 最近一次是 `ok` **且这一年的行都带名字**才跳过——
 *    `ok` 只说明「拉过」，不说明「拉全了」；老库的行缺名字时必须再拉一次。
 * 2. **失败不清旧年**：失败只写一条 `failed` 行，旧年的休市照常显示，只是这一年退回「读不到」。
 * 3. **不接 `/exchanges/status`**：实时接口没有可复用的历史，接进来就是两个真值（§5.3）。
 * 4. **`provisional` 照样落行**，但读侧不判（存储与判定分开，见 §2.4）。
 *
 * 12 月预拉下一年：跨年那一刻读者打开日历，不需要等下一次作业。
 */
export const narwhalHolidaysJobPolicy = Object.freeze({
  handlerId: calendarJobId('refreshNarwhalHolidays'),
  definitionId: calendarJobId('refreshNarwhalHolidays.automatic'),
  intervalMs: 24 * 60 * 60 * 1_000,
  jobTimeoutMs: 2 * 60 * 1_000,
  /** 12 月起预拉下一年（1 月那两天不需要等作业）。 */
  preloadNextYearFromMonth: 12,
  title: Object.freeze({ 'zh-CN': '日历休市表按年拉取', 'en-US': 'Calendar closure table yearly refresh' }),
  jobRetryPolicy: Object.freeze({ maxAttempts: 1, backoff: 'none' as const, baseDelayMs: 0, maxDelayMs: 0 })
})

export type NarwhalHolidaysFailureCode =
  | 'credential-missing' | 'http-401' | 'http-402' | 'http-429' | 'shape-invalid' | 'network' | `http-${number}`

export type NarwhalHolidaysRunOutcome = Readonly<{
  /**
   * `refreshed`＝这一轮至少有一处拉成功且没有失败；`unchanged`＝表都已新鲜、0 请求；
   * `partial`＝有的成功有的失败；`failed`＝全都失败；`skipped`＝没拉（没密钥）。
   */
  state: 'refreshed' | 'unchanged' | 'partial' | 'failed' | 'skipped'
  /** 这一轮看过/拉过的年份。 */
  years: readonly number[]
  requests: number
  notesWritten: number
  /** 表已经是 ok 而跳过的 scope 数（证明「0 请求」不是「没跑」）。 */
  skippedScopes: number
  failures: readonly Readonly<{ year: number; scope: 'country' | 'exchange'; failureCode: NarwhalHolidaysFailureCode }>[]
  reason?: 'credential-missing' | 'reader-disabled'
}>

export type NarwhalHolidaysRuntime = Readonly<{
  /**
   * 拉当前年（12 月加下一年）；已 `ok` 的 scope 跳过。
   *
   * `backfillNames: true` 只在**启动那一次**传：它额外判「这一年的行有没有名字」，缺就补拉一次
   * （老库那批名字是在入表之前抓的）。日常作业不传，避免源本来缺名时天天重拉。
   */
  run: (input?: Readonly<{ years?: readonly number[]; backfillNames?: boolean }>) => Promise<NarwhalHolidaysRunOutcome>
}>

type Scope = Readonly<{
  scopeKind: 'country' | 'exchange'
  scopeCode: string
  url: (year: number) => string
  parse: (body: unknown, input: Readonly<{ year: number; observedAt: string }>) => NarwhalDayNotesParse
}>

export function createNarwhalHolidaysRuntime(deps: Readonly<{
  database: DatabaseSync
  /** 平台的代理感知 fetch（装配处注入 `getPlatformFetch()`）；本模块自己不碰网络。 */
  request: (input: Readonly<{ url: string; headers: Readonly<Record<string, string>> }>) =>
    Promise<Readonly<{ status: number; body: unknown }>>
  readApiKey: () => Promise<string | undefined>
  now?: () => string
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>): NarwhalHolidaysRuntime {
  const policy = narwhalHolidaysPolicy
  const scopes: readonly Scope[] = Object.freeze([
    { scopeKind: 'country' as const, scopeCode: policy.country,
      url: (year: number) => narwhalHolidaysUrl(policy.country, year),
      parse: (body, input) => parseNarwhalHolidays(body, input) },
    { scopeKind: 'exchange' as const, scopeCode: policy.exchange,
      url: (year: number) => narwhalExchangeClosuresUrl(policy.exchange, year),
      parse: (body, input) => parseNarwhalExchangeClosures(body, input) }
  ])

  async function run(input?: Readonly<{ years?: readonly number[]; backfillNames?: boolean }>): Promise<NarwhalHolidaysRunOutcome> {
    const now = deps.now ?? (() => new Date().toISOString())
    const observedAt = now()
    const years = input?.years === undefined ? targetYears(observedAt) : [...input.years]
    // 「缺名字要不要重拉」只在启动那一次判（装配处传 `backfillNames: true`），日常作业不判。
    // 理由：源本身可能有一行永远不给名字，按行数判会让这一年每天重拉、`unchanged` 再不出现，
    // 而每次尝试都会往 `mi_calendar_day_note_fetch` 插一行（主键含 `fetched_at`），表随天数长。
    const backfillNames = input?.backfillNames === true
    const apiKey = await deps.readApiKey()
    if (apiKey === undefined || apiKey.trim() === '') {
      // **没键也写 failed 行**：页面据此说「读不到」，而不是把「没配」画成「今天开市」。
      for (const year of years) {
        for (const scope of scopes) recordFailure(year, scope, 'credential-missing', observedAt)
      }
      return Object.freeze({ state: 'skipped' as const, years: Object.freeze(years), requests: 0,
        notesWritten: 0, skippedScopes: 0, failures: Object.freeze([]), reason: 'credential-missing' as const })
    }
    let requests = 0
    let notesWritten = 0
    let skippedScopes = 0
    const failures: Array<Readonly<{ year: number; scope: 'country' | 'exchange'; failureCode: NarwhalHolidaysFailureCode }>> = []
    for (const year of years) {
      const states = readCalendarDayNoteFetchStates(deps.database, year)
      for (const scope of scopes) {
        // 新鲜 = 拉过 `ok` **且**这一年的行都带名字（或已经为缺名字补过一次）。只看 `ok` 会漏掉
        // 「抓取发生在名字入表之前」的老库：状态是新的、数据是缺的，于是这一年永远补不上名字
        // （2026 的 12 行就是这样）。
        const stateOk = (scope.scopeKind === 'country' ? states.country : states.exchange).state === 'ok'
        // 只有启动补名那一轮才查「有没有名字」；日常作业沿用「ok 就算新鲜」，0 请求那条口径保住。
        // 只查交易所那一路：联邦假日那一路的名字是解析器硬要求（`textOf(row.name)`，缺了就整批拒收），
        // 恒为 0，去数它只是白花的查询；真出现无名行时也不该把联邦那一路拖进「待补」的语义。
        // 这件事由 store 的函数签名保证（只收交易所），这里不再靠调用点自觉。
        const missingNames = stateOk && backfillNames && scope.scopeKind === 'exchange'
          ? countCalendarDayNotesWithoutName(deps.database, year, scope.scopeCode)
          : 0
        const fresh = stateOk && missingNames === 0
        if (fresh) {
          skippedScopes += 1
          continue
        }
        if (missingNames > 0) {
          deps.log?.('info', 'macro-calendar.narwhal-holidays.names-missing-refetch', {
            year, scope: scope.scopeKind, rows: missingNames
          })
        }
        requests += 1
        let result: Readonly<{ status: number; body: unknown }>
        try {
          result = await deps.request({
            url: scope.url(year),
            headers: { authorization: `${policy.authScheme} ${apiKey.trim()}`, accept: 'application/json' }
          })
        } catch {
          result = { status: 0, body: null }
        }
        if (result.status < 200 || result.status >= 300) {
          const failureCode: NarwhalHolidaysFailureCode = result.status === 0
            ? 'network'
            : result.status === 401 || result.status === 402 || result.status === 429 ? (`http-${result.status}` as const)
              : (`http-${result.status}` as NarwhalHolidaysFailureCode)
          recordFailure(year, scope, failureCode, observedAt)
          failures.push(Object.freeze({ year, scope: scope.scopeKind, failureCode }))
          continue
        }
        const parsed = scope.parse(result.body, { year, observedAt })
        if (parsed.state !== 'ok') {
          recordFailure(year, scope, 'shape-invalid', observedAt)
          failures.push(Object.freeze({ year, scope: scope.scopeKind, failureCode: 'shape-invalid' as const }))
          continue
        }
        notesWritten += writeCalendarDayNotes(deps.database, parsed.result.notes, policy.sourceId)
        recordCalendarDayNoteFetch(deps.database, {
          year, scopeKind: scope.scopeKind, scopeCode: scope.scopeCode, state: 'ok', fetchedAt: observedAt
        })
        // 对账（不阻断）：写进去的 + 丢弃的必须等于响应条数；不等说明解析吞了行。
        if (parsed.result.notes.length + parsed.result.dropped !== parsed.result.rows) {
          deps.log?.('warn', 'macro-calendar.narwhal-holidays.reconcile-mismatch', {
            year, scope: scope.scopeKind, rows: parsed.result.rows,
            notes: parsed.result.notes.length, dropped: parsed.result.dropped
          })
        } else if (parsed.result.dropped > 0) {
          deps.log?.('info', 'macro-calendar.narwhal-holidays.dropped-rows', {
            year, scope: scope.scopeKind, dropped: parsed.result.dropped, ruleFilledTimes: parsed.result.ruleFilledTimes
          })
        }
      }
    }
    const state: NarwhalHolidaysRunOutcome['state'] = requests === 0
      ? 'unchanged'
      : failures.length === 0
        ? 'refreshed'
        : notesWritten > 0 ? 'partial' : 'failed'
    deps.log?.('info', 'macro-calendar.narwhal-holidays.run', {
      state, years, requests, notesWritten, skippedScopes, failures: failures.length
    })
    return Object.freeze({
      state, years: Object.freeze(years), requests, notesWritten, skippedScopes,
      failures: Object.freeze(failures)
    })
  }

  function recordFailure(year: number, scope: Scope, failureCode: NarwhalHolidaysFailureCode, observedAt: string): void {
    recordCalendarDayNoteFetch(deps.database, {
      year, scopeKind: scope.scopeKind, scopeCode: scope.scopeCode, state: 'failed', failureCode, fetchedAt: observedAt
    })
    deps.log?.('warn', 'macro-calendar.narwhal-holidays.fetch-failed', {
      year, scope: scope.scopeKind, failureCode
    })
  }

  function targetYears(observedAt: string): number[] {
    const year = Number(observedAt.slice(0, 4))
    const month = Number(observedAt.slice(5, 7))
    const years = [year]
    if (month >= narwhalHolidaysJobPolicy.preloadNextYearFromMonth) years.push(year + 1)
    return years
  }

  return Object.freeze({ run })
}

/**
 * 注册作业：**启用才注册**（读者把源关掉就撤期，不留一个常驻作业靠 handler 过滤）。
 * handler 自己**不排期**、不碰开关——排期归这里，开关归读者。
 */
export function registerNarwhalHolidaysJob(
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'>,
  deps: Parameters<typeof createNarwhalHolidaysRuntime>[0] & Readonly<{
    /** 读者开关：没有档案默认开（与日历域「没有档案 ≠ 关掉了」一致）。 */
    isSourceEnabled: () => Promise<boolean>
    announce?: (message: string) => void
  }>
): Readonly<{
  runtime: NarwhalHolidaysRuntime
  syncSchedule: () => Promise<boolean>
  run: (input?: Readonly<{ years?: readonly number[]; backfillNames?: boolean }>) => Promise<NarwhalHolidaysRunOutcome>
}> {
  const runtime = createNarwhalHolidaysRuntime(deps)
  const policy = narwhalHolidaysJobPolicy
  async function run(input?: Readonly<{ years?: readonly number[]; backfillNames?: boolean }>): Promise<NarwhalHolidaysRunOutcome> {
    const stream = beginCalendarCollectionStreamLine(narwhalHolidaysPolicy.sourceId)
    try {
      const outcome = await runtime.run(input)
      if (outcome.state === 'skipped') {
        stream.skip({ ...(outcome.reason === undefined ? {} : { reasonCode: outcome.reason }) })
      } else if (outcome.state === 'partial' || outcome.state === 'failed') {
        const codes = [...new Set(outcome.failures.map((failure) => failure.failureCode))]
        if (codes.length === 1) stream.fail({ reasonCode: codes[0] })
        else if (codes.length > 1) stream.fail({ reason: codes.join(', ') })
        else stream.fail({})
      } else if (outcome.notesWritten > 0) {
        stream.finish({ counts: { appended: outcome.notesWritten } })
      } else {
        stream.finish()
      }
      return outcome
    } catch (error) {
      failCollectionStream(stream, error)
      throw error
    }
  }
  jobRuntime.registerHandler(policy.handlerId, async () => { await run() })
  let registered = false
  /** 对账排期；返回「现在是否注册着」——装配处用它决定要不要在启动时补拉一次。 */
  async function syncSchedule(): Promise<boolean> {
    const enabled = await deps.isSourceEnabled()
    if (!enabled) {
      if (registered) jobRuntime.removeSchedule(policy.definitionId)
      registered = false
      return false
    }
    jobRuntime.setSchedule({
      id: policy.definitionId,
      owner: 'capability',
      capabilityId: 'event-watch',
      handlerId: policy.handlerId,
      title: policy.title,
      audience: 'user',
      trigger: { kind: 'interval', intervalMs: policy.intervalMs, anchor: 'lastComplete' },
      payload: {}
    } as never)
    if (!registered) {
      registered = true
      deps.announce?.(`[macro-calendar] 休市表作业已注册 id=${policy.definitionId} 频率=每日`)
    }
    return true
  }
  return Object.freeze({ runtime: Object.freeze({ run }), syncSchedule, run })
}
