/**
 * The fact block appended to the question when the reader has an event selected.
 *
 * Reading only, and deliberately blunt about incompleteness: a partial context states that it is
 * partial, and an unavailable one says so instead of shipping an empty list — the agent must know
 * the difference between "nothing happened" and "we hold nothing", or it will narrate the silence.
 */

/** 只声明本格式化用到的字段；产品查询结果的结构与之兼容。 */
export type CalendarEventFactContextResult = Readonly<{
  facts: readonly Readonly<{ factId: string; metric: string; value: string }>[]
  evidenceRefs: readonly string[]
  coverage: 'available' | 'partial' | 'unavailable'
  caveats: readonly string[]
}>

export type CalendarEventFactContextText = Readonly<{
  factsHeading: string; factsUnavailable: string; factsPartial: string; factsEvidence: string
  /**
   * 「这段时间的日历没读到」——与 `factsUnavailable`（读到了，但没有这条事件的数据）不是一句。
   * 文案键由产品文案表提供；未提供时退回旧句，但那时两种意思还混在一起。
   */
  factsUnreadable?: string
}>

export function formatCalendarEventFactContext(
  result: CalendarEventFactContextResult,
  text: CalendarEventFactContextText
): string {
  if (result.coverage === 'unavailable' && result.caveats.includes('calendar-unreadable') && text.factsUnreadable) {
    return `[${text.factsHeading}: ${text.factsUnreadable}]`
  }
  if (result.coverage === 'unavailable' || result.facts.length === 0) {
    return `[${text.factsHeading}: ${text.factsUnavailable}]`
  }
  const lines = result.facts.map(fact => `${fact.metric} ${fact.value}`)
  if (result.coverage === 'partial') lines.unshift(text.factsPartial)
  if (result.evidenceRefs.length > 0) lines.push(`${text.factsEvidence}: ${result.evidenceRefs.join(', ')}`)
  return `[${text.factsHeading}]\n${lines.join('\n')}`
}
