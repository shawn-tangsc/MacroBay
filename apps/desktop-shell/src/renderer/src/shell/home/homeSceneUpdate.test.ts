import { describe, expect, it } from 'vitest'

import { terminalPatchOf } from './homeSceneUpdate'

const line = (text: string) => ({ text })

describe('终端增量判据', () => {
  it('内容相同不外发；旧前缀上追加只补新行；裁剪/重排才重铺', () => {
    expect(terminalPatchOf([line('a')], [line('a')])).toEqual({ kind: 'same' })
    expect(terminalPatchOf([line('a')], [line('a'), line('b')])).toEqual({
      kind: 'append',
      lines: [line('b')]
    })
    expect(terminalPatchOf([line('a'), line('b')], [line('b'), line('c')])).toEqual({ kind: 'reset' })
    expect(terminalPatchOf([line('b'), line('c')], [line('a'), line('b'), line('c')])).toEqual({
      kind: 'prepend',
      lines: [line('a')]
    })
    expect(terminalPatchOf([], [line('a')])).toEqual({ kind: 'append', lines: [line('a')] })
  })
})

describe('终端增量判据：角色色/采集/分段变化', () => {
  it('同文案但 roleColor、routine 或 parts 变化按重铺处理', () => {
    const a = { text: 'x', roleColor: 'sky', parts: [{ kind: 'title' as const, text: 'x' }] }
    expect(terminalPatchOf([a], [{ ...a, roleColor: 'green' }])).toEqual({ kind: 'reset' })
    expect(terminalPatchOf([a], [{ ...a, routine: true as const }])).toEqual({ kind: 'reset' })
    expect(terminalPatchOf([a], [{ ...a, wrap: true as const }])).toEqual({ kind: 'reset' })
    expect(terminalPatchOf([a], [{ ...a, parts: [{ kind: 'failure' as const, text: 'x' }] }])).toEqual({ kind: 'reset' })
    expect(terminalPatchOf([a], [{ ...a }])).toEqual({ kind: 'same' })
  })
})
