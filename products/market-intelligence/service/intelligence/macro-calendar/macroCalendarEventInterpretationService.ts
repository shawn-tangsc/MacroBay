import type { DatabaseSync } from 'node:sqlite'

import type { MacroCalendarInterpretationInput, MacroCalendarInterpretationView } from '../../../contracts/macro/economicCalendarQueryContracts'
import { registeredEventNames } from '../../../contracts/indicatorNames'
import { gradeCalendarEvent } from './calendarEventImportance'
import type { MacroCalendarRepository } from './macroCalendarRepository'
import type { MacroCalendarRevision } from './macroCalendarContracts'
import { buildCalendarInterpretationEnvelope } from './interpretation/calendarEventInterpretationEnvelope'
import type { createCalendarInterpretationGenerator } from './interpretation/calendarEventInterpretationGenerator'
import { calendarInterpretationDataKey, calendarInterpretationTier } from './interpretation/calendarEventInterpretationPolicy'
import { readCalendarInterpretation } from './interpretation/calendarEventInterpretationStore'

/**
 * 解读的读写口（R36 #34 第二半）：**档门控在服务侧，界面只是发起方**。
 *
 * 界面不需要知道「这一条是高档还是中档」——它只问「有没有」，没有就说「生成一次」。
 * 低档与未分级在服务侧直接 `not-applicable`，所以「低档也生成」在结构上做不到，
 * 不是靠渲染层记得不去调。
 */
/**
 * **有效事件里的值**（2026-12-10 事故）：`mi_macro_calendar_revisions` 的 `lifecycle_state`
 * 只认计划行（真库 114 行 scheduled / 9 行 released），今天发布的 CPI 在那一张表里是
 * `scheduled`，它的「已发布 + 实际值」是月页/详情在查询时合并进来的。
 *
 * 所以补生成除了 `eventKey` 还交一份**合并后的值**：有它就用它算 dataKey 与正文，
 * 没有就退回 revisions 那一份（原有行为不变）。
 */
export type MacroCalendarInterpretationFacts = Readonly<{
  actual: string
  previous?: string
  consensus?: string
  scheduledDate?: string
  scheduledAt?: string
}>

export type MacroCalendarInterpretationService = Readonly<{
  read: (input: MacroCalendarInterpretationInput, facts?: MacroCalendarInterpretationFacts) => MacroCalendarInterpretationView
  request: (input: MacroCalendarInterpretationInput) => Promise<MacroCalendarInterpretationView>
  /** 后台补生成（高档）：失败不重试，口径与 `request` 的自动路径一致。 */
  backfill: (input: MacroCalendarInterpretationInput, facts?: MacroCalendarInterpretationFacts) => Promise<MacroCalendarInterpretationView>
}>

export type MacroCalendarInterpretationServiceDeps = Readonly<{
  repository: Pick<MacroCalendarRepository, 'getEffectiveEventAsOf' | 'listEffectiveMonthAsOf'>
  database: DatabaseSync
  generator: ReturnType<typeof createCalendarInterpretationGenerator>
  now: () => string
  /** 往期读多少个月：够覆盖季度指标的三期即可（GDP 是季频）。 */
  historyMonths?: number
}>

const historyMonthsDefault = 6
/** 与服务侧同一份上限：`listEffectiveMonthAsOf` 只取一个月的事件，这里不需要翻页。 */
const monthLimit = 40

export function createMacroCalendarInterpretationService(deps: MacroCalendarInterpretationServiceDeps): MacroCalendarInterpretationService {
  /** revisions 那一份 + 有效事件读口合并进来的值：有合并值就用它（判据与正文都按它）。 */
  function mergedRevision(revision: MacroCalendarRevision, facts?: MacroCalendarInterpretationFacts): MacroCalendarRevision {
    if (facts === undefined || facts.actual.trim() === '') return revision
    const value = (displayValue: string | undefined): MacroCalendarRevision['actual'] =>
      displayValue === undefined || displayValue.trim() === '' ? undefined : { displayValue, numericValue: undefined }
    return Object.freeze({
      ...revision,
      actual: value(facts.actual),
      ...(facts.previous === undefined ? {} : { previous: value(facts.previous) }),
      ...(facts.consensus === undefined ? {} : { consensus: value(facts.consensus) }),
      ...(facts.scheduledDate === undefined ? {} : { scheduledDate: facts.scheduledDate }),
      ...(facts.scheduledAt === undefined ? {} : { scheduledAt: facts.scheduledAt })
    })
  }

  function resolve(input: MacroCalendarInterpretationInput, facts?: MacroCalendarInterpretationFacts): Readonly<{
    revision: MacroCalendarRevision
    dataKey: string
  }> | undefined {
    const revision = deps.repository.getEffectiveEventAsOf({ eventKey: input.eventKey, asOf: deps.now() })
    if (revision === undefined) return undefined
    const effective = mergedRevision(revision, facts)
    const dataKey = calendarInterpretationDataKey(displayValues(effective))
    return { revision: effective, dataKey }
  }

  function read(input: MacroCalendarInterpretationInput, facts?: MacroCalendarInterpretationFacts): MacroCalendarInterpretationView {
    const resolved = resolve(input, facts)
    if (resolved === undefined) return { state: 'absent' }
    // 没有实际值就不该有解读：这一段没有「这次偏了多少」可讲，调模型只会写出一段「尚未公布」。
    // 读者提前打开看到的是缺值三态（详情其余部分照旧），不是一段模型文字。
    if (!hasActual(resolved.revision)) return { state: 'absent' }
    if (calendarInterpretationTier(resolved.revision.importanceGrade) === 'never') return { state: 'not-applicable' }
    const row = readCalendarInterpretation(deps.database, {
      eventKey: input.eventKey, dataKey: resolved.dataKey, locale: input.locale
    })
    if (row === undefined) return { state: 'absent' }
    if (row.state === 'ready' && row.text !== undefined) {
      return { state: 'ready', text: row.text, generatedAt: row.generatedAt, evidenceScope: row.evidenceScope }
    }
    return { state: 'failed', failureCode: row.failureCode ?? 'provider-error' }
  }

  async function generate(input: MacroCalendarInterpretationInput, trigger: 'auto' | 'request', facts?: MacroCalendarInterpretationFacts): Promise<MacroCalendarInterpretationView> {
    const resolved = resolve(input, facts)
    if (resolved === undefined) return { state: 'absent' }
    const revision = resolved.revision
    // 产品 2026-11-25 护栏一：**没有实际值不生成**。这里不落失败标记——还没到生成的时候。
    if (!hasActual(revision)) return { state: 'absent' }
    const result = await deps.generator.generate({
      eventKey: input.eventKey,
      family: familyOf(revision),
      importance: revision.importanceGrade,
      locale: input.locale,
      values: displayValues(revision),
      trigger,
      buildEnvelope: () => buildCalendarInterpretationEnvelope({
        event: {
          eventKey: input.eventKey,
          title: readableName(revision, input.locale),
          country: revision.countryCode,
          importance: revision.importanceGrade ?? 'medium',
          periodKey: revision.periodKey,
          scheduledDate: revision.scheduledDate,
          ...(revision.scheduledAt === undefined ? {} : { scheduledAt: revision.scheduledAt }),
          ...(revision.actual === undefined ? {} : { actual: revision.actual.displayValue }),
          ...(revision.previous === undefined ? {} : { previous: revision.previous.displayValue }),
          ...(revision.consensus === undefined ? {} : { consensus: revision.consensus.displayValue }),
          // 原始值只作为「引用的数有没有出处」的补充：展示串会被精度取整，原文的那一位才是源给的数。
          ...(revision.actual?.numericValue === undefined ? {} : { actualNumber: revision.actual.numericValue }),
          ...(revision.previous?.numericValue === undefined ? {} : { previousNumber: revision.previous.numericValue }),
          ...(revision.consensus?.numericValue === undefined ? {} : { consensusNumber: revision.consensus.numericValue }),
          source: sourceNameOf(revision.providerId)
        },
        history: historyOf(revision)
      })
    })
    if (result.state === 'ready') {
      return { state: 'ready', text: result.text, generatedAt: result.generatedAt, evidenceScope: result.evidenceScope }
    }
    if (result.state === 'failed') return { state: 'failed', failureCode: result.failureCode }
    return { state: 'not-applicable' }
  }

  /** 往期：同一指标键、已发布、在本期之前，最近的几条（最多三条，按发布日倒序）。 */
  function historyOf(revision: MacroCalendarRevision): readonly Readonly<{ periodKey: string; actual?: string; previous?: string }>[] {
    const months = deps.historyMonths ?? historyMonthsDefault
    const anchor = new Date(`${revision.scheduledDate}T00:00:00.000Z`)
    const rows: MacroCalendarRevision[] = []
    for (let offset = 1; offset <= months; offset += 1) {
      const start = new Date(anchor)
      start.setUTCMonth(start.getUTCMonth() - offset, 1)
      const end = new Date(start)
      end.setUTCMonth(end.getUTCMonth() + 1, 1)
      rows.push(...deps.repository.listEffectiveMonthAsOf({
        monthStart: start.toISOString().slice(0, 10),
        monthEndExclusive: end.toISOString().slice(0, 10),
        asOf: deps.now(), limit: monthLimit
      }))
    }
    return rows
      .filter((row) => row.eventNameKey === revision.eventNameKey && row.eventFamily === revision.eventFamily &&
        row.lifecycleState === 'released' && row.actual !== undefined && row.scheduledDate < revision.scheduledDate)
      .sort((left, right) => right.scheduledDate.localeCompare(left.scheduledDate))
      .slice(0, 3)
      .map((row) => ({
        periodKey: row.periodKey,
        ...(row.actual === undefined ? {} : { actual: row.actual.displayValue }),
        ...(row.previous === undefined ? {} : { previous: row.previous.displayValue })
      }))
  }

  return {
    read,
    request: (input) => generate(input, 'request'),
    backfill: (input, facts) => generate(input, 'auto', facts)
  }
}

/** 「有实际值」只认展示串非空：空串是源还没给，不是给了 0。 */
/**
 * 族：与重要性表同一套名字（指标码第二段 / 官方标题键归到同一个族名）。
 * 只用于用量计数——**不参与判档**，档仍由 `importanceGrade` 给。
 */
function familyOf(revision: MacroCalendarRevision): string {
  const isMetricKey = revision.eventNameKey.includes('.')
  const graded = gradeCalendarEvent({
    countryCode: revision.countryCode,
    ...(isMetricKey ? { metricKey: revision.eventNameKey } : { titleKey: revision.eventNameKey }),
    eventFamily: revision.eventFamily
  })
  return graded?.family ?? revision.eventFamily
}

function hasActual(revision: MacroCalendarRevision): boolean {
  return revision.actual !== undefined && revision.actual.displayValue.trim().length > 0
}

function displayValues(revision: MacroCalendarRevision): Readonly<{ actual?: string; consensus?: string; previous?: string }> {
  return {
    ...(revision.actual === undefined ? {} : { actual: revision.actual.displayValue }),
    ...(revision.consensus === undefined ? {} : { consensus: revision.consensus.displayValue }),
    ...(revision.previous === undefined ? {} : { previous: revision.previous.displayValue })
  }
}

/** 标题：九个已注册发布用同一张名字表（不新写一份措辞），其余退回指标键本身。 */
function readableName(revision: MacroCalendarRevision, locale: 'zh-CN' | 'en-US'): string {
  const names = registeredEventNames[locale] as Record<string, string>
  return names[revision.eventNameKey] ?? revision.eventNameKey
}

/** 来源显示名：与日历其它面同一套（BLS / BEA / Fed），认不出就用 feed id。 */
function sourceNameOf(providerId: string): string {
  if (providerId === 'macro-calendar-bls') return 'BLS'
  if (providerId === 'macro-calendar-bea') return 'BEA'
  if (providerId === 'macro-calendar-fed') return 'Fed'
  return providerId
}