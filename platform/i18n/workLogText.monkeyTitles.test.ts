import { describe, expect, it } from 'vitest'

import { workLogText } from './workLogText'

describe('申猴线四名小弟的工作记录标题（产品 1211ce0 终审）', () => {
  it('中文用「情报黑市」模块词，与申猴行一致', () => {
    const title = workLogText['zh-CN'].title
    expect(title.monkeyNewsA.aiAction).toBe('白尾 · 情报黑市 · 新闻分析')
    expect(title.monkeyNewsB.aiAction).toBe('朱尾 · 情报黑市 · 新闻分析')
    expect(title.monkeyFetch.aiAction).toBe('青尾 · 情报黑市 · 新闻分析')
    expect(title.monkeyDigest.aiAction).toBe('墨尾 · 情报黑市 · 新闻分析')
    expect(title.monkey.aiAction).toBe('申猴 · 情报黑市 · 新闻分析')
  })

  it('英文用「Top stories」，不再出现「Monkey line」拟稿', () => {
    const title = workLogText['en-US'].title
    expect(title.monkeyNewsA.aiAction).toBe('Baiwei · Top stories · news analysis')
    expect(title.monkeyNewsB.aiAction).toBe('Zhuwei · Top stories · news analysis')
    expect(title.monkeyFetch.aiAction).toBe('Qingwei · Top stories · news analysis')
    expect(title.monkeyDigest.aiAction).toBe('Mowei · Top stories · news analysis')
    expect(title.monkey.aiAction).toBe('Monkey · Top stories · news analysis')
    expect(JSON.stringify(workLogText)).not.toContain('Monkey line')
    expect(JSON.stringify(workLogText)).not.toContain('申猴线')
  })
})
