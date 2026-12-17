import { describe, expect, it } from 'vitest'

import { analysisWorkLogContent } from './analysisWorkLogContent'

/**
 * 殿上那一行的内容（Chief 2026-12-11）：不许空 `{}`，一条记录一个对象 + 一句真话。
 *
 * 2026-12-11 真机：`agent_hall_work_log` 里戌狗那几行的 `title_params_json` / `payload_json` 都是 `{}`，
 * 殿上只剩一个打卡点。这一组钉三件：对象念得出来、费率不被精度吃掉、没读数时不编。
 */
describe('殿上戌狗那一行的内容', () => {
  it('费率反转这一行：对象带币种与费率，摘要先答谁付谁', () => {
    const content = analysisWorkLogContent({
      moduleId: 'funding-rate',
      readings: [{ metric: 'funding-rate-percent', value: -0.000422, subject: 'ETH' }],
      conclusion: { summary: '费率由正转负，空头开始向多头付费。', suggested: '等下一次结算确认再动' }
    })
    expect(content.titleParams.object).toBe('ETH 永续 · 费率 -0.000422%')
    expect(content.titleParams.object).not.toContain('0%')
    expect(content.payload.summary).toContain('负费率：空头付给多头')
    // 第二行只写「可去哪核对」——整条线的口径是不给建议。
    expect(content.payload.summary).toContain('可去驾驶舱「成本」段核对')
    expect(content.payload.summary).not.toContain('建议')
    // 一条记录最多两行：超出的不拼。
    expect(content.payload.summary.split('；').length).toBeLessThanOrEqual(2)
  })

  it('真 0 才写 0：0.0000 与 0.002549 不会混成一句', () => {
    const zero = analysisWorkLogContent({ moduleId: 'funding-rate', readings: [{ metric: 'funding-rate-percent', value: 0, subject: 'BTC' }] })
    expect(zero.titleParams.object).toBe('BTC 永续 · 费率 0%')
    expect(zero.payload.summary).toContain('两边都不付')
    const small = analysisWorkLogContent({ moduleId: 'funding-rate', readings: [{ metric: 'funding-rate-percent', value: 0.002549, subject: 'BTC' }] })
    expect(small.titleParams.object).toBe('BTC 永续 · 费率 +0.002549%')
  })

  it('持仓这一行：对象带名义额与 24 小时变化，摘要先答在加还是在减', () => {
    const content = analysisWorkLogContent({
      moduleId: 'open-interest',
      readings: [
        { metric: 'open-interest-notional-usd', value: 5_254_000_000, subject: 'BTC' },
        { metric: 'open-interest-change-24h-pct', value: 1.66, subject: 'BTC' }
      ],
      conclusion: { summary: '价涨仓增，新多进场。', avoid: '不追第一根放量' }
    })
    expect(content.titleParams.object).toBe('BTC 永续 · 持仓 52.5 亿美元 +1.66%')
    expect(content.payload.summary).toContain('24 小时持仓在加')
    expect(content.payload.summary).toContain('可去驾驶舱「持仓」段核对')
  })


  it('事件词取自本次运行的规则：反转写「费率反转」，强平写「强平嫌疑」', () => {
    const flip = analysisWorkLogContent({
      moduleId: 'funding-rate',
      triggerKey: 'signal.funding-rate.funding-sign-flip',
      readings: [{ metric: 'funding-rate-percent', value: 0.007514, subject: 'ETH' }]
    })
    expect(flip.titleParams.object).toBe('ETH 永续 · 费率反转 +0.007514%')
    const liquidation = analysisWorkLogContent({
      moduleId: 'open-interest',
      triggerKey: 'signal.open-interest.oi-liquidation-proxy',
      readings: [
        { metric: 'open-interest-change-24h-pct', value: -1.8, subject: 'BTC' },
        { metric: 'open-interest-notional-usd', value: 5_250_000_000, subject: 'BTC' }
      ]
    })
    expect(liquidation.titleParams.object).toBe('BTC 永续 · 强平嫌疑 -1.8%')
  })

  it('小于 0.0001 的费率补到 6 位小数，不压成 0', () => {
    const tiny = analysisWorkLogContent({
      moduleId: 'funding-rate',
      readings: [{ metric: 'funding-rate-percent', value: -0.0000422, subject: 'BTC' }]
    })
    expect(tiny.titleParams.object).toBe('BTC 永续 · 费率 -0.0000422%')
    expect(tiny.titleParams.object).not.toContain(' 0%')
  })

  it('没读到读数：不编 0、不猜方向，写清「这次没读到」', () => {
    const content = analysisWorkLogContent({ moduleId: 'open-interest', readings: [] })
    expect(content.titleParams.object).toContain('这次没读到')
    expect(content.payload.summary).toContain('这次没有读到')
    expect(content.payload.summary).not.toContain('0%')
  })

  it('别的模块不给它编对象：写「对象未提供」那句，不留空', () => {
    const content = analysisWorkLogContent({ moduleId: 'news-sentiment', readings: [{ metric: 'fear-greed-index', value: 6 }] })
    expect(content.titleParams.object).toBe('永续持仓读数 · 这次没读到')
    expect(content.payload.summary).not.toBe('')
    expect(JSON.stringify(content)).not.toBe('{"titleParams":{},"payload":{}}')
  })
})
