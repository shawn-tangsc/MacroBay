import { describe, expect, it } from 'vitest'

import { monkeyLeadQuestion, parseMonkeyLeadAnswer } from './monkeyLeadQuestion'

const POOL = ['BTC', 'ETH', 'AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META', 'TSLA', 'AVGO', 'QQQ', 'SPY'] as const

describe('lead 判定题面与解析（B3 热点 / B4 博主帖）', () => {
  it('题面：只问会不会影响价格交易 + 池内标的 + 理由；不写已确认/confirmation/方向', () => {
    const text = monkeyLeadQuestion({
      context: ['热门话题：#比特币 ETF 流入创纪录', '排名：1，讨论数：4200，抓取时刻：2026-12-24T06:00:00Z'],
      pool: POOL
    })
    expect(text).toContain('会不会影响价格交易')
    expect(text).toContain('affects=是/否 | 一句理由')
    expect(text).toContain(`instruments=可能影响的池内标的代码，逗号分隔，只能从这个闭集里选：${POOL.join(', ')}`)
    expect(text).toContain('不要写「已确认」，不要写 confirmation')
    expect(text).toContain('不确定时取保守档')
    expect(text).toContain('热门话题：#比特币 ETF 流入创纪录')
  })

  it('可能影响：是 + 池内标的 + 理由；结果类型里没有 confirmation / event 字段', () => {
    const parsed = parseMonkeyLeadAnswer([
      'affects=是 | 现货 ETF 单周净流入创纪录，可能带动 BTC 买盘',
      'instruments=btc, eth'
    ].join('\n'), POOL)
    expect(parsed).toEqual({
      affects: true,
      reason: '现货 ETF 单周净流入创纪录，可能带动 BTC 买盘',
      affectedSymbols: ['BTC', 'ETH'],
      outOfPoolSymbols: [],
      gaps: []
    })
    expect(Object.keys(parsed!)).not.toContain('confirmation')
    expect(Object.keys(parsed!)).not.toContain('handoffDecision')
  })

  it('不会影响：否 / 英文 no 都认；池外代码剔出来进 gaps', () => {
    expect(parseMonkeyLeadAnswer('affects=否 | 只是社区活动\ninstruments=', POOL)).toEqual({
      affects: false,
      reason: '只是社区活动',
      affectedSymbols: [],
      outOfPoolSymbols: [],
      gaps: []
    })
    const withOutOfPool = parseMonkeyLeadAnswer('affects=yes | 会影响某只美股\ninstruments=NVDA, AMD', POOL)
    expect(withOutOfPool!.affects).toBe(true)
    expect(withOutOfPool!.affectedSymbols).toEqual(['NVDA'])
    expect(withOutOfPool!.outOfPoolSymbols).toEqual(['AMD'])
    expect(withOutOfPool!.gaps).toEqual(['池外标的：AMD'])
    expect(withOutOfPool!.reason).toBe('会影响某只美股')
  })

  it('affects 缺或不是是/否（形状不合格）→ undefined：不猜、不写 lead', () => {
    expect(parseMonkeyLeadAnswer('instruments=BTC', POOL)).toBeUndefined()
    expect(parseMonkeyLeadAnswer('affects=也许 | 看情况', POOL)).toBeUndefined()
    expect(parseMonkeyLeadAnswer('随便说点什么', POOL)).toBeUndefined()
    expect(parseMonkeyLeadAnswer('affects=是 | 无标的\ninstruments=none', POOL)!.affectedSymbols).toEqual([])
  })
})
