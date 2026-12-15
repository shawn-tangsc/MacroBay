import { describe, expect, it } from 'vitest'

import { emptySectionTargets } from './bypassEmbedEmptySections.ts'

/**
 * 清理空组（用户 2026-12-11）：只删「没有 bot 引用 + 非内置」的组。
 * 成对断言：该删的删、不该删的绝不动。
 */
const builtin = ['子鼠 · 行情观察台', '丑牛 · 事件监听台']

describe('空且非内置的分组才删', () => {
  it('残留组（无 bot 引用、不在内置名单）→ 删', () => {
    const targets = emptySectionTargets({
      sections: [
        { id: 's1', name: '白鳞 · 选题' },
        { id: 's2', name: '丑牛 · 小弟' }
      ],
      botSectionIds: ['s9', undefined],
      builtinNames: builtin
    })
    expect(targets.map((section) => section.id).sort()).toEqual(['s1', 's2'])
  })

  it('内置 12 个模块组即使空着也不删', () => {
    const targets = emptySectionTargets({
      sections: [
        { id: 's1', name: '子鼠 · 行情观察台' },
        { id: 's2', name: '丑牛 · 事件监听台' }
      ],
      botSectionIds: [],
      builtinNames: builtin
    })
    expect(targets).toEqual([])
  })

  it('还有 bot 的组不删；残缺行（空 id / 空名）不猜', () => {
    const targets = emptySectionTargets({
      sections: [
        { id: 's1', name: '用户自建' },
        { id: '', name: '坏行' },
        { id: 's3', name: '  ' }
      ],
      botSectionIds: ['s1'],
      builtinNames: builtin
    })
    expect(targets).toEqual([])
  })
})
