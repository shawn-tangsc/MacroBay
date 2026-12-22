import { describe, expect, it } from 'vitest'

import {
  usEquitySessionAt,
  type UsEquitySessionDeps
} from '@capabilities/market-watch'
import type { UsEquityTradingDayClosures } from '@capabilities/event-watch/browser'

const utc = (date: string, time: string): number => Date.parse(`${date}T${time}Z`)

const closuresOf = (input: Partial<UsEquityTradingDayClosures> = {}): UsEquityTradingDayClosures => ({
  closed: input.closed ?? new Set(),
  earlyClose: input.earlyClose ?? new Map(),
  ...(input.lateOpen === undefined ? {} : { lateOpen: input.lateOpen })
})

describe('usEquitySessionAt：交易时段唯一判读', () => {
  it('周二美股：盘前/盘中/盘后/隔夜各归各段', () => {
    // 2026-12-22 周二；UTC-5（EST）
    expect(usEquitySessionAt(utc('2026-12-22', '09:00:00')).session).toBe('pre-market') // 04:00 ET
    expect(usEquitySessionAt(utc('2026-12-22', '14:29:00')).session).toBe('pre-market') // 09:29 ET
    expect(usEquitySessionAt(utc('2026-12-22', '14:30:00')).session).toBe('regular') // 09:30 ET
    expect(usEquitySessionAt(utc('2026-12-22', '20:59:00')).session).toBe('regular') // 15:59 ET
    expect(usEquitySessionAt(utc('2026-12-22', '21:00:00')).session).toBe('after-hours') // 16:00 ET
    expect(usEquitySessionAt(utc('2026-12-23', '00:59:00')).session).toBe('after-hours') // 19:59 ET
    const overnight = usEquitySessionAt(utc('2026-12-23', '01:00:00')) // 20:00 ET
    expect(overnight).toMatchObject({ session: 'closed', closureKind: 'overnight' })
    expect(usEquitySessionAt(utc('2026-12-22', '08:59:00')).session).toBe('closed') // 03:59 ET
  })

  it('周末与假日是 closed-holiday，并区分 weekend / holiday', () => {
    const saturday = usEquitySessionAt(utc('2026-12-19', '17:00:00')) // 12:00 ET 周六
    expect(saturday).toMatchObject({ session: 'closed-holiday', closureKind: 'weekend' })
    const christmas = usEquitySessionAt(utc('2026-12-25', '17:00:00')) // 12:00 ET 周五圣诞
    expect(christmas).toMatchObject({ session: 'closed-holiday', closureKind: 'holiday' })
  })

  it('半日市按日历早收时刻切盘中/盘后（13:00–17:00）并标 earlyClose', () => {
    const closures = closuresOf({ earlyClose: new Map([['2026-11-27', '13:00']]) })
    const morning = usEquitySessionAt(utc('2026-11-27', '17:30:00'), { closures }) // 12:30 ET
    expect(morning).toMatchObject({ session: 'regular', earlyClose: true, calendarBasis: 'source' })
    const afterClose = usEquitySessionAt(utc('2026-11-27', '18:30:00'), { closures }) // 13:30 ET
    expect(afterClose).toMatchObject({ session: 'after-hours', earlyClose: true })
    const afterHoursEnd = usEquitySessionAt(utc('2026-11-27', '22:30:00'), { closures }) // 17:30 ET
    expect(afterHoursEnd).toMatchObject({ session: 'closed', closureKind: 'overnight' })
  })

  it('日历说早收却没给可用时刻：unknown（不猜成 16:00 收）', () => {
    const closures = closuresOf({ earlyClose: new Map([['2026-11-27', 'noon']]) })
    expect(usEquitySessionAt(utc('2026-11-27', '18:30:00'), { closures }).session).toBe('unknown')
  })

  it('延后开市没有开市时刻：09:30 到收盘之间 unknown；盘前照常', () => {
    const closures = closuresOf({ lateOpen: new Set(['2026-12-22']) })
    expect(usEquitySessionAt(utc('2026-12-22', '14:45:00'), { closures }).session).toBe('unknown') // 09:45 ET
    expect(usEquitySessionAt(utc('2026-12-22', '13:00:00'), { closures }).session).toBe('pre-market') // 08:00 ET
  })

  it('读日历抛错或时刻不可解析：unknown', () => {
    const deps: UsEquitySessionDeps = { readClosures: () => { throw new Error('calendar-db-unreadable') } }
    expect(usEquitySessionAt(utc('2026-12-22', '15:00:00'), deps).session).toBe('unknown')
    expect(usEquitySessionAt(Number.NaN).session).toBe('unknown')
  })

  it('没有闭市表时按规则兜底并标 calendarBasis=rule', () => {
    const reading = usEquitySessionAt(utc('2026-12-22', '15:00:00'))
    expect(reading).toMatchObject({ session: 'regular', calendarBasis: 'rule' })
  })
})
