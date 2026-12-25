import { describe, expect, it } from 'vitest'

import { newsSingleShotMagnitudeGuide } from './newsSingleShotSchema'
import { readSingleShotScore } from './newsSingleShotOutput'

const SCORE = { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2 }

describe('单次输出的 13 类事件类（S4 写回）', () => {
  it('题面按单次 JSON 字段问（eventKind 13 类闭集，可省略）', () => {
    const guide = newsSingleShotMagnitudeGuide(undefined)
    expect(guide).toContain('事件类 eventKind：13 类闭集')
    expect(guide).toContain('都套不上就省略该字段')
  })

  it('eventKind 缺或不在闭集里 → 缺席：不是评分必答项，不拿 other 顶、不判整条失败', () => {
    expect(readSingleShotScore({ score: SCORE })).toMatchObject({ state: 'ok' })
    const absent = readSingleShotScore({ score: { ...SCORE, eventKind: 'made-up' } })
    expect(absent.state).toBe('ok')
    if (absent.state !== 'ok') return
    expect(absent.eventKind).toBeUndefined()
    const valid = readSingleShotScore({ score: { ...SCORE, eventKind: 'Policy' } })
    expect(valid.state).toBe('ok')
    if (valid.state !== 'ok') return
    expect(valid.eventKind).toBe('policy')
  })
})
