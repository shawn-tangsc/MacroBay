import { describe, expect, it } from 'vitest'

import { BLOGGER_VALUE_QUESTION, bloggerValueQuestion } from './bloggerValueQuestion'

describe('博主帖信息价值题面', () => {
  it('按 PRD 12.1 终审口径：保留/淘汰两类 + 只回一个词，不解释', () => {
    expect(BLOGGER_VALUE_QUESTION).toContain('即使不直接影响价格也保留')
    expect(BLOGGER_VALUE_QUESTION).toContain('推广/返利/邀请链接/抽奖/活动')
    expect(BLOGGER_VALUE_QUESTION).toContain('纯个人仓位/盈亏/单地址链上快照且无市场意义')
    expect(BLOGGER_VALUE_QUESTION).toContain('只回「保留」或「淘汰」，不要解释。')
  })

  it('上下文给 handle/发布时间/链接/正文前 2000 字；不改写正文', () => {
    const longText = `开头${'字'.repeat(2500)}结尾`
    const question = bloggerValueQuestion({
      handle: '@hasufl',
      postedAt: '2026-12-25T10:00:00.000Z',
      url: 'https://x.com/hasufl/status/1',
      text: longText
    })
    expect(question).toContain('博主：@hasufl')
    expect(question).toContain('发布时间（UTC）：2026-12-25T10:00:00.000Z')
    expect(question).toContain('原帖链接：https://x.com/hasufl/status/1')
    expect(question).toContain(`帖子正文：\n${longText.slice(0, 2000)}`)
    expect(question).not.toContain('结尾')
  })
})
