import { describe, expect, it } from 'vitest'

import { isInsideQuietHours } from '@platform/notifications/runtime/quietHours'

import { normalizeNotificationSettings } from './notificationSettings'

/**
 * 免打扰时段的**默认值与落库判据**（用户 2026-12-07）。
 *
 * 这一组用例守的是三件「不该发生却被默认值做着」的事：
 * 没设置却替读者挡掉整夜通知、开着却一个窗口都没有、起止相同还显示开启。
 */
describe('免打扰时段：没设置就是没有', () => {
  it('全新设置里没有免打扰（不是默认 22:00–08:00）', () => {
    const settings = normalizeNotificationSettings({})
    expect(settings.quietHours).toBeUndefined()
    // 反向：这里若补一个窗口，`22:00–次日 08:00` 就会在没有读者同意的情况下生效。
    expect(settings.quietHours?.startLocalTime).toBeUndefined()
  })

  it('读到一份不认识的形状也按「没有」处理，不猜窗口', () => {
    expect(normalizeNotificationSettings({ quietHours: '22:00-08:00' }).quietHours).toBeUndefined()
    expect(normalizeNotificationSettings({ quietHours: { enabled: true } }).quietHours).toEqual({
      enabled: false,
      startLocalTime: '',
      endLocalTime: ''
    })
  })

  it('缺时间的「开启」不生效：落成关闭，而不是拿默认值填一个窗口', () => {
    const settings = normalizeNotificationSettings({ quietHours: { enabled: true, startLocalTime: '22:00' } })
    expect(settings.quietHours).toEqual({ enabled: false, startLocalTime: '22:00', endLocalTime: '' })
  })

  it('起止相同按关闭落库（运行时本来就把相同起止判成「不在窗口内」）', () => {
    const settings = normalizeNotificationSettings({
      quietHours: { enabled: true, startLocalTime: '22:00', endLocalTime: '22:00' }
    })
    expect(settings.quietHours).toEqual({ enabled: false, startLocalTime: '22:00', endLocalTime: '22:00' })
  })

  it('合法窗口原样保留；关着时保留填过的值但仍是关闭', () => {
    expect(
      normalizeNotificationSettings({ quietHours: { enabled: true, startLocalTime: '22:00', endLocalTime: '08:00' } })
        .quietHours
    ).toEqual({ enabled: true, startLocalTime: '22:00', endLocalTime: '08:00' })

    expect(
      normalizeNotificationSettings({ quietHours: { enabled: false, startLocalTime: '22:00', endLocalTime: '08:00' } })
        .quietHours
    ).toEqual({ enabled: false, startLocalTime: '22:00', endLocalTime: '08:00' })
  })

  it('非法时间（如 25:00 / 8:00）不算数', () => {
    for (const bad of ['25:00', '8:00', '22:60', '']) {
      const settings = normalizeNotificationSettings({
        quietHours: { enabled: true, startLocalTime: bad, endLocalTime: '08:00' }
      })
      expect(settings.quietHours?.enabled).toBe(false)
    }
  })
})

describe('免打扰时段：跨零点由运行时判定', () => {
  const settings = {
    quietHours: { enabled: true, startLocalTime: '22:00', endLocalTime: '08:00' }
  } as Parameters<typeof isInsideQuietHours>[0]

  const at = (iso: string) => ({ now: () => new Date(iso), timeZone: () => 'UTC' })

  it('22:00–08:00 覆盖凌晨 2 点，但不覆盖中午', () => {
    // 反向：把 02:00 判成「不在窗口内」，等于这个窗口只管上半夜。
    expect(isInsideQuietHours(settings, at('2026-12-07T02:00:00.000Z'))).toBe(true)
    expect(isInsideQuietHours(settings, at('2026-12-07T23:30:00.000Z'))).toBe(true)
    expect(isInsideQuietHours(settings, at('2026-12-07T12:00:00.000Z'))).toBe(false)
    expect(isInsideQuietHours(settings, at('2026-12-07T08:00:00.000Z'))).toBe(false)
  })

  it('关着就是全天都推（不看时间）', () => {
    const off = {
      quietHours: { enabled: false, startLocalTime: '22:00', endLocalTime: '08:00' }
    } as Parameters<typeof isInsideQuietHours>[0]
    expect(isInsideQuietHours(off, at('2026-12-07T02:00:00.000Z'))).toBe(false)
  })
})