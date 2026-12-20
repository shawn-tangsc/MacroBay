export type AnalysisContextDiagnostic = Readonly<{
  asOf: string
  macroQueryState: string
  macroEventCount: number
  macroFactCount: number
  macroEvidenceCount: number
  macroCaveats: readonly string[]
}>

export type AnalysisContextDiagnosticContext = Readonly<{
  asOf: string
  domainAccess: readonly Readonly<{
    domain: string
    queryState?: string
    caveats?: readonly string[]
  }>[]
  facts: readonly Readonly<{ domain: string; metric: string }>[]
  evidenceRefs: readonly Readonly<{ sourceId: string }>[]
}>

export type AnalysisContextDiagnosticPolicy = Readonly<{
  marker: string
  /** 日历发布事实的 metric 名（由能力声明/注入，平台不认识领域词）。 */
  macroCalendarEventMetric: string
  /** 日历证据的 sourceId 前缀；缺省是 `macro-calendar-`。 */
  macroCalendarSourcePrefix?: string
}>

export function formatAnalysisContextDiagnostic(input: AnalysisContextDiagnostic, marker: string): string {
  return JSON.stringify({ marker, ...input })
}

/**
 * 把一次分析的上下文摘要打一行到主进程日志：只打形状与计数，不打事实内容与来源凭据。
 * 领域指标名/前缀由调用方注入，平台不认识任何领域词。
 */
export function logAnalysisContextDiagnostic(
  context: AnalysisContextDiagnosticContext,
  policy: AnalysisContextDiagnosticPolicy
): void {
  const macro = context.domainAccess.find(domain => domain.domain === 'macro')
  const sourcePrefix = policy.macroCalendarSourcePrefix ?? 'macro-calendar-'
  console.log(formatAnalysisContextDiagnostic({
    asOf: context.asOf,
    macroQueryState: macro?.queryState ?? 'missing',
    macroEventCount: context.facts.filter(fact =>
      fact.domain === 'macro' && fact.metric === policy.macroCalendarEventMetric).length,
    macroFactCount: context.facts.filter(fact => fact.domain === 'macro').length,
    macroEvidenceCount: context.evidenceRefs.filter(ref => ref.sourceId.startsWith(sourcePrefix)).length,
    macroCaveats: macro?.caveats ?? ['macro-domain-missing']
  }, policy.marker))
}
