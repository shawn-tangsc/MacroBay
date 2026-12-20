import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import { createZodiacHall, createZodiacHallWriter } from '../macro-calendar/zodiacHallIndex'
import { recordDragonHallEntry } from '@capabilities/macro-research'

/**
 * 殿写入（2026-12-09）：只写指针、重做按约定、写失败不拖垮分析。
 */
const run = (overrides: Partial<Record<string, unknown>> = {}) => ({
  id: 'mi-ar-1', eventGroupId: 'mi-eg-1', triggerKey: 'signal.macro-calendar.release-initial',
  triggerEventKey: 'US.CPI|2026-11', queuedAt: '2026-12-09T13:45:00.000Z', attempt: 1, retryOfRunId: null, ...overrides
})

describe('辰龙的殿写入', () => {
  it('writes a pointer row that list and attemptsOf can find', () => {
    const database = new DatabaseSync(':memory:')
    const writer = createZodiacHallWriter(database)
    recordDragonHallEntry({ writer, run: run() as never, summary: { id: 'mi-as-1' } })
    const hall = createZodiacHall(database)
    expect(hall.list({ zodiac: 'dragon', kind: 'release-interpretation' })).toHaveLength(1)
    expect(hall.list()[0]).toMatchObject({ detailTable: 'mi_analysis_summaries', detailId: 'mi-as-1', state: 'done' })
    expect(hall.attemptsOf('US.CPI|2026-11', 'release-interpretation')).toHaveLength(1)
    database.close()
  })

  it('marks a retry with #attempt and retryOf while leaving the first row untouched', () => {
    const database = new DatabaseSync(':memory:')
    const writer = createZodiacHallWriter(database)
    recordDragonHallEntry({ writer, run: run() as never, summary: { id: 'mi-as-1' } })
    recordDragonHallEntry({ writer, run: run({ id: 'mi-ar-2', attempt: 2, retryOfRunId: 'mi-ar-1' }) as never, summary: { id: 'mi-as-2' } })
    const hall = createZodiacHall(database)
    const rows = hall.list({ zodiac: 'dragon', kind: 'release-interpretation' })
    expect(rows).toHaveLength(2)
    expect(rows.some(row => row.id.endsWith('#2'))).toBe(true)
    expect(rows.find(row => row.id.endsWith('#2'))?.retryOf).toBe(rows.find(row => !row.id.endsWith('#2'))?.id)
    expect(rows.find(row => !row.id.endsWith('#2'))?.detailId).toBe('mi-as-1')
    database.close()
  })

  it('never throws when the writer fails — the conclusion stays published', () => {
    const failing = { record: vi.fn(() => { throw new Error('boom') }), } as never
    expect(() => recordDragonHallEntry({ writer: failing, run: run() as never, summary: { id: 'mi-as-1' } })).not.toThrow()
    // 没有 writer 也不许抛。
    expect(() => recordDragonHallEntry({ writer: undefined, run: run() as never, summary: { id: 'mi-as-1' } })).not.toThrow()
  })
})
