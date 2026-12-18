import { describe, expect, it } from 'vitest'

import type { NewsMaterials } from '@capabilities/intelligence'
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

  it('三档用共享判据：按清单总分 score，不按展示值 magnitude', () => {
    // 2026-12-15 `a1059fa51`：清单加回 S5 时效——score = 4·S1 + 2·S2 + 2·S3 + 2·S4 + 3·S5（0–39），
    // 闸门阈值按 magnitude 3/7/9 反解：`entersList` score≥8、`deservesPush` score≥24 且 sensitivity 为高或中、
    // `deepReviewCandidate` score≥33。
    // `magnitude` 从此只是展示值，**不再参与判定**——下面几组特意把 magnitude 固定成 7，只有清单变。
    // 素材表里的字段名是 `magnitude_s1..s5`（不是 s1..s5）；`magnitude` 只是展示值。
    const checklist = (s1: number, s2: number, s3: number, s4: number, s5: number, sensitivity: 'high' | 'medium' | 'low') => materials({
      numbers: { magnitude_s1: s1, magnitude_s2: s2, magnitude_s3: s3, magnitude_s4: s4, magnitude_s5: s5, magnitude: 7 },
      sensitivity
    })

    // 2×4 = 8：刚够进列表，不够推手机、不够转深评。
    const listOnly = newsScoringCompositionOf(checklist(2, 0, 0, 0, 0, 'medium'))
    expect(listOnly?.gates.map(gate => [gate.tier, gate.met])).toEqual([['list', true], ['push', false], ['deepReview', false]])
    // 展示值仍是 fixture 里那个 7，说明它没有参与判定。
    expect(listOnly?.gates[0]?.magnitude).toBe(7)

    // 3×4 + 3×2 + 3×2 = 24：进列表 + 推手机（sensitivity 高或中）。
    const pushed = newsScoringCompositionOf(checklist(3, 3, 3, 0, 0, 'high'))
    expect(pushed?.gates.map(gate => [gate.tier, gate.met])).toEqual([['list', true], ['push', true], ['deepReview', false]])
    // 同样 24 分、sensitivity=medium：也推（用户 2026-12-16）。
    const pushedMedium = newsScoringCompositionOf(checklist(3, 3, 3, 0, 0, 'medium'))
    expect(pushedMedium?.gates.map(gate => [gate.tier, gate.met])).toEqual([['list', true], ['push', true], ['deepReview', false]])
    // 同样 24 分但 sensitivity=low：不推。
    const notPushed = newsScoringCompositionOf(checklist(3, 3, 3, 0, 0, 'low'))
    expect(notPushed?.gates.map(gate => [gate.tier, gate.met])).toEqual([['list', true], ['push', false], ['deepReview', false]])

    // 2×4 + 3×2 + 3×2 + 3×2 + 2×3 = 32：差 1 分不转深评。
    const notDeep = newsScoringCompositionOf(checklist(2, 3, 3, 3, 2, 'high'))
    expect(notDeep?.gates.map(gate => [gate.tier, gate.met])).toEqual([['list', true], ['push', true], ['deepReview', false]])

    // 3×4 + 3×2 + 3×2 + 3×2 + 1×3 = 33：正好够转深评候选，三档全中。
    const deep = newsScoringCompositionOf(checklist(3, 3, 3, 3, 1, 'high'))
    expect(deep?.gates.map(gate => [gate.tier, gate.met])).toEqual([['list', true], ['push', true], ['deepReview', true]])
  })

  it('只有旧 magnitude、没有清单四项的记录：三档按「不知道」处理，不拿展示值反推', () => {
    // 旧行（清单出现之前写的）只有 magnitude。`scoreOf` 的合同是「清单齐就现算，否则用库里存的 score，
    // 绝不从 magnitude 反推」——所以它是「不知道」，不是「不够格」。
    const legacy = newsScoringCompositionOf(materials({ numbers: { magnitude: 9 }, sensitivity: 'high' }))
    expect(legacy?.gates.map(gate => [gate.tier, gate.met])).toEqual([['list', false], ['push', false], ['deepReview', false]])
    expect(legacy?.gates[0]?.magnitude).toBe(9)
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
