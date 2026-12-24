import { describe, expect, it } from 'vitest'

import { buildSessionQuestionMessage } from './sessionDialogueMessages'

describe('buildSessionQuestionMessage 的输出约定', () => {
  it('没给 outputContract 时沿用平台通用约定：其它档行为不变', () => {
    const plan = buildSessionQuestionMessage({
      question: { id: 'plan', zh: '接下来怎么做？', en: 'What now?', shape: 'prose-plus-two-lines' },
      language: 'zh-CN'
    })
    expect(plan[0]!.content).toContain('固定写「建议：…」与「避免：…」')
    const chip = buildSessionQuestionMessage({
      question: { id: 'chip', zh: '给方向', en: 'Direction', shape: 'chip-line' },
      language: 'zh-CN'
    })
    expect(chip[0]!.content).toContain('只回一行')
    expect(chip[0]!.content).toContain('方向：偏多/偏空/震荡')
  })

  it('题面自带 outputContract 时替代通用约定（可要求缺口、数据截至两行）', () => {
    const plan = buildSessionQuestionMessage({
      question: {
        id: 'plan',
        zh: '接下来看什么、怎么做？',
        en: 'What to watch next?',
        shape: 'prose-plus-two-lines',
        outputContract: '**先一句**说下一个要看的；另起两行「建议：…」「避免：…」；有缺口写「缺口：…」；最后一行「数据截至：…」。'
      },
      language: 'zh-CN'
    })
    const content = plan[0]!.content
    expect(content).toContain('缺口：…')
    expect(content).toContain('数据截至：…')
    expect(content).not.toContain('固定写「建议：…」与「避免：…」')
  })

  it('outputContract 为空串＝不追加任何通用约定（题面自己写清输出）', () => {
    const chip = buildSessionQuestionMessage({
      question: { id: 'chip', zh: '只回一行：方向…', en: 'One line only…', shape: 'chip-line', outputContract: '' },
      language: 'zh-CN'
    })
    expect(chip[0]!.content).not.toContain('只回一行**')
    expect(chip[0]!.content).not.toContain('不要别的字')
  })
})
