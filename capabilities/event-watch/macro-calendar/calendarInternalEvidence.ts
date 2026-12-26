import type { MarketCalendarEvent } from '../contracts/marketCalendarEventContracts'
import type {
  CalendarBroadcastEvidenceInput,
  CalendarInternalEvidence
} from '../contracts/calendarInternalEvidenceContracts'
import { calendarEventKeyOfIdentity } from '../schema/marketCalendarEventIdentity'
import { officialSourceStateFor } from './rendering/marketCalendarMappingRulesRead'

/**
 * 丑牛播报素材的证据读口（§9.45.4 `calendar-broadcast:<eventKey>:<scheduledAt>`）：
 * 读 event-watch 公开读口当前事件（有前值/实际值/预期/官网就带，缺则缺）；没有分析快照指纹，
 * 不冒充快照；读不到就是 unavailable/not-found，不重取不猜。
 *
 * `eventKey` 可能是播报侧稳定身份（`国家|指标|期次|首发布日`），也可能是标准事件 UUID：
 * 两种都由本函数解析到同一条标准表事件（公开读口按 UUID 反查）。
 */
export type CalendarBroadcastEvidenceDeps = Readonly<{
  queryEventByKey: (input: Readonly<{ eventKey: string; locale: 'zh' | 'en'; asOf: string }>) =>
    MarketCalendarEvent | undefined
  now: () => string
}>

function unavailable(
  sourceRef: string, reason: 'not-found' | 'archive-unavailable', fetchedAt: string
): CalendarInternalEvidence {
  return Object.freeze({
    sourceRef, status: 'unavailable', reason, title: null, publishedAt: null,
    fetchedAt, content: null, data: null
  })
}

function resolveEvent(
  deps: CalendarBroadcastEvidenceDeps,
  eventKey: string,
  asOf: string
): MarketCalendarEvent | undefined {
  const direct = deps.queryEventByKey({ eventKey, locale: 'zh', asOf })
  if (direct !== undefined) return direct
  const parts = eventKey.split('|')
  if (parts.length !== 4) return undefined
  const [countryCode, metricKey, periodKey, firstScheduledDate] = parts
  if (countryCode === undefined || metricKey === undefined || periodKey === undefined
    || firstScheduledDate === undefined) return undefined
  const derived = calendarEventKeyOfIdentity({ countryCode, metricKey, periodKey, firstScheduledDate })
  return deps.queryEventByKey({ eventKey: derived, locale: 'zh', asOf })
}

export function createCalendarBroadcastEvidenceReader(deps: CalendarBroadcastEvidenceDeps):
(input: CalendarBroadcastEvidenceInput) => CalendarInternalEvidence {
  return (input) => {
    const fetchedAt = deps.now()
    const sourceRef = `calendar-broadcast:${input.eventKey}:${input.scheduledAt}`
    let event: MarketCalendarEvent | undefined
    try {
      event = resolveEvent(deps, input.eventKey, fetchedAt)
    } catch {
      return unavailable(sourceRef, 'archive-unavailable', fetchedAt)
    }
    if (event === undefined) return unavailable(sourceRef, 'not-found', fetchedAt)

    const actual = event.providerActual?.displayValue?.trim()
    const previous = event.providerPrevious?.displayValue?.trim()
    const consensus = event.consensus?.displayValue?.trim()
    const values = {
      ...(actual === undefined || actual === '' ? {} : { actual }),
      ...(previous === undefined || previous === '' ? {} : { previous }),
      ...(consensus === undefined || consensus === '' ? {} : { consensus })
    }
    const official = officialSourceStateFor(event.eventNameKey)
    const officialSource = official.kind === 'verified'
      ? { kind: 'verified' as const, agency: official.agency, url: official.url }
      : official.kind === 'pending' ? { kind: 'pending' as const } : undefined

    const lines = [event.title]
    if (event.periodKey !== undefined && event.periodKey.trim() !== '') lines.push(`期次：${event.periodKey.trim()}`)
    lines.push(`发布时刻：${event.scheduledAt}`)
    if (values.actual !== undefined) lines.push(`实际值：${values.actual}`)
    if (values.previous !== undefined) lines.push(`前值：${values.previous}`)
    if (values.consensus !== undefined) lines.push(`机构预期：${values.consensus}`)
    if (officialSource?.kind === 'verified') {
      lines.push(`官网来源：${officialSource.agency} · ${officialSource.url}`)
    }
    lines.push(`来源：${event.source}（观测于 ${event.sourceObservedAt}）`)

    return Object.freeze({
      sourceRef, status: 'ok', reason: null,
      title: event.title, publishedAt: input.scheduledAt, fetchedAt,
      content: lines.join('\n'),
      data: Object.freeze({
        kind: 'calendar-broadcast',
        eventKey: input.eventKey, scheduledAt: input.scheduledAt,
        standardEventKey: event.eventKey,
        title: event.title,
        ...(event.countryCode === null ? {} : { countryCode: event.countryCode }),
        ...(event.periodKey === undefined ? {} : { periodKey: event.periodKey }),
        ...(event.firstScheduledDate === undefined ? {} : { firstScheduledDate: event.firstScheduledDate }),
        ...(event.eventNameKey === undefined ? {} : { metricKey: event.eventNameKey }),
        ...(event.importance === undefined ? {} : { importance: event.importance }),
        eventScheduledAt: event.scheduledAt,
        ...(event.timePrecision === undefined ? {} : { timePrecision: event.timePrecision }),
        actual: values.actual ?? null, previous: values.previous ?? null, consensus: values.consensus ?? null,
        ...(officialSource === undefined ? {} : { official: officialSource }),
        source: event.source,
        sourceObservedAt: event.sourceObservedAt,
        coverage: event.coverage,
        asOf: fetchedAt
      })
    })
  }
}
