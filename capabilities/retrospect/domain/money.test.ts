import { describe, expect, it } from 'vitest'

import {
  addMoney,
  compareMoney,
  isMoney,
  multiplyMoney,
  negateMoney,
  normalizeMoney,
  subtractMoney
} from './money'

/**
 * 金额与数量一律走十进制字符串（技术设计 §4）：不经 JS number，
 * 保证 0.1 + 0.2 与大额整数不丢精度；非法输入直接拒绝，不悄悄当 0。
 */
describe('retrospect 金额十进制工具', () => {
  it('加减精确、不带浮点误差', () => {
    expect(addMoney('0.1', '0.2')).toBe('0.3')
    expect(addMoney('1.50', '-0.50')).toBe('1')
    expect(subtractMoney('100', '0.00000001')).toBe('99.99999999')
    expect(addMoney('-0', '0')).toBe('0')
  })

  it('超出 JS number 安全整数仍精确', () => {
    expect(addMoney('9007199254740993', '1')).toBe('9007199254740994')
    expect(subtractMoney('100000000000000000000', '1')).toBe('99999999999999999999')
  })

  it('乘合约面值这类小数乘法精确', () => {
    expect(multiplyMoney('3', '0.001')).toBe('0.003')
    expect(multiplyMoney('-12.5', '4')).toBe('-50')
    expect(multiplyMoney('0.0001', '0.0001')).toBe('0.00000001')
  })

  it('比较与取负', () => {
    expect(compareMoney('1.0', '1')).toBe(0)
    expect(compareMoney('0.10', '0.2')).toBe(-1)
    expect(compareMoney('-2', '-3')).toBe(1)
    expect(negateMoney('1.20')).toBe('-1.2')
    expect(negateMoney('-0')).toBe('0')
  })

  it('规范化去尾零与前导零，非法输入拒绝', () => {
    expect(normalizeMoney('00012.3400')).toBe('12.34')
    expect(normalizeMoney('-000.500')).toBe('-0.5')
    expect(isMoney('1')).toBe(true)
    expect(isMoney('1.')).toBe(false)
    expect(isMoney('1e3')).toBe(false)
    expect(isMoney('')).toBe(false)
    expect(isMoney('1,000')).toBe(false)
    for (const bad of ['', '1e3', 'NaN', 'abc', '1,000', ' 1 ']) {
      expect(() => addMoney(bad, '1'), bad).toThrow()
    }
  })
})
