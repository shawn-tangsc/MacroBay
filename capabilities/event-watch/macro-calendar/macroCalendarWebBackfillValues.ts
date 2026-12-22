/**
 * **网上回补值的形状、解析与合并**（用户 2026-12-07；Chief 2026-12-07 定的四条口径）。
 *
 * 三个必要的东西都在这里，别处不再各写一份：
 * 1. **存哪儿**：标准行上一列 `web_backfill_json`，按测度存 `{ value, provider, sourceUrl, fetchedAt, snippet, domain }`。
 *    不进 `values_json`——那一列是**来源给的值**，混进去以后没人分得清哪个数是官方口径、哪个是网上找的。
 * 2. **谁赢**：官方/源值 > 读者手填 > 网上回补。回补是最弱的一档：源一给值它就让位（读侧判，不删行）。
 * 3. **怎么标**：回补值显示在**同一个字段**里（`providerActual` / `consensus` / `providerPrevious`），
 *    并在 `valueSources` 里标 `web-backfill`、在 `webBackfill` 里带来源域名——读者点开能看到它是网上找的。
 */

export type CalendarWebBackfillMeasure = 'actual' | 'previous' | 'consensus'
export const calendarWebBackfillMeasures: readonly CalendarWebBackfillMeasure[] = Object.freeze(['actual', 'previous', 'consensus'])

/** 一个测度的回补值：**四项缺一不可**（Chief 2026-12-07：缺任一项拒写）。 */
export type CalendarWebBackfillValue = Readonly<{
  value: string
  /** 来源类型闭集：只有「分析师上网取证」这一档。 */
  provider: 'agent-web'
  sourceUrl: string
  /** 抓取时刻（canonical UTC）。 */
  fetchedAt: string
  /** 原文片段（≤ 280 字）：人复核时看的就是这一句。 */
  snippet: string
  /** 由 `sourceUrl` 派生，不单独传入——两处写同一个域名迟早会不一致。 */
  domain: string
}>

export type CalendarWebBackfillByMeasure = Readonly<Partial<Record<CalendarWebBackfillMeasure, CalendarWebBackfillValue>>>

/** 展示用：回补值的来源（不带原文片段与完整值）。 */
export type CalendarWebBackfillProvenance = Readonly<{
  domain: string
  sourceUrl: string
  fetchedAt: string
}>

export class CalendarWebBackfillShapeError extends Error {
  constructor(message: string) { super(message); this.name = 'CalendarWebBackfillShapeError' }
}

const isMeasure = (key: string): key is CalendarWebBackfillMeasure =>
  (calendarWebBackfillMeasures as readonly string[]).includes(key)

/**
 * 读标准行那一列。坏 JSON／坏形状**上抛**（与 `values_json` 同一档）：静默当成「没有回补值」会把
 * 读者已经看到的数藏起来，而且没有任何地方看得出异常。
 */
export function parseWebBackfillJson(raw: unknown): CalendarWebBackfillByMeasure {
  if (raw === null || raw === undefined) return Object.freeze({})
  if (typeof raw !== 'string') throw new CalendarWebBackfillShapeError('web-backfill-shape: not text')
  if (raw.trim() === '') return Object.freeze({})
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch (error) {
    throw new CalendarWebBackfillShapeError(`web-backfill-json: ${error instanceof Error ? error.message : 'invalid'}`)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CalendarWebBackfillShapeError('web-backfill-shape: not object')
  }
  const out: Partial<Record<CalendarWebBackfillMeasure, CalendarWebBackfillValue>> = {}
  for (const [key, entry] of Object.entries(parsed as Record<string, unknown>)) {
    if (!isMeasure(key)) throw new CalendarWebBackfillShapeError(`web-backfill-shape: unknown measure ${key}`)
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new CalendarWebBackfillShapeError(`web-backfill-shape: ${key}`)
    }
    const record = entry as Record<string, unknown>
    const text = (field: string): string => {
      const value = record[field]
      if (typeof value !== 'string' || value.trim() === '') {
        throw new CalendarWebBackfillShapeError(`web-backfill-shape: ${key}.${field}`)
      }
      return value
    }
    if (record.provider !== 'agent-web') throw new CalendarWebBackfillShapeError(`web-backfill-shape: ${key}.provider`)
    out[key] = Object.freeze({
      value: text('value'), provider: 'agent-web' as const, sourceUrl: text('sourceUrl'),
      fetchedAt: text('fetchedAt'), snippet: text('snippet'), domain: text('domain')
    })
  }
  return Object.freeze(out)
}

/**
 * **优先级只有这一处**：官方值在就用官方的；官方没有、回补有，就用回补并带上来源；
 * 两者都没有就是没有。读者手填由调用方在拿到这个结果之后覆盖（手填 > 源值，既有口径不变）。
 */
export function mergeWebBackfillValues<Value extends { displayValue: string }>(input: Readonly<{
  official: Readonly<Partial<Record<CalendarWebBackfillMeasure, Value | null>>>
  backfill: CalendarWebBackfillByMeasure
}>): Readonly<{
  values: Readonly<Partial<Record<CalendarWebBackfillMeasure, Value | { displayValue: string }>>>
  sources: Readonly<Partial<Record<CalendarWebBackfillMeasure, 'web-backfill'>>>
  provenance: Readonly<Partial<Record<CalendarWebBackfillMeasure, CalendarWebBackfillProvenance>>>
}> {
  const values: Partial<Record<CalendarWebBackfillMeasure, Value | { displayValue: string }>> = {}
  const sources: Partial<Record<CalendarWebBackfillMeasure, 'web-backfill'>> = {}
  const provenance: Partial<Record<CalendarWebBackfillMeasure, CalendarWebBackfillProvenance>> = {}
  for (const measure of calendarWebBackfillMeasures) {
    const official = input.official[measure]
    if (official !== undefined && official !== null && official.displayValue.trim() !== '') {
      values[measure] = official
      continue
    }
    const backfill = input.backfill[measure]
    if (backfill === undefined) continue
    values[measure] = Object.freeze({ displayValue: backfill.value })
    sources[measure] = 'web-backfill'
    provenance[measure] = Object.freeze({
      domain: backfill.domain, sourceUrl: backfill.sourceUrl, fetchedAt: backfill.fetchedAt
    })
  }
  return Object.freeze({ values: Object.freeze(values), sources: Object.freeze(sources), provenance: Object.freeze(provenance) })
}
