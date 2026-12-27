/**
 * §9.56 / #119 内部分析观点「同类型只留最新」family 唯一解析 + 戌狗系列打包辅助。
 *
 * 用户最新口径（覆盖 §9.56 初稿）：
 * - 戌狗：不分类别，所有类型分析打包成一条观点素材；family = 戌狗（all）。
 * - 辰龙：不打包；宏观解读（ust-rates）与策略解读（event-trade）分开、各自同类型只留最新。
 * - 酉鸡：不打包；按 provider+档位（daily-strategy / intraday-review）只留最新（1h 短打另见 §9.57）。
 * - 丑牛：不打包；calendar-interpretation 按 eventKey（同场发布只留最新）；播报素材（material）不认。
 * - X 博主帖 / 申猴 / 热点 / 其它来源：不认 family，不受影响。
 *
 * family 只从 providerId、sourceRef 结构化前缀与 run 元数据（moduleId/triggerKey）判定，
 * 不读正文、不按关键词；run 元数据取不到时返回 undefined（不猜、不清理）。
 */
export type InternalAnalysisRunMeta = Readonly<{
  id: string
  moduleId?: string | null
  triggerKey?: string
  status?: string
  assignedAuthorAgentId?: string | null
}>

export type InternalAnalysisRepositoryLike = Readonly<{
  getRun?: (id: string) => unknown
  getSummaryForRun?: (runId: string) => unknown
  listRuns?: () => readonly unknown[]
}>

let repository: InternalAnalysisRepositoryLike | undefined

export function setInternalAnalysisSeriesRepository(next: InternalAnalysisRepositoryLike | undefined): void {
  repository = next
}

export function currentInternalAnalysisSeriesRepository(): InternalAnalysisRepositoryLike | undefined {
  return repository
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** 把 getRun/listRuns 返回的未知对象收窄成 run 元数据。 */
export function runMetaOf(raw: unknown): InternalAnalysisRunMeta | undefined {
  const record = recordOf(raw)
  if (record === undefined) return undefined
  const id = textOf(record.id)
  if (id === undefined) return undefined
  return Object.freeze({
    id,
    ...(record.moduleId === null || record.moduleId === undefined ? {} : { moduleId: textOf(record.moduleId) ?? null }),
    ...(typeof record.triggerKey === 'string' ? { triggerKey: record.triggerKey } : {}),
    ...(typeof record.status === 'string' ? { status: record.status } : {}),
    ...(record.assignedAuthorAgentId === null || record.assignedAuthorAgentId === undefined
      ? {}
      : { assignedAuthorAgentId: textOf(record.assignedAuthorAgentId) ?? null })
  })
}

function lookupRun(runId: string): InternalAnalysisRunMeta | undefined {
  const repo = repository
  if (repo?.getRun === undefined) return undefined
  try {
    return runMetaOf(repo.getRun(runId))
  } catch {
    return undefined
  }
}

const DOG_MODULE_IDS = ['open-interest', 'funding-rate'] as const

/** run 是否属于戌狗（模块、触发前缀或作者声明任一命中；不读正文）。 */
function isDogRun(run: InternalAnalysisRunMeta): boolean {
  if (run.assignedAuthorAgentId === 'zodiac-dog') return true
  if (typeof run.moduleId === 'string' && (DOG_MODULE_IDS as readonly string[]).includes(run.moduleId)) return true
  const key = run.triggerKey ?? ''
  return key.startsWith('signal.open-interest.') || key.startsWith('signal.funding-rate.')
    || key === 'schedule.positioning.settlement'
}

export type RunFamily = Readonly<{ family: string; pack: boolean }>

/** 由 run 元数据判某分析师的一条分析属于哪个 family（不读正文；认不出返回 undefined）。 */
export function runFamilyOf(providerId: string, run: InternalAnalysisRunMeta): RunFamily | undefined {
  if (providerId === 'zodiac-dog') {
    return isDogRun(run) ? Object.freeze({ family: 'all', pack: true }) : undefined
  }
  if (providerId === 'zodiac-dragon') {
    const key = run.triggerKey ?? ''
    const moduleId = run.moduleId ?? ''
    if (moduleId === 'ust-rates' || key.startsWith('signal.ust-rates.') || key === 'schedule.macro.daily'
      || ((key === 'manual.refresh' || key === 'manual.initial') && moduleId === 'ust-rates')) {
      return Object.freeze({ family: 'ust-rates', pack: false })
    }
    if (key.startsWith('event-trade.')) return Object.freeze({ family: 'event-trade', pack: false })
    return undefined
  }
  if (providerId === 'zodiac-rooster') {
    const key = run.triggerKey ?? ''
    const moduleId = run.moduleId ?? ''
    if ((key === 'schedule.daily.open' || key === 'manual.refresh' || key === 'manual.initial') && moduleId === '') {
      return Object.freeze({ family: 'daily-strategy', pack: false })
    }
    if (key === 'market-open.intraday-review') return Object.freeze({ family: 'intraday-review', pack: false })
    return undefined
  }
  return undefined
}

/** 解析 `analysis-series:<provider>:<family>:<runId1>:...`；畸形/不知 provider 返回 undefined。 */
export function parseAnalysisSeriesRef(sourceRef: string | undefined): Readonly<{
  providerId: string
  family: string
  runIds: readonly string[]
}> | undefined {
  if (sourceRef === undefined || !sourceRef.startsWith('analysis-series:')) return undefined
  const parts = sourceRef.slice('analysis-series:'.length).split(':')
  if (parts.length < 4) return undefined
  const providerId = parts[0] ?? ''
  const family = parts[1] ?? ''
  const runIds = parts.slice(2)
  if (providerId === '' || family === '' || runIds.length < 2 || runIds.some((id) => id === '' || id.includes(':'))) return undefined
  return Object.freeze({ providerId, family, runIds: Object.freeze(runIds) })
}

/** 系列 sourceRef 展开为逐 run 的 `analysis-run:` 引用（供证据读口逐 run 读取）；非系列/畸形返回空数组。 */
export function analysisRunRefsOfSeriesRef(sourceRef: string | undefined): readonly string[] {
  const parsed = parseAnalysisSeriesRef(sourceRef)
  if (parsed === undefined) return Object.freeze([])
  return Object.freeze(parsed.runIds.map((runId) => `analysis-run:${runId}`))
}

export type InternalAnalysisFamilyMatch = Readonly<{ key: string; pack: boolean }>

export type InternalAnalysisFamilyInput = Readonly<{
  pool?: string | null
  providerId?: string | null
  sourceRef?: string | null
  /** 用例注入：run 元数据查询（缺省走已配置仓库）；返回 undefined 表示取不到（不猜）。 */
  lookupRun?: (runId: string) => InternalAnalysisRunMeta | undefined
}>

/**
 * §9.56/#119 一个候选观点的 family 唯一解析（清理与 picked 释放共用）：
 * 仅 view 池的酉鸡/戌狗/辰龙/丑牛内部分析来源。取不到 run 元数据或形状不符 → undefined（不猜、不清理）。
 */
export function resolveInternalAnalysisFamilyOf(input: InternalAnalysisFamilyInput): InternalAnalysisFamilyMatch | undefined {
  if (input.pool !== 'view') return undefined
  const providerId = typeof input.providerId === 'string' ? input.providerId : ''
  const sourceRef = typeof input.sourceRef === 'string' ? input.sourceRef : ''
  if (sourceRef === '') return undefined
  const lookup = input.lookupRun ?? lookupRun
  if (sourceRef.startsWith('analysis-series:')) {
    const parsed = parseAnalysisSeriesRef(sourceRef)
    if (parsed === undefined || parsed.providerId !== providerId) return undefined
    if (providerId === 'zodiac-dog' && parsed.family === 'all') return Object.freeze({ key: 'zodiac-dog:all', pack: true })
    if (providerId === 'zodiac-dragon' && (parsed.family === 'ust-rates' || parsed.family === 'event-trade')) {
      return Object.freeze({ key: `zodiac-dragon:${parsed.family}`, pack: false })
    }
    if (providerId === 'zodiac-rooster' && (parsed.family === 'daily-strategy' || parsed.family === 'intraday-review')) {
      return Object.freeze({ key: `zodiac-rooster:${parsed.family}`, pack: false })
    }
    return undefined
  }
  if (sourceRef.startsWith('analysis-run:')) {
    const runId = sourceRef.slice('analysis-run:'.length)
    if (runId === '' || runId.includes(':')) return undefined
    // 戌狗不分类别：candidate 的 providerId 已表明是戌狗，来源为单 run 分析时直接归 all family（不依赖 run 元数据）。
    if (providerId === 'zodiac-dog') return Object.freeze({ key: 'zodiac-dog:all', pack: true })
    if (providerId !== 'zodiac-dog' && providerId !== 'zodiac-dragon' && providerId !== 'zodiac-rooster') return undefined
    const meta = lookup(runId)
    if (meta === undefined) return undefined
    const runFamily = runFamilyOf(providerId, meta)
    if (runFamily === undefined) return undefined
    return Object.freeze({ key: `${providerId}:${runFamily.family}`, pack: runFamily.pack })
  }
  if (providerId === 'zodiac-ox' && sourceRef.startsWith('calendar-interpretation:')) {
    const rest = sourceRef.slice('calendar-interpretation:'.length)
    const eventKey = rest.split(':')[0] ?? ''
    if (eventKey === '') return undefined
    return Object.freeze({ key: `zodiac-ox:event:${eventKey}`, pack: false })
  }
  return undefined
}

export const ANALYSIS_SERIES_WINDOW_MS = 24 * 3_600_000
export const ANALYSIS_SERIES_MAX_RUNS = 5
export const ANALYSIS_SERIES_SUPERSEDE_REASON = '同类型只保留最新'
export const ANALYSIS_SERIES_SUPERSEDE_BY = 'internal-analysis-family-supersede'

export type AnalysisSeriesEntry = Readonly<{ runId: string; createdAt: string; createdAtMs: number; text: string }>

function summaryOfRun(runId: string): Readonly<{ createdAtMs: number; createdAt: string; text: string }> | undefined {
  const repo = repository
  if (repo?.getSummaryForRun === undefined) return undefined
  try {
    const summary = recordOf(repo.getSummaryForRun(runId))
    if (summary === undefined) return undefined
    const createdAt = textOf(summary.createdAt)
    const postCard = recordOf(summary.postCard)
    const text = postCard === undefined ? undefined : textOf(postCard.text)
    if (createdAt === undefined || text === undefined) return undefined
    const createdAtMs = Date.parse(createdAt)
    if (!Number.isFinite(createdAtMs)) return undefined
    return Object.freeze({ createdAtMs, createdAt, text })
  } catch {
    return undefined
  }
}

/**
 * §9.56 戌狗自动打包（we-media 在 submitInternalCandidate 入口调用，同步）：
 * 同 provider+同档（戌狗=全部类型一个 family）在滚动 24h、最多最近 5 条（含最新）内、只收 succeeded 且 postCard 非空的分析；
 * 最新 postCard 原文逐字在前 +【同档系列分析 · 最近 24 小时 · 共 N 条 · 署名：<sourceLabel>】+ 历史原文（旧→新、不重复最新）。
 * 单条/取不到元数据/listRuns 或 getSummaryForRun 未接 → 原样返回单 run（不猜、不改写）。
 */
export function packInternalAnalysisSeriesOf(input: Readonly<{
  providerId: string
  pool: string
  sourceRef: string
  text: string
  sourceLabel: string
  sourcePublishedAt?: number
}>): Readonly<{ sourceRef: string; text: string }> | undefined {
  if (input.pool !== 'view' || input.providerId !== 'zodiac-dog') return undefined
  if (!input.sourceRef.startsWith('analysis-run:')) return undefined
  const currentRunId = input.sourceRef.slice('analysis-run:'.length)
  if (currentRunId === '' || currentRunId.includes(':')) return undefined
  const repo = repository
  if (repo?.listRuns === undefined || repo.getSummaryForRun === undefined) return undefined
  const currentSummary = summaryOfRun(currentRunId)
  const currentAtMs = currentSummary?.createdAtMs ?? (typeof input.sourcePublishedAt === 'number' && Number.isFinite(input.sourcePublishedAt) ? input.sourcePublishedAt : undefined)
  if (currentAtMs === undefined) return undefined
  const currentEntry: AnalysisSeriesEntry = Object.freeze({
    runId: currentRunId,
    createdAt: currentSummary?.createdAt ?? new Date(currentAtMs).toISOString(),
    createdAtMs: currentAtMs,
    text: input.text
  })
  let runs: readonly unknown[]
  try {
    runs = repo.listRuns()
  } catch {
    return undefined
  }
  const history: AnalysisSeriesEntry[] = []
  const seen = new Set<string>([currentRunId])
  for (const raw of runs) {
    const meta = runMetaOf(raw)
    if (meta === undefined || seen.has(meta.id) || meta.status !== 'succeeded') continue
    seen.add(meta.id)
    if (meta.id.includes(':')) continue
    const runFamily = runFamilyOf('zodiac-dog', meta)
    if (runFamily === undefined || !runFamily.pack) continue
    const summary = summaryOfRun(meta.id)
    if (summary === undefined) continue
    if (summary.createdAtMs > currentAtMs || summary.createdAtMs <= currentAtMs - ANALYSIS_SERIES_WINDOW_MS) continue
    history.push(Object.freeze({ runId: meta.id, createdAt: summary.createdAt, createdAtMs: summary.createdAtMs, text: summary.text }))
  }
  if (history.length === 0) return undefined
  history.sort((a, b) => a.createdAtMs - b.createdAtMs || a.runId.localeCompare(b.runId))
  const keptHistory = history.slice(-(ANALYSIS_SERIES_MAX_RUNS - 1))
  const allRuns = [...keptHistory.map((e) => e.runId), currentRunId]
  if (allRuns.length < 2 || allRuns.some((id) => id === '' || id.includes(':'))) return undefined
  const sourceRef = `analysis-series:zodiac-dog:all:${allRuns.join(':')}`
  const header = `【同档系列分析 · 最近 24 小时 · 共 ${String(allRuns.length)} 条 · 署名：${input.sourceLabel}】`
  const lines = keptHistory.map((entry) => `- ${entry.createdAt}：${entry.text}`)
  const text = `${input.text}\n\n${header}\n${lines.join('\n')}`
  void currentEntry
  return Object.freeze({ sourceRef, text })
}
