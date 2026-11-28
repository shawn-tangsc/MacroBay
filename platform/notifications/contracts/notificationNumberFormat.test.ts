import { describe, expect, it } from 'vitest'
import { formatNotificationNumber } from './notificationNumberFormat'

/**
 * 这两组用例钉的是同一件事的两半：**默认路径一个字都不许变**，更多位数只能由调用方显式开口。
 *
 * 另一半在费率线上：±0.000422% 这种读数走默认路径会被印成「0.0%」，正文等于没写。
 */
describe('数字参数格式化：默认路径是兼容锁（契约 v2.42）', () => {
  it('pct 不传精度时仍保留一位小数，0.04 就是 0.0%', () => {
    // 0.0% 是**现状**，不是期望：老调用方（ETF 净流出、持仓跌幅）的输出必须逐字不变，
    // 费率要更多位数只能自己传 `significantDigits`。改了默认值就是悄悄改所有人的句子。
    expect(formatNotificationNumber({ number: 0.04, kind: 'pct' }, 'zh-CN')).toBe('0.0%')
    expect(formatNotificationNumber({ number: 2.3, kind: 'pct' }, 'zh-CN')).toBe('2.3%')
    // 整数不拖 `.0`
    expect(formatNotificationNumber({ number: 3, kind: 'pct' }, 'zh-CN')).toBe('3%')
  })

  it('usd / multiple / count 三种单位不受这次改动影响', () => {
    expect(formatNotificationNumber({ number: -420_000_000, kind: 'usd' }, 'zh-CN')).toBe('4.2 亿美元')
    expect(formatNotificationNumber({ number: -420_000_000, kind: 'usd' }, 'en-US')).toBe('$420M')
    expect(formatNotificationNumber({ number: 3.1, kind: 'multiple' }, 'zh-CN')).toBe('3.1 倍')
    expect(formatNotificationNumber({ number: 3.1, kind: 'multiple' }, 'en-US')).toBe('3.1×')
    expect(formatNotificationNumber({ number: 3.6, kind: 'count' }, 'zh-CN')).toBe('4')
  })

  it('非有限数仍然格式化不出东西（不许印 NaN）', () => {
    expect(formatNotificationNumber({ number: Number.NaN, kind: 'pct' }, 'zh-CN')).toBeNull()
    expect(formatNotificationNumber({ number: Number.POSITIVE_INFINITY, kind: 'usd' }, 'zh-CN')).toBeNull()
  })
})

describe('数字参数格式化：按有效数字保留（费率这类小数显式开口）', () => {
  it('0.007514 要印出非零有效位，不能是 0.0%', () => {
    const formatted = formatNotificationNumber({ number: 0.007514, kind: 'pct' }, 'zh-CN', { significantDigits: 4 })
    expect(formatted).toBe('0.007514%')
    expect(formatted).not.toBe('0.0%')
  })

  it('负数的绝对值照常印出非零有效位：符号归文案，格式化器只给量', () => {
    // 契约第一条：符号不进正文。费率文案里已经写了「前值 −{previousRate}」，
    // 这里再补一个负号就会印成「−−0.000422%」。
    expect(formatNotificationNumber({ number: -0.000422, kind: 'pct' }, 'zh-CN', { significantDigits: 4 }))
      .toBe('0.000422%')
  })

  it('至少三位有效数字成立：三位也够读出强弱，末尾的 0 去掉', () => {
    expect(formatNotificationNumber({ number: 0.007514, kind: 'pct' }, 'zh-CN', { significantDigits: 3 }))
      .toBe('0.00751%')
    expect(formatNotificationNumber({ number: 0.000422, kind: 'pct' }, 'zh-CN', { significantDigits: 3 }))
      .toBe('0.000422%')
    // 0.03 在四位有效数字下是 0.0300，尾部 0 不该留在读者眼前。
    expect(formatNotificationNumber({ number: 0.03, kind: 'pct' }, 'zh-CN', { significantDigits: 4 }))
      .toBe('0.03%')
    expect(formatNotificationNumber({ number: 0.004, kind: 'pct' }, 'zh-CN', { significantDigits: 4 }))
      .toBe('0.004%')
  })

  it('英文与中文同值同位数：pct 不分语言', () => {
    expect(formatNotificationNumber({ number: 0.007514, kind: 'pct' }, 'en-US', { significantDigits: 4 }))
      .toBe('0.007514%')
  })

  it('只有 pct 认精度：别的单位传了就是形状错，返回 null 而不是悄悄换口径', () => {
    // 静默忽略会让调用方以为自己拿到了更多位数；返回 null 会让整条通知按「数字印不出」拒收，
    // 用错单位的人第一次就会看见。
    expect(formatNotificationNumber({ number: 420_000_000, kind: 'usd' }, 'zh-CN', { significantDigits: 4 }))
      .toBeNull()
    expect(formatNotificationNumber({ number: 3.1, kind: 'multiple' }, 'zh-CN', { significantDigits: 4 }))
      .toBeNull()
    expect(formatNotificationNumber({ number: 3, kind: 'count' }, 'zh-CN', { significantDigits: 4 }))
      .toBeNull()
  })

  it('位数不在 1..10 之间不接受：2.5 位有效数字没有意义', () => {
    expect(formatNotificationNumber({ number: 0.007514, kind: 'pct' }, 'zh-CN', { significantDigits: 0 }))
      .toBeNull()
    expect(formatNotificationNumber({ number: 0.007514, kind: 'pct' }, 'zh-CN', { significantDigits: 11 }))
      .toBeNull()
    expect(formatNotificationNumber({ number: 0.007514, kind: 'pct' }, 'zh-CN', { significantDigits: 2.5 }))
      .toBeNull()
  })
})