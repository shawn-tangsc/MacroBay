import { describe, expect, it } from 'vitest'

import { sendActionOf, sendActionOffered } from './useAnalysisConclusionSendReadiness'

/**
 * 「按钮摆不摆」的**唯一一份**判据：日历页那颗手动触发丑牛播报，与抽屉里「发送到频道」
 * 用的是同一个函数。0 条通道、读不到通道、还在读，都不摆按钮——不是灰按钮。
 */
describe('发送动作的挂载判据', () => {
  it('就绪才摆：只有 ready 为真', () => {
    expect(sendActionOffered({ state: 'ready' } as never)).toBe(true)
    expect(sendActionOffered({ state: 'none' } as never)).toBe(false)
    expect(sendActionOffered({ state: 'unavailable' } as never)).toBe(false)
    expect(sendActionOffered({ state: 'unknown' } as never)).toBe(false)
  })

  it('sendActionOf：就绪给函数，否则 undefined（调用方据此不渲染按钮）', () => {
    expect(sendActionOf({ state: 'ready' } as never, () => 'sent')).toBeTypeOf('function')
    expect(sendActionOf({ state: 'none' } as never, () => 'sent')).toBeUndefined()
    expect(sendActionOf({ state: 'unavailable' } as never, () => 'sent')).toBeUndefined()
    expect(sendActionOf({ state: 'unknown' } as never, () => 'sent')).toBeUndefined()
  })
})
