import { describe, expect, it } from 'vitest'

import { terminalPatchOf } from './homeSceneUpdate'

const line = (text: string) => ({ category: 'analysis' as const, text })

describe('终端增量判据', () => {
  it('内容相同不外发；旧前缀上追加只补新行；裁剪/重排才重铺', () => {
    expect(terminalPatchOf([line('a')], [line('a')])).toEqual({ kind: 'same' })
    expect(terminalPatchOf([line('a')], [line('a'), line('b')])).toEqual({
      kind: 'append',
      lines: [line('b')]
    })
    expect(terminalPatchOf([line('a'), line('b')], [line('b'), line('c')])).toEqual({ kind: 'reset' })
    expect(terminalPatchOf([], [line('a')])).toEqual({ kind: 'append', lines: [line('a')] })
  })
})

describe('终端增量判据：类别/分段变化', () => {
  it('同文案但类别或分段变化按重铺处理', () => {
    const a = { category: 'analysis' as const, text: 'x', segments: [{ text: 'x' }] }
    expect(terminalPatchOf([a], [{ ...a, category: 'content' }])).toEqual({ kind: 'reset' })
    expect(terminalPatchOf([a], [{ ...a, segments: [{ text: 'x', danger: true }] }])).toEqual({ kind: 'reset' })
    expect(terminalPatchOf([a], [{ ...a }])).toEqual({ kind: 'same' })
  })
})
