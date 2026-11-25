import { describe, expect, it, vi } from 'vitest'
import { readMarketCalendarMonth } from './readMarketCalendarMonth'

const event = (key: string) => ({ eventKey: key }) as never
const source = { eventType: 'economic-indicator', status: 'success', sourceObservedAt: '2026-10-11T09:00:00.000Z' } as never
const query = { month: '2026-10', locale: 'zh' as const, asOf: '2026-10-11T09:00:00.000Z' }

it('follows the cursor, because the later days of the month are on the next page', () => {
  // The bug this guards: reading only page one left the card with the official rows alone.
  const queryMonth = vi.fn(async input => input.cursor === undefined
    ? { state: 'available' as const, month: '2026-10', locale: 'zh' as const, asOf: query.asOf, events: [event('p1')], sources: [], nextCursor: 'c1' }
    : { state: 'available' as const, month: '2026-10', locale: 'zh' as const, asOf: query.asOf, events: [event('p2')], sources: [source] })
  return expect(readMarketCalendarMonth({ queryMonth }, query)).resolves.toEqual({ events: [event('p1'), event('p2')], sources: [source] })
})

it('passes the cursor on, and stops at the first query without one', async () => {
  const queryMonth = vi.fn(async () => ({ state: 'available' as const, month: '2026-10', locale: 'zh' as const, asOf: query.asOf, events: [], sources: [source] }))
  await readMarketCalendarMonth({ queryMonth }, query)
  expect(queryMonth).toHaveBeenCalledTimes(1)
  expect(queryMonth).toHaveBeenCalledWith(query)
})

it('reports the route as unreadable rather than as an empty month', async () => {
  const queryMonth = vi.fn(async () => ({ state: 'unavailable' as const, failureCode: 'query-unavailable' as const }))
  await expect(readMarketCalendarMonth({ queryMonth }, query)).resolves.toBeNull()
})

describe('per-day status markers ride the same month read (R47 §5.2)', () => {
  const dayNote = (day: string) => ({ day, closed: { exchange: 'XNYS' as const } }) as never

  it('keeps them when the pages each carry the whole month, without drawing a day twice', async () => {
    // 契约里 dayNotes 是「这一月」的，每一页都带同一份；按天合并后仍是一天一条。
    const queryMonth = vi.fn(async input => ({
      state: 'available' as const, month: '2026-10', locale: 'zh' as const, asOf: query.asOf,
      events: [event(input.cursor === undefined ? 'p1' : 'p2')], sources: [source],
      dayNotesState: 'available' as const,
      dayNotes: [dayNote('2026-10-12'), dayNote(input.cursor === undefined ? '2026-10-26' : '2026-10-12')],
      ...(input.cursor === undefined ? { nextCursor: 'c1' } : {})
    }))
    const read = await readMarketCalendarMonth({ queryMonth }, query)
    expect(read?.dayNotes?.map((note) => note.day)).toEqual(['2026-10-12', '2026-10-26'])
    expect(read?.dayNotesState).toBe('available')
  })

  it('leaves the field absent when a read did not carry it — absent is not "no closures"', async () => {
    const queryMonth = vi.fn(async () => ({
      state: 'available' as const, month: '2026-10', locale: 'zh' as const, asOf: query.asOf,
      events: [], sources: [source]
    }))
    const read = await readMarketCalendarMonth({ queryMonth }, query)
    expect(read).not.toBeNull()
    expect(read).not.toHaveProperty('dayNotes')
    expect(read).not.toHaveProperty('dayNotesState')
  })
})
