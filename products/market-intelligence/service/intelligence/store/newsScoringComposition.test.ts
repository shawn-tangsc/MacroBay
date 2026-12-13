import { describe, expect, it } from 'vitest'

import type { NewsMaterials } from './newsMaterialStore'
import { newsScoringCompositionOf } from './newsScoringComposition'

/**
 * 评分组成（用户 2026-12-13）：只显示素材表里的**解析值** + 三档闸门判定。
 * 这里钉住：不上屏 title/reason_text、多值给数组、三档只用共享判据、没有评分素材整块缺席。
 */
const materials = (overrides: Partial<NewsMaterials> = {}): NewsMaterials => ({
  text: {
    title: 'Accretion Says It Misjudged Hylo Exploit',
    title_zh: 'Accretion承认误判Hylo漏洞',
    fact_text: 'Accretion 承认 7 月审计时误判漏洞。',
    event_kind: 'exploit',
    audience: 'Hylo漏洞利用者',
    deep_read_reason: '低风险自评与 986 万损失不符',
    reason_text: '偏空：审计方误判漏洞'
  },
  lists: { entity: ['Hylo', 'Accretion'], fact_quote: ['Our assessment was wrong'] },
  numbers: { magnitude: 7 },
  booleans: { systemic: false, deep_read: true },
  sensitivity: 'medium',
  failed: [],
  ...overrides
})

describe('评分组成：素材字段 → 显示行 + 三档判定', () => {
  it('逐字段给解析值；多值合并显示；title/reason_text 不上屏', () => {
    const composition = newsScoringCompositionOf(materials())
    expect(composition?.rows.map(row => row.field)).toEqual([
      'title_zh', 'fact_text', 'fact_quote', 'event_kind', 'entity', 'magnitude',
      'systemic', 'sensitivity', 'audience', 'deep_read', 'deep_read_reason'
    ])
    // 英文原题与判定理由（含方向词）按口径不上屏。
    expect(composition?.rows.some(row => row.field === 'title' || row.field === 'reason_text')).toBe(false)
    const values = Object.fromEntries((composition?.rows ?? []).map(row => [row.field, row.value]))
    expect(values.event_kind).toBe('漏洞利用') // 人话，不印内部码
    expect(values.entity).toBe('Hylo、Accretion') // 多值合并显示，不拼库
    expect(values.systemic).toBe('否')
    expect(values.sensitivity).toBe('中')
    expect(values.deep_read).toBe('是')
    expect(values.magnitude).toBe('7')
    expect(composition?.failed).toBeUndefined()
  })

  it('三档用共享判据：7/medium 只进列表；8/high 进列表+推手机；9 进转深评候选', () => {
    const at7 = newsScoringCompositionOf(materials())
    expect(at7?.gates).toEqual([
      { tier: 'list', met: true, magnitude: 7 },
      { tier: 'push', met: false, magnitude: 7 },
      { tier: 'deepReview', met: false, magnitude: 7 }
    ])

    const at8 = newsScoringCompositionOf(materials({ numbers: { magnitude: 8 }, sensitivity: 'high' }))
    expect(at8?.gates.map(gate => [gate.tier, gate.met])).toEqual([['list', true], ['push', true], ['deepReview', false]])

    const at9 = newsScoringCompositionOf(materials({ numbers: { magnitude: 9 }, sensitivity: 'high' }))
    expect(at9?.gates.map(gate => [gate.tier, gate.met])).toEqual([['list', true], ['push', true], ['deepReview', true]])
  })

  it('没有评分素材（只有判读行 / 存量行）→ 整块缺席', () => {
    const interpretationOnly = newsScoringCompositionOf({
      text: { interpretation_fact: '这条新闻是什么', transmission: '传导' },
      lists: {},
      numbers: {},
      booleans: {},
      failed: []
    })
    expect(interpretationOnly).toBeUndefined()
    expect(newsScoringCompositionOf(undefined)).toBeUndefined()
  })

  it('失败行只收评分侧字段；判读侧失败不混进评分组成', () => {
    const composition = newsScoringCompositionOf(materials({
      failed: [{ field: 'fact_text', code: 'model-invalid-output' }, { field: 'transmission', code: 'x' }]
    }))
    expect(composition?.failed).toEqual([{ field: 'fact_text', code: 'model-invalid-output' }])
  })

  it('量级缺席：三档都不达标且不带量级值', () => {
    const composition = newsScoringCompositionOf(materials({ numbers: {} }))
    expect(composition?.gates).toEqual([
      { tier: 'list', met: false },
      { tier: 'push', met: false },
      { tier: 'deepReview', met: false }
    ])
  })
})
