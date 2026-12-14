import { describe, expect, it } from 'vitest'
import { postGenerationDeliverableListOf } from '@products/market-intelligence/service/intelligence/askbot/postGenerationWorkflow'

describe('任务卡交付要求（不绑人）', () => {
  it('只投影 deliverable，不带 actor、不重复、保持步序', () => {
    const list = postGenerationDeliverableListOf([
      { actor: 'a', deliverable: '初判：能 / 不能' },
      { actor: 'b', deliverable: '素材单：取数' },
      { actor: 'a', deliverable: '初判：能 / 不能' }
    ] as never)
    expect(list).toEqual(['初判：能 / 不能', '素材单：取数'])
  })
  it('空交付要求不进清单', () => {
    expect(postGenerationDeliverableListOf([{ deliverable: '  ' }, {}] as never)).toEqual([])
  })
})
