import { describe, expect, it } from 'vitest'

import { showGroupName } from './newsroomModel'

describe('群名显示：只隐藏申猴自己的群（按前缀判定）', () => {
  it('发稿·/写帖·申猴重点舆情 前缀隐藏；巳蛇生成群即使话题含申猴也显示', () => {
    expect(showGroupName('发稿·申猴重点舆情 13:57')).toBe(false)
    expect(showGroupName('写帖·申猴重点舆情 00:24')).toBe(false)
    expect(showGroupName('巳蛇 · 生成帖子 · 申猴 新上榜热点 2 条 11:12:03')).toBe(true)
    expect(showGroupName('发稿·13:44')).toBe(true)
    expect(showGroupName(null)).toBe(false)
    expect(showGroupName('')).toBe(false)
    expect(showGroupName('   ')).toBe(false)
  })
})
