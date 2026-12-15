import { describe, expect, it } from 'vitest'

import { pendingItems } from './bypassEmbedRosterApi.ts'

/**
 * 待应用明细（2026-12-10 用户报的界面缺陷）：顶部不能只写「1 项」，
 * 要说清**是谁、变了什么**；祖师爷/小道童不在下面那 12 行里，要带 `listed:false`。
 */
describe('待应用明细', () => {
  it('同一角色的多项合成一条；祖师爷不在 12 行里 → listed:false', () => {
    const items = pendingItems([
      { kind: 'instructions', roleId: 'zodiac-dragon', name: '辰龙 · 宏观研究所' },
      { kind: 'avatar', roleId: 'zodiac-dragon', name: '辰龙 · 宏观研究所' },
      { kind: 'channel-bot', roleId: 'channel-bot', name: '祖师爷' }
    ], ['zodiac-rat', 'zodiac-dragon'])
    expect(items).toEqual([
      { roleId: 'zodiac-dragon', name: '辰龙 · 宏观研究所', changes: ['instructions', 'avatar'], listed: true },
      { roleId: 'channel-bot', name: '祖师爷', changes: ['instructions'], listed: false }
    ])
  })

  it('没有待应用事项 → 空数组（界面整块不出现，不摆「0 项」）', () => {
    expect(pendingItems([], ['zodiac-rat'])).toEqual([])
  })
})
