import { describe, expect, it, vi } from 'vitest'

import { sanitizeBroadcastEntries } from '../../../desktop/shared/ipc/marketAnalysisBroadcastSanitizer'
import { createCalendarBroadcastReader, calendarBroadcastRecordOf, rendererBroadcastEntryOf } from './analysisTimelineBroadcast'

/**
 * 殿上那一栏的数据源接线（用户 2026-12-04 20:36：手机上两条丑牛，殿上一条都没有）。
 *
 * 日历线写自己的记录、给只读口；这里钉三件事：
 * ① 字段名两侧不同，映射只在这一处；档位认不出也**不许丢行**（真实播报必须上殿）；
 * ② 空数组只有一个含义——这段确实没有播报；
 * ③ **读失败写成 `unavailable`**，绝不吞成空数组（那会让读者以为手机收到的那两条根本没发过）。
 */
const calendarRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'broadcast:2026-12-04T13:30:00.000Z:auto',
  trigger: 'auto' as const,
  slot: '1h',
  scheduledAt: '2026-12-04T13:30:00.000Z',
  countryCode: 'CA',
  itemCount: 3,
  summary: '12/04 21:30 发布 · 还有 57 分钟',
  submittedAt: '2026-12-04T12:33:00.000Z',
  ...overrides
})

describe('日历播报那一栏的接线', () => {
  it('maps the calendar row onto the wire row both renderer halves already validate', () => {
    const record = calendarBroadcastRecordOf(calendarRow())
    expect(record).toMatchObject({
      id: 'broadcast:2026-12-04T13:30:00.000Z:auto',
      triggerMode: 'auto',
      tier: '1h',
      scheduledAt: '2026-12-04T13:30:00.000Z',
      itemCount: 3,
      summary: '12/04 21:30 发布 · 还有 57 分钟',
      submittedAt: '2026-12-04T12:33:00.000Z'
    })
    // 进渲染层那一刻的形状要能过那一栏的精确键集（映射错了会在界面上变成「读取失败」）。
    expect(sanitizeBroadcastEntries([rendererBroadcastEntryOf(record)])).toHaveLength(1)
  })

  it('keeps a real broadcast even when its tier is one this side has never labelled', () => {
    expect(calendarBroadcastRecordOf(calendarRow({ slot: 'daytype' })).tier).toBe('daytype')
    // 档位不是这一行给读者看的东西；认不出就记 other，不许让整栏读不到。
    expect(calendarBroadcastRecordOf(calendarRow({ slot: 'future-tier' })).tier).toBe('other')
    expect(sanitizeBroadcastEntries([rendererBroadcastEntryOf(calendarBroadcastRecordOf(calendarRow({ slot: 'future-tier' })))]))
      .toHaveLength(1)
  })

  it('answers with the rows the log holds, and an empty array only when there are none', async () => {
    const read = createCalendarBroadcastReader(vi.fn(() => [calendarRow()]))
    await expect(read({ from: '2026-11-20', to: '2026-12-04' })).resolves.toMatchObject({ state: 'available' })
    const empty = await createCalendarBroadcastReader(vi.fn(() => [])).call(null, { from: '2026-11-20', to: '2026-12-04' })
    expect(empty).toEqual({ state: 'available', rows: [] })
  })

  it('reports a read failure as unavailable — never as "no broadcast"', async () => {
    const broken = createCalendarBroadcastReader(vi.fn(() => { throw new Error('database is locked') }))
    const result = await broken({ from: '2026-11-20', to: '2026-12-04' })
    expect(result).toMatchObject({ state: 'unavailable', failureCode: 'broadcast-log-unreadable' })
    expect(result).not.toHaveProperty('rows')
    if (result.state !== 'unavailable') return
    expect(result.detail).toContain('database is locked')
  })
})
