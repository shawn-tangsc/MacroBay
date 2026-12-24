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

describe('runSessionDialogue 的读数字段：冻结切片 + 按需只读工具', () => {
  it('标明冻结切片可直接引用，可按 skill 调只读工具现取并写来源与截至时刻，不再写「只用这些」', async () => {
    let asked: readonly { role: string; content: string }[] = []
    const result = await runSessionDialogue(depsBase({
      questions: {
        id: 'demo',
        questions: [{ id: 'previous', zh: '这次是什么变动？', en: 'What moved?' }]
      },
      slices: [{
        id: 'previous',
        facts: [{ metric: 'us-10y-yield' }],
        lines: ['美债 10 年期收益率 4.20%（16:00）']
      }],
      invoke: async ({ messages }) => {
        asked = messages
        return { ok: true, text: '这次变动是 10 年期收益率上行。' }
      }
    }))
    expect(result.kind).toBe('ok')
    const content = asked.map(message => message.content).join('\n')
    expect(content).toContain('## 这次可用的读数（冻结切片，可直接引用）')
    expect(content).toContain('美债 10 年期收益率 4.20%（16:00）')
    expect(content).toContain('只读工具')
    expect(content).toContain('来源与读数截至时刻')
    expect(content).toContain('不许编数')
    expect(content).not.toContain('只用这些')
    // 没挂工具的角色仍明确退回冻结切片，不会被「按 skill 取数」误导。
    expect(content).toContain('没有挂载工具就只用上面的冻结读数')
  })
})
