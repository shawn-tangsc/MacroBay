import { describe, expect, it } from 'vitest'

import { postOfRunStepsOf } from './postGenerationPostOf'

/** 记录里那份成品（payload.post）：正文优先结构化字段，标题仍走 postOf。 */
describe('payload.post 取法：正文优先 fields.正文', () => {
  const step = (index: number, data: string, fields?: Record<string, unknown>) => ({ index, data, ...(fields === undefined ? {} : { fields }) })

  it('正文那步有 fields.正文 → 用它（哪怕原文里混着改动说明与已交）', () => {
    const steps = [
      step(7, '【正文】\n麻了，正文。\n\n改动说明：改了。\n已交：请再审。', { 正文: '麻了，正文。\n\n第二段。' }),
      step(9, '【标题】卧槽，标题一句'),
      step(10, '【审标题】\n结论：过')
    ]
    expect(postOfRunStepsOf(steps)).toEqual({ title: '卧槽，标题一句', body: '麻了，正文。\n\n第二段。' })
  })

  it('老记录没有字段 → 回落切法，仍切出干净正文与标题', () => {
    const steps = [
      step(7, '【正文】\n麻了，正文。\n\n改动说明：改了。\n已交：请再审。'),
      step(9, '【标题】卧槽，标题一句'),
      step(10, '【审标题】\n结论：过')
    ]
    const post = postOfRunStepsOf(steps)
    expect(post.title).toBe('卧槽，标题一句')
    expect(post.body).toBe('麻了，正文。')
  })

  it('没有正文那一步 → 正文空串（不推空稿由上层判）', () => {
    expect(postOfRunStepsOf([step(9, '【标题】标题一句')]).body).toBe('')
  })
})
