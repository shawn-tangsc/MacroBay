import type { MarketAnalysisTimelineDetail } from './marketAnalysisTimelineViews'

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

/** 四段人话：四段正文都必须是字符串；方向/置信度只认三档闭集，脏值当没有。 */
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
  if (quiet) {
    if (!isText(record.previous) || !isText(record.expectation)) return undefined
  } else if (!isText(record.previous) || !isText(record.judgement) || !isText(record.expectation) || !isText(record.plan)) return undefined
  const direction = record.direction === '偏多' || record.direction === '偏空' || record.direction === '震荡' ? record.direction : undefined
  const confidence = record.confidence === '高' || record.confidence === '中' || record.confidence === '低' ? record.confidence : undefined
  const kind = record.kind === 'calendar-event' ? 'calendar-event' as const
    : record.kind === 'market-state' ? 'market-state' as const
      : record.kind === 'capital' ? 'capital' as const
        : undefined
  return {
    previous: record.previous,
    judgement: quiet ? '' : record.judgement as string,
    expectation: record.expectation,
    plan: quiet ? '' : record.plan as string,
    ...(quiet ? { quiet: true as const } : {}),
    ...(kind === undefined ? {} : { kind }),
    ...(direction === undefined ? {} : { direction }),
    ...(confidence === undefined ? {} : { confidence })
  }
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
