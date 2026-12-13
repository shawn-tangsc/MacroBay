import { describe, expect, it } from 'vitest'

import { leadSeries } from './useCapitalLeadReadings'

/**
 * 读口序列键 vs 卡上行键（界面设计 2026-12-13 复核时点出的静默风险）。
 *
 * 日元在库里有两条：`usd-jpy`（盘中 15 分钟 bar）与 `usd-jpy-official`（FRED 日线）。
 * 读口只认注册过的那条，请求写回 `usd-jpy` 会返回 `unknown-series`，随后被模型判成
 * 「未接入」——屏幕上写着「没接」，而真库有 382 天。这条用例就是为了让下次改回去时变红。
 */
describe('外部资金条件的序列键', () => {
  it('日元请求的是官方日线 usd-jpy-official，落到行键 usd-jpy', () => {
    const jpy = leadSeries.find(([, rowKey]) => rowKey === 'usd-jpy')
    expect(jpy?.[0]).toBe('usd-jpy-official')
    expect((leadSeries as readonly (readonly [string, string])[]).map(([series]) => series)).not.toContain('usd-jpy')
  })

  it('四条序列都在，行键与卡上的四行一一对应', () => {
    expect([...leadSeries].map(([, rowKey]) => rowKey).sort())
      .toEqual(['credit-spread-hy', 'credit-spread-ig', 'reverse-repo', 'usd-jpy'])
  })
})
