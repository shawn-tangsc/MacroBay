import { describe, expect, it } from 'vitest'

import { resolveEffectivePolicy } from './syncPolicy'

describe('retrospect 有效同步策略唯一解析', () => {
  it('连接覆盖为空时跟随全局默认', () => {
    expect(resolveEffectivePolicy('balanced', null)).toBe('balanced')
    expect(resolveEffectivePolicy('manual', null)).toBe('manual')
  })

  it('连接显式设置时改全局不影响它', () => {
    expect(resolveEffectivePolicy('manual', 'realtime')).toBe('realtime')
    expect(resolveEffectivePolicy('realtime', 'balanced')).toBe('balanced')
  })
})
