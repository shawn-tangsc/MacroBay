import { describe, expect, it } from 'vitest'

import { MESSAGE_LIMIT_CHARS, limitMessageText } from './messageLimit'

describe('单条消息上限（2026-12-12：631KB 撑坏请求体）', () => {
  it('不超限原样返回', () => {
    expect(limitMessageText('短消息')).toBe('短消息')
  })

  it('③ 70KB 单条 → 截到 64KB 以内并带标记；日志记原大小', () => {
    const logged: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const out = limitMessageText('中'.repeat(70 * 1024), (event, fields) => { logged.push({ event, fields }) })
    expect(Array.from(out).length).toBeLessThanOrEqual(MESSAGE_LIMIT_CHARS)
    expect(out).toContain('[内容已截断：原 ')
    expect(logged[0]?.event).toBe('message-truncated')
    expect(logged[0]?.fields).toMatchObject({ originalChars: 70 * 1024 })
  })

  it('按码点切：中文与代理对（emoji）不被切坏', () => {
    const text = '甲🚀'.repeat(40 * 1024)
    const out = limitMessageText(text)
    expect(out.startsWith('甲🚀')).toBe(true)
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u.test(out)).toBe(false)
    expect(out).toContain('[内容已截断')
  })
})
