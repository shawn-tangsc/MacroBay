import { describe, expect, it, vi } from 'vitest'

import { sanitizeBroadcastAttemptEntries, sanitizeBroadcastEntries } from '../../../desktop/shared/ipc/marketAnalysisBroadcastSanitizer'
import { createCalendarBroadcastReader, calendarBroadcastAttemptOf, calendarBroadcastRecordOf, rendererBroadcastEntryOf } from './analysisTimelineBroadcast'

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
  items: ['ADP 就业人数', '非农就业人口', '失业率'],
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
    const read = createCalendarBroadcastReader({ list: vi.fn(() => [calendarRow()]), listAttempts: vi.fn(() => []) })
    await expect(read({ from: '2026-11-20', to: '2026-12-04' })).resolves.toMatchObject({ state: 'available' })
    const empty = await createCalendarBroadcastReader({ list: vi.fn(() => []), listAttempts: vi.fn(() => []) })
      .call(null, { from: '2026-11-20', to: '2026-12-04' })
    expect(empty).toEqual({ state: 'available', rows: [], attempts: [] })
  })

  it('keeps failed attempts in their own array — never among the published rows', async () => {
    // 这一条是 Chief 2026-12-09 核出来的漏接：`listAttempts` 没上读口，失败了的那一场在殿上等于没发生。
    const delivered = calendarRow()
    const failed = calendarRow({ id: 'broadcast:2026-12-04T15:30:00.000Z:auto', submittedAt: '2026-12-04T14:33:00.000Z' })
    const read = createCalendarBroadcastReader({
      list: vi.fn(() => [delivered]),
      listAttempts: vi.fn(() => [{ ...delivered, submitState: 'delivered' as const }, { ...failed, submitState: 'failed' as const, failureCode: 'channel-rejected' }])
    })
    const result = await read({ from: '2026-12-04', to: '2026-12-04' })
    if (result.state !== 'available') throw new Error('expected an available read')
    // 已发布只来自 `list`：失败那一条不许混进来。
    expect(result.rows.map((row) => row.id)).toEqual([delivered.id])
    // 复盘那一栏拿到全部尝试，失败码如实带着。
    expect(result.attempts).toHaveLength(2)
    expect(result.attempts.find((row) => row.id === failed.id)).toMatchObject({
      submitState: 'failed', failureCode: 'channel-rejected', occurredAt: '2026-12-04T14:33:00.000Z',
      // 对象名逐条带过来：复盘行要写「第一条 等 N 条」，不能只剩一个数。
      items: ['ADP 就业人数', '非农就业人口', '失业率']
    })
    // 这条复盘行的形状要能过页面那一栏的精确键集（映射错了界面就是「读取失败」）。
    expect(sanitizeBroadcastAttemptEntries(result.attempts)).toHaveLength(2)
    // 已发布那一栏的投影仍然只有 delivered 那一条。
    expect(sanitizeBroadcastEntries(result.rows.map(rendererBroadcastEntryOf))).toHaveLength(1)
  })

  it('maps an attempt row with its submit state and failure code, and never invents a reason', () => {
    const failed = calendarBroadcastAttemptOf({ ...calendarRow(), submitState: 'failed', failureCode: 'not-delivered' })
    expect(failed).toMatchObject({ submitState: 'failed', failureCode: 'not-delivered', occurredAt: '2026-12-04T12:33:00.000Z' })
    // 没带失败码就是 null：不写空串、不编一个原因。
    expect(calendarBroadcastAttemptOf({ ...calendarRow(), submitState: 'failed' }).failureCode).toBeNull()
    expect(calendarBroadcastAttemptOf({ ...calendarRow(), submitState: 'delivered' }).summary).toBe('12/04 21:30 发布 · 还有 57 分钟')
    expect(calendarBroadcastAttemptOf({ ...calendarRow({ summary: '   ' }), submitState: 'delivered' }).summary).toBeNull()
    expect(sanitizeBroadcastAttemptEntries([failed])).toHaveLength(1)
  })

  it('reports a read failure as unavailable — never as "no broadcast"', async () => {
    const broken = createCalendarBroadcastReader({ list: vi.fn(() => { throw new Error('database is locked') }), listAttempts: vi.fn(() => []) })
    const result = await broken({ from: '2026-11-20', to: '2026-12-04' })
    expect(result).toMatchObject({ state: 'unavailable', failureCode: 'broadcast-log-unreadable' })
    expect(result).not.toHaveProperty('rows')
    if (result.state !== 'unavailable') return
    expect(result.detail).toContain('database is locked')
  })
})
