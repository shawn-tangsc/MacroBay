import { emitCalendarStreamLine } from '../application/calendarPorts'

export type CalendarCollectionStreamOutcome = Readonly<{
  counts?: Readonly<{ appended: number }>
  reason?: string
  reasonCode?: string
}>

export type CalendarCollectionStream = Readonly<{
  finish: (outcome?: CalendarCollectionStreamOutcome) => void
  fail: (outcome: CalendarCollectionStreamOutcome) => void
  skip: (outcome?: CalendarCollectionStreamOutcome) => void
}>

export function beginCalendarCollectionStreamLine(sourceId: string): CalendarCollectionStream {
  let settled = false
  return Object.freeze({
    finish: (outcome = {}) => {
      if (settled) return
      settled = true
      emitCalendarStreamLine({
        sourceId,
        outcome: 'completed',
        ...(outcome.counts === undefined ? {} : { added: outcome.counts.appended })
      })
    },
    fail: (outcome) => {
      if (settled) return
      settled = true
      emitCalendarStreamLine({
        sourceId,
        outcome: 'failed',
        ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
        ...(outcome.reasonCode === undefined ? {} : { reasonCode: outcome.reasonCode })
      })
    },
    skip: (outcome = {}) => {
      if (settled) return
      settled = true
      emitCalendarStreamLine({
        sourceId,
        outcome: 'skipped',
        ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
        ...(outcome.reasonCode === undefined ? {} : { reasonCode: outcome.reasonCode })
      })
    }
  })
}

export function failCollectionStream(stream: CalendarCollectionStream | undefined, error: unknown): void {
  if (stream === undefined) return
  const message = error instanceof Error ? error.message.trim() : ''
  stream.fail(message === '' ? {} : { reason: message })
}

export function settleOfficialScheduleStream(
  stream: CalendarCollectionStream | undefined,
  result: unknown
): void {
  if (stream === undefined || result === null || typeof result !== 'object' || Array.isArray(result)) return
  const value = result as Readonly<Record<string, unknown>>
  if (value.state === 'skipped' || value.state === 'failed') {
    const outcome = typeof value.failureCode === 'string' ? { reasonCode: value.failureCode } : {}
    if (value.state === 'skipped') stream.skip(outcome)
    else stream.fail(outcome)
    return
  }
  if (value.state === 'updated') {
    if (value.healthStatus === 'healthy') stream.finish()
    else if (value.healthStatus === 'paused') stream.skip({ reasonCode: 'provider-disabled' })
    else stream.fail({ reasonCode: 'collect-failed' })
    return
  }
  stream.fail({})
}
