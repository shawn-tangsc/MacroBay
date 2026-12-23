/**
 * 工作记录写入 zsh 流水时带上 actorKey，首页才能按角色身份稳定筛选流水（不靠颜色/文本猜）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { resetHallStreamForTests, readHallLines } from './hallStreamLog'
import {
  appendWorkLogStreamLine,
  configureHallStreamTextResolvers,
  hallStreamLineTextOf
} from './workLogStreamLine'

beforeEach(() => {
  resetHallStreamForTests()
  configureHallStreamTextResolvers({
    productOrSentiment: (_language, key) => (key === 'title.key' ? '测试任务' : key),
    product: (_language, key) => key
  })
})

afterEach(() => {
  resetHallStreamForTests()
})

describe('工作记录 → zsh 流水：actorKey', () => {
  it('写入行携带产生这条记录的 actorKey', () => {
    const projected = hallStreamLineTextOf({ actorKey: 'lead-a', titleKey: 'title.key', status: 'succeeded' })
    expect(projected.actorKey).toBe('lead-a')
    appendWorkLogStreamLine({ actorKey: 'lead-a', titleKey: 'title.key', status: 'succeeded' })
    appendWorkLogStreamLine({ actorKey: 'lead-b', titleKey: 'title.key', status: 'failed' })
    const lines = readHallLines()
    expect(lines.map((line) => line.actorKey)).toEqual(['lead-a', 'lead-b'])
  })
})
