import { describe, expect, it } from 'vitest'

import { sourceTextOf } from './newsroomCandidateModel'
import { resolveNewsroomKeyText } from './newsroomTextRuntime'

const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveNewsroomKeyText('zh-CN', key, params)

describe('来源文案 sourceTextOf（卡/详情共用）', () => {
  it('ok 用 label；absent 与 unavailable 分开', () => {
    expect(sourceTextOf({ sourceState: 'ok', sourceLabel: 'Binance' }, resolveZh)).toBe('Binance')
    expect(sourceTextOf({ sourceState: 'absent' }, resolveZh)).toBe('来源未记录')
    expect(sourceTextOf({ sourceState: 'unavailable' }, resolveZh)).toBe('来源读不到')
  })
})
