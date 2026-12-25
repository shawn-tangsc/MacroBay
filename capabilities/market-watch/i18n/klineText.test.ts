import { describe, expect, it } from 'vitest'

import { marketKlineText, resolveMarketKlineText } from './klineText'

describe('K 线文案表', () => {
  it('中英键集相等且没有空句', () => {
    const zh = Object.keys(marketKlineText['zh-CN']).sort()
    const en = Object.keys(marketKlineText['en-US']).sort()
    expect(en).toEqual(zh)
    for (const key of zh) {
      expect(String(marketKlineText['zh-CN'][key as keyof typeof marketKlineText['zh-CN']]).trim()).not.toBe('')
      expect(String(marketKlineText['en-US'][key as keyof typeof marketKlineText['en-US']]).trim()).not.toBe('')
    }
  })

  it('图标按钮可用的 kline.* 键与正文键都能解析，缺键不回落成键名', () => {
    expect(resolveMarketKlineText('zh-CN', 'kline.refreshAria')).toBe('刷新 K 线')
    expect(resolveMarketKlineText('en-US', 'kline.refreshAria')).toBe('Refresh K-line')
    expect(resolveMarketKlineText('zh-CN', 'retentionDays', { days: 30 })).toBe('30 天')
    expect(resolveMarketKlineText('zh-CN', 'not-a-key')).toBe('')
  })
})
