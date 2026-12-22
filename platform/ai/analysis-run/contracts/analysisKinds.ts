/**
 * 一条解析线属于哪一类。
 *
 * 两张存储表共用，列名是 `analysis_kind`。闭集只在这里；平台运行器只把它们当不透明的类别键，
 * 具体哪条线由 `AnalysisCapabilityHooks` 注册（平台不内置能力清单）。
 */
export const ANALYSIS_KINDS = Object.freeze(['market', 'news'] as const)

export type AnalysisKind = (typeof ANALYSIS_KINDS)[number]

export const ANALYSIS_KIND_MISSING_ERROR = 'storage-analysis-kind-missing'
export const ANALYSIS_KIND_INVALID_ERROR = 'storage-analysis-kind-invalid'

export function isAnalysisKind(value: unknown): value is AnalysisKind {
  return typeof value === 'string' && (ANALYSIS_KINDS as readonly string[]).includes(value)
}

/**
 * 读侧的唯一归口：没有类别、类别不认识，一律读成市场分析。
 *
 * 只兜没有回填机会的旧行；写路径不许调用它。
 */
export function analysisKindOf(
  value: Readonly<{ analysisKind?: unknown; analysis_kind?: unknown }> | null | undefined
): AnalysisKind {
  if (!value) return 'market'
  if (isAnalysisKind(value.analysis_kind)) return value.analysis_kind
  if (isAnalysisKind(value.analysisKind)) return value.analysisKind
  return 'market'
}
