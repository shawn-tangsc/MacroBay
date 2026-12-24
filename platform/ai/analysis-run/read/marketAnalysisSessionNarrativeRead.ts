import type { MarketAnalysisTimelineDetail } from './marketAnalysisTimelineViews'
import { ANALYSIS_DIRECTION_TERMS, type AnalysisDirectionTerm } from '../contracts/analysisDirectionTerms'

/**
 * 盘口四段与两段动作的读取（用户 2026-12-06 21:3x）。
 *
 * 从 `marketAnalysisTimelineSanitizers` 抽出来：那份文件贴着 500 行硬线，新增两段读取就顶破。
 * 判据一条没改——**形状坏就整块不出现（退回六块），不因此把详情判成「读不到」**：
 * 四段是渲染层的可选增强，旧记录本来就没有它。
 */
export type SessionNarrativeRead = NonNullable<MarketAnalysisTimelineDetail['summary']>['sessionNarrative']
export type SessionPlanRead = NonNullable<MarketAnalysisTimelineDetail['summary']>['sessionPlan']

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0

/** 四段人话：四段正文都必须是字符串；方向认五词闭集、置信度认三档，脏值当没有。 */
export function readSessionNarrative(value: unknown): SessionNarrativeRead | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  /**
   * 平静日短版（用户 2026-12-08）：只有「结论 + 观察点」两段，后两段是空串。
   *
   * 仍然要求两段正文都非空——短版不是「可以少写」，是「只写这两件」。标记缺席时照旧要四段，
   * 免得一条写坏的长记录被当成短版放过去。
   */
  const quiet = record.quiet === true
  const legacyComplete = quiet
    ? isText(record.previous) && isText(record.expectation)
    : isText(record.previous) && isText(record.judgement) && isText(record.expectation) && isText(record.plan)
  const hasReport = isText(record.report)
  if (!legacyComplete && !hasReport) return undefined
  /**
   * 方向认**与题面、解析同一张**词表：只认前三个词时，「暂不判断」「信号冲突」写进了记录、
   * 读回来却没有了——读者看到的是「这一跑没给方向」，与「判不出 / 证据打架」都不同。
   */
  const direction = typeof record.direction === 'string' && (ANALYSIS_DIRECTION_TERMS as readonly string[]).includes(record.direction)
    ? record.direction as AnalysisDirectionTerm
    : undefined
  const confidence = record.confidence === '高' || record.confidence === '中' || record.confidence === '低' ? record.confidence : undefined
  const kind = record.kind === 'calendar-event' ? 'calendar-event' as const
    : record.kind === 'market-state' ? 'market-state' as const
      : record.kind === 'positioning' ? 'positioning' as const
        : record.kind === 'capital' ? 'capital' as const
          : undefined
  return {
    ...(legacyComplete
      ? {
          previous: record.previous as string,
          judgement: quiet ? '' : record.judgement as string,
          expectation: record.expectation as string,
          plan: quiet ? '' : record.plan as string
        }
      : {}),
    ...(hasReport ? { report: record.report as string } : {}),
    ...(quiet ? { quiet: true as const } : {}),
    ...(readTrigger(value as Record<string, unknown>) === undefined ? {} : { trigger: readTrigger(value as Record<string, unknown>) }),
    ...(kind === undefined ? {} : { kind }),
    ...(direction === undefined ? {} : { direction }),
    ...(confidence === undefined ? {} : { confidence })
  }
}

/**
 * 读数触发的依据：形状坏就整块不出现（正文回到四段），**不因此把整行判成读不到**。
 * 数据日只认 `YYYY-MM-DD`，读数只认有限数——脏值当没有，宁可不写数。
 */
function readTrigger(value: Record<string, unknown>): NonNullable<SessionNarrativeRead>['trigger'] | undefined {
  const raw = value.trigger
  if (typeof raw !== 'object' || raw === null) return undefined
  const record = raw as Record<string, unknown>
  if (!isText(record.ruleId)) return undefined
  const dataDay = typeof record.dataDay === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(record.dataDay) ? record.dataDay : undefined
  const readings = Array.isArray(record.readings)
    ? record.readings.flatMap((entry) => {
      if (typeof entry !== 'object' || entry === null) return []
      const reading = entry as Record<string, unknown>
      if (!isText(reading.key) || typeof reading.value !== 'number' || !Number.isFinite(reading.value)) return []
      return [{ key: reading.key, value: reading.value }]
    }).slice(0, 2)
    : []
  const revision = readRevision(record.revision)
  return {
    ruleId: record.ruleId,
    ...(dataDay === undefined ? {} : { dataDay }),
    readings,
    ...(revision === undefined ? {} : { revision }),
    ...(record.retry === true ? { retry: true as const } : {})
  }
}

/** 修订前后的两个值：都必须是有限数，缺一个就整块不出现（正文退回不带前后值那句）。 */
function readRevision(value: unknown): NonNullable<NonNullable<SessionNarrativeRead>['trigger']>['revision'] | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (!isText(record.key)) return undefined
  if (typeof record.previous !== 'number' || !Number.isFinite(record.previous)) return undefined
  if (typeof record.current !== 'number' || !Number.isFinite(record.current)) return undefined
  return { key: record.key, previous: record.previous, current: record.current }
}

/** 两段动作：两句都必须是非空字符串；缺一句就整块不出现（操作建议那段写缺口句）。 */
export function readSessionPlan(value: unknown): SessionPlanRead | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  return isText(record.suggested) && isText(record.avoid)
    ? { suggested: record.suggested, avoid: record.avoid }
    : undefined
}

/**
 * 一次读回两样（四段 + 两段动作）：形状坏的整块不出现，所以这里给的是可直接展开的空对象，
 * 调用方一句 `...readSessionExtras(value)` 就够，不用在清洗主流程里写两遍判断。
 */
export function readSessionExtras(value: unknown): Partial<Pick<NonNullable<MarketAnalysisTimelineDetail['summary']>, 'sessionNarrative' | 'sessionPlan'>> {
  const source = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
  const sessionNarrative = readSessionNarrative(source.sessionNarrative)
  const sessionPlan = readSessionPlan(source.sessionPlan)
  return {
    ...(sessionNarrative === undefined ? {} : { sessionNarrative }),
    ...(sessionPlan === undefined ? {} : { sessionPlan })
  }
}
