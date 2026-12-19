import { analysisRunDisplayStatusOf } from '@capabilities/shared-contracts'

/**
 * 观察期（用户 2026-12-09「放开所有额度，我要看看一天到底能用多少」）的**用量统计**。
 *
 * 为什么单独成模块：额度放开之后，唯一还能证明「花了多少」的就是这两张表——
 * `mi_analysis_runs`（一次运行一行，失败也计）与 `mi_analysis_io`（一次模型调用一行）。
 * 统计口径必须一处写死，不能今天用 SQL、明天用日志各算一遍。
 *
 * 口径：
 * - **一次运行 = 一行**（失败也计），与预算记账同一条口径；
 * - **一次模型调用 = `mi_analysis_io` 一行**（首答、修复、传输重试各算一次）；
 * - token 目前**没有落库**（io 表只有字节数与哈希），所以这里只给调用次数，不编 token。
 */
export type NewsUsageRun = Readonly<{
  id: string
  /** 队列时刻（UTC，规范 ISO）。 */
  queuedAt: string
  status: string
  /** 历史行按原因码归类用（2026-12-20：过时效/合法低分不算失败）。 */
  failureCode?: string | null
  failureDetailCode?: string | null
  triggerKey: string
  analysisKind?: string | null
  moduleId?: string | null
}>

export type NewsUsageIoRow = Readonly<{ analysisRunId: string }>

export type NewsUsageDay = Readonly<{
  /** UTC 日（与预算记账同一口径）。 */
  day: string
  runs: number
  succeeded: number
  /** 真失败（failed / invalid-output）才计。 */
  failed: number
  /** 正常结束但没有产出（stale / skipped / cancelled / superseded，经读侧归类）——不是失败。 */
  skipped: number
  inFlight: number
  /** 模型调用次数：这些运行的 io 行数之和。 */
  modelCalls: number
  /** 按触发键分组（`news.manual` / `signal.news-sentiment.strong-story` …）。 */
  byTrigger: Readonly<Record<string, number>>
}>

const SUCCEEDED = 'succeeded'
const IN_FLIGHT = new Set(['queued', 'running'])

/** 新闻线的运行：按类别认，不按触发键猜（历史行里两种都有）。 */
function isNewsRun(run: NewsUsageRun): boolean {
  return run.analysisKind === 'news' || run.triggerKey === 'news.manual' || run.triggerKey.startsWith('signal.news-sentiment.')
}

export function summarizeNewsAnalysisUsage(input: Readonly<{
  runs: readonly NewsUsageRun[]
  ioRows: readonly NewsUsageIoRow[]
}>): readonly NewsUsageDay[] {
  const callsByRun = new Map<string, number>()
  for (const row of input.ioRows) callsByRun.set(row.analysisRunId, (callsByRun.get(row.analysisRunId) ?? 0) + 1)
  const byDay = new Map<string, { runs: number; succeeded: number; failed: number; skipped: number; inFlight: number; modelCalls: number; byTrigger: Record<string, number> }>()
  for (const run of input.runs) {
    if (!isNewsRun(run)) continue
    const day = run.queuedAt.slice(0, 10)
    const bucket = byDay.get(day) ?? { runs: 0, succeeded: 0, failed: 0, skipped: 0, inFlight: 0, modelCalls: 0, byTrigger: {} }
    bucket.runs += 1
    // 历史行按原因码归类（2026-12-20）：只有 failed / invalid-output 算失败，stale/skipped 不算。
    const status = analysisRunDisplayStatusOf({
      status: run.status as Parameters<typeof analysisRunDisplayStatusOf>[0]['status'],
      failureCode: run.failureCode ?? null,
      failureDetailCode: run.failureDetailCode ?? null
    })
    if (status === SUCCEEDED) bucket.succeeded += 1
    else if (IN_FLIGHT.has(status)) bucket.inFlight += 1
    else if (status === 'failed' || status === 'invalid-output') bucket.failed += 1
    else bucket.skipped += 1
    bucket.modelCalls += callsByRun.get(run.id) ?? 0
    bucket.byTrigger[run.triggerKey] = (bucket.byTrigger[run.triggerKey] ?? 0) + 1
    byDay.set(day, bucket)
  }
  return [...byDay.entries()]
    .sort(([left], [right]) => right.localeCompare(left))
    .map(([day, bucket]) => Object.freeze({ day, ...bucket, byTrigger: Object.freeze({ ...bucket.byTrigger }) }))
}

/**
 * 直接能跑的 SQL（观察期汇总用）：按 UTC 日给运行数、成功/失败、模型调用数，以及按触发键。
 *
 * 注意 `mi_analysis_io` 一行＝一次模型调用；token 没有落库，所以这里不算 token、不估成本。
 */
export const newsAnalysisUsageSql = `
-- 每天：运行数（失败也计）/ 成功 / 失败 / 模型调用次数
select substr(r.queued_at, 1, 10) as day,
       count(*) as runs,
       sum(case when r.status = 'succeeded' then 1 else 0 end) as succeeded,
       sum(case when r.status in ('queued', 'running') then 1 else 0 end) as in_flight,
       sum(case when r.status in ('failed', 'invalid-output')
                  and not (r.failure_code = 'analysis-event-stale'
                           or (r.failure_code = 'analysis-news-score-below-threshold'
                               and r.failure_detail_code like 'score=%'))
            then 1 else 0 end) as failed,
       sum(case when r.status in ('stale', 'skipped', 'cancelled', 'superseded')
                  or (r.status = 'failed'
                      and (r.failure_code = 'analysis-event-stale'
                           or (r.failure_code = 'analysis-news-score-below-threshold'
                               and r.failure_detail_code like 'score=%')))
            then 1 else 0 end) as skipped,
       (select count(*) from mi_analysis_io io where io.analysis_run_id in (
          select r2.id from mi_analysis_runs r2 where substr(r2.queued_at, 1, 10) = substr(r.queued_at, 1, 10)
            and (r2.analysis_kind = 'news' or r2.trigger_key = 'news.manual' or r2.trigger_key like 'signal.news-sentiment.%')
       )) as model_calls
from mi_analysis_runs r
where r.analysis_kind = 'news' or r.trigger_key = 'news.manual' or r.trigger_key like 'signal.news-sentiment.%'
group by day
order by day desc;

-- 按触发键（手动 vs 自动各跑了多少）
select r.trigger_key, count(*) as runs
from mi_analysis_runs r
where r.analysis_kind = 'news' or r.trigger_key = 'news.manual' or r.trigger_key like 'signal.news-sentiment.%'
group by r.trigger_key
order by runs desc;
`
