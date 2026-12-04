import type { AnalysisConclusionDirection } from '../../../contracts/marketAnalysisContracts'
import type { DailyBriefingLocale } from '../../../contracts/dailyBriefing'
import type { DailyBriefingStore, DailyBriefingStoredEdition } from './dailyBriefingServiceContracts'

/**
 * 日报在「十二生肖殿」时间轴上的一行（**只读投影**，给 AI分析 的时间轴用）。
 *
 * 时间轴不读日报的库不行，但**两个写口碰同一份 SQLite 迟早出事**，所以这里只给一个读口：
 * 一行一期，拼自现有列（`daily_briefing_period_runs` + `daily_briefing_attempts`），
 * 不新开表、不加迁移、不暴露任何写。
 *
 * **一期一行，不按语言拆行**：同一期的中英两版是同一次投递、同一个时刻，拆成两行会让读者以为
 * 这一天出了两次。语言只影响「点开看哪一份」，不进这一行的身份。
 *
 * **保留期 14 天**：日报库自己 prune（`dailyBriefingPolicy.retentionDays`），所以时间轴最多只能
 * 回溯 14 天。时间轴看不到更早的，是保留期，不是时间轴丢了——以后有人问就照这句答。
 *
 * **读失败 ≠ 没有**：返回的是三态里的两种（`available` / `unavailable`），
 * 「这段时间确实没有日报」是 `available` + 空数组；读库失败是 `unavailable` + 原因码，可重试。
 * 两者绝不用同一个空数组表示。
 */
export type BriefingTimelineRow = Readonly<{
  /** 这一期的期号（`default` 或 `period_…`）。 */
  periodId: string
  /** 读者时区里的这一天（与日报页同一个日期口径，取版次/运行自己的 date）。 */
  date: string
  /** 数据层的结论方向；运行记录里本来就有这一列，没有就不给（不现算）。 */
  direction?: AnalysisConclusionDirection
  /**
   * 那一版的导读（`document.lede.text`，读者能读的那一句），时间轴那一行显示在身份行下面。
   * 只有成了版的那一期才有；空导读、读不到都不给这个字段（**不写占位句**）。
   */
  lede?: string
  /** 有可读版次＝`ready`；跑过但没成版＝`failed`。 */
  status: 'ready' | 'failed'
  /** 失败那一期的具名原因码（成功的不给）。 */
  failedReason?: string
  /** 生成完成时刻（ISO）：成的那一期是版次完成时刻，失败的是那次尝试结束时刻。 */
  completedAt: string
}>

export type BriefingTimelineRead =
  | Readonly<{ state: 'available'; rows: readonly BriefingTimelineRow[] }>
  | Readonly<{ state: 'unavailable'; failureCode: 'timeline-unavailable'; detail: string }>

/** 读这一段时间轴要走的那几个只读方法（写权仍归日报，这里不引用任何写方法）。 */
type TimelinePorts = Pick<DailyBriefingStore, 'listPeriodRuns' | 'listAttempts'> & {
  /**
   * 版次行（`list`）：只为拿那一期的**导读**。缺省＝这一行不带导读（旧装配、纯内存替身），
   * 不是读失败；导读是这一行的补充，不是它的身份。
   */
  list?: DailyBriefingStore['list']
}

/**
 * 读一段时间的日报时间轴行。
 *
 * 只读两个既有读口；`from` / `to` 是读者时区的日期（含两端）。读库抛错就整体不可用——
 * 半份时间轴比没有更糟：读者会以为那几天真的没日报。
 */
export async function readBriefingTimeline(
  ports: TimelinePorts,
  range: Readonly<{ from: string; to: string }>
): Promise<BriefingTimelineRead> {
  if (ports.listPeriodRuns === undefined) {
    return Object.freeze({ state: 'unavailable' as const, failureCode: 'timeline-unavailable' as const, detail: 'period-runs-port-missing' })
  }
  const listRuns = ports.listPeriodRuns
  let runs: readonly Awaited<ReturnType<typeof listRuns>>[number][]
  try {
    runs = await listRuns(range.from, range.to)
  } catch (error) {
    return Object.freeze({
      state: 'unavailable' as const,
      failureCode: 'timeline-unavailable' as const,
      detail: error instanceof Error ? error.message : String(error)
    })
  }
  try {
    const rows: BriefingTimelineRow[] = []
    const readLede = createLedeReader(ports, range)
    // 一期一行：同一 (date, periodId) 的中英两次运行合成一行，取「真的出了一版」的那条为准。
    for (const group of groupByPeriod(runs)) {
      const published = group.find((run) => run.state === 'published' || run.state === 'partial')
      const chosen = published ?? group[0]!
      const completedAt = chosen.finishedAt ?? group.map((run) => run.finishedAt ?? run.startedAt).sort().at(-1) ?? chosen.startedAt
      // 导读只从**成了版**的那一期取：失败行没有正文，也就没有导读。
      const lede = published === undefined ? undefined : await readLede(chosen)
      const row: BriefingTimelineRow = {
        periodId: chosen.periodId,
        date: chosen.date,
        ...(chosen.direction === undefined ? {} : { direction: chosen.direction }),
        ...(lede === undefined ? {} : { lede }),
        status: published === undefined ? 'failed' : 'ready',
        ...(published === undefined ? { failedReason: await failureReasonOf(ports, chosen) } : {}),
        completedAt
      }
      rows.push(Object.freeze(row))
    }
    // 新的在前：时间轴从上往下读。
    rows.sort((left, right) => right.completedAt.localeCompare(left.completedAt) || right.periodId.localeCompare(left.periodId))
    return Object.freeze({ state: 'available' as const, rows: Object.freeze(rows) })
  } catch (error) {
    return Object.freeze({
      state: 'unavailable' as const,
      failureCode: 'timeline-unavailable' as const,
      detail: error instanceof Error ? error.message : String(error)
    })
  }
}

/**
 * 导读读取器：按语言把这一段版次整段读一次，再按 (日期, 期号) 取那一版的 `document.lede.text`。
 *
 * 三种「没有」都只表现为**没有这一行**：没有这个读口（旧装配）、读库抛错、导读是空串。
 * 身份、状态与时刻照旧给——导读是这一行的补充，不是它的身份，读者仍能点开看全文。
 */
function createLedeReader(
  ports: TimelinePorts,
  range: Readonly<{ from: string; to: string }>
): (run: Readonly<{ date: string; periodId: string; locale: DailyBriefingLocale | 'unknown' }>) => Promise<string | undefined> {
  const list = ports.list
  if (list === undefined) return async () => undefined
  // 一种语言只读一次：一期一行，但同一段里会有很多期。
  const cache = new Map<string, Promise<readonly DailyBriefingStoredEdition[] | undefined>>()
  const editionsOf = (locale: DailyBriefingLocale): Promise<readonly DailyBriefingStoredEdition[] | undefined> => {
    const known = cache.get(locale)
    if (known !== undefined) return known
    const read = list(range.from, range.to, locale).then(
      (editions) => editions,
      () => undefined
    )
    cache.set(locale, read)
    return read
  }
  return async (run) => {
    if (run.locale === 'unknown') return undefined
    const editions = await editionsOf(run.locale)
    if (editions === undefined) return undefined
    const edition = editions.find((row) => row.date === run.date && (row.periodId ?? 'default') === run.periodId)
    const text = edition?.document.lede.text.trim()
    return text === undefined || text === '' ? undefined : text
  }
}

/** 一次运行的失败原因码：取这一期最新那次尝试的 `failureCode`；没有就给一个能读的兜底词。 */
async function failureReasonOf(
  ports: TimelinePorts,
  run: Readonly<{ date: string; periodId: string; locale: DailyBriefingLocale | 'unknown' }>
): Promise<string> {
  if (ports.listAttempts === undefined || run.locale === 'unknown') return 'run-failed'
  try {
    const attempts = await ports.listAttempts(run.date, run.locale, run.periodId)
    return attempts.find((attempt) => attempt.state === 'failed' && attempt.failureCode !== undefined)?.failureCode ?? 'run-failed'
  } catch {
    // 原因读不到不是「没失败」：这一行仍是 failed，只是原因不明——用这个词，不编一个具体码。
    return 'reason-unreadable'
  }
}

/** 按 (date, periodId) 归组；保持读出来的顺序，调用方再按完成时刻排。 */
function groupByPeriod<T extends Readonly<{ date: string; periodId: string }>>(runs: readonly T[]): readonly (readonly T[])[] {
  const groups = new Map<string, T[]>()
  for (const run of runs) {
    const key = `${run.date}:${run.periodId}`
    const bucket = groups.get(key)
    if (bucket === undefined) groups.set(key, [run])
    else bucket.push(run)
  }
  return [...groups.values()]
}
