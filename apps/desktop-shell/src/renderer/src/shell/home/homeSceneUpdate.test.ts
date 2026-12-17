import { describe, expect, it } from 'vitest'

import { terminalPatchOf } from './homeSceneUpdate'

const line = (text: string) => ({ tone: 'run', text })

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
