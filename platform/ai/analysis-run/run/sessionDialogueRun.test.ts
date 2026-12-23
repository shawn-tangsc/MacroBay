import { describe, expect, it, vi } from 'vitest'

import { runSessionDialogue, type SessionDialogueDeps } from './sessionDialogueRun'

const depsBase = (overrides: Partial<SessionDialogueDeps> = {}): SessionDialogueDeps => ({
  invoke: async () => ({ ok: false, errorCode: 'unused' }),
  questions: { id: 'demo', questions: [] },
  slices: [],
  language: 'zh-CN',
  directionTerms: ['偏多', '偏空', '震荡'],
  snapshotNumbers: [],
  now: () => 0,
  ...overrides
})

describe('runSessionDialogue 的 chip/plan 题 id', () => {
  it('缺省（未传）沿用旧默认：仍解析 chip 与 plan 两行', async () => {
    const answers = [
      '持仓与价格这一段。',
      '局面：杠杆在加。\n建议：分批减仓\n避免：不追高',
      '方向：偏多｜置信度：中'
    ]
    let index = 0
    const onUnchecked = vi.fn()
    const result = await runSessionDialogue(depsBase({
      questions: {
        id: 'demo',
        questions: [
          { id: 'previous', zh: '上一问', en: 'Previous' },
          { id: 'plan', zh: '动作', en: 'Plan' },
          { id: 'chip', zh: '方向', en: 'Direction' }
        ]
      },
      invoke: async () => ({ ok: true, text: answers[index++] ?? '' }),
      onUnchecked
    }))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.narrative.direction).toBe('偏多')
    expect(result.narrative.confidence).toBe('中')
    expect(result.sessionPlan).toEqual({ suggested: '分批减仓', avoid: '不追高' })
    expect(onUnchecked).not.toHaveBeenCalled()
  })

  it('显式 null 时不解析 chip/plan：不产 direction、confidence、sessionPlan，也不报 direction-chip', async () => {
    const answers = [
      '持仓与价格这一段。',
      '如果 OI 转减、价格收回关键位，就改口。',
      '方向：偏多｜置信度：中'
    ]
    let index = 0
    const onUnchecked = vi.fn()
    const result = await runSessionDialogue(depsBase({
      questions: {
        id: 'demo',
        questions: [
          { id: 'previous', zh: '上一问', en: 'Previous' },
          { id: 'plan', zh: '动作', en: 'Plan' },
          { id: 'chip', zh: '方向', en: 'Direction' }
        ]
      },
      chipQuestionId: null,
      planQuestionId: null,
      invoke: async () => ({ ok: true, text: answers[index++] ?? '' }),
      onUnchecked
    }))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(Object.hasOwn(result.narrative, 'direction')).toBe(false)
    expect(Object.hasOwn(result.narrative, 'confidence')).toBe(false)
    expect(Object.hasOwn(result, 'sessionPlan')).toBe(false)
    expect(result.narrative.plan).toBe('如果 OI 转减、价格收回关键位，就改口。')
    expect(onUnchecked).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'direction-chip' }))
  })
})
