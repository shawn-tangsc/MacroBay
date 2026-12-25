import { describe, expect, it } from 'vitest'

import {
  hotTopicDetailFailureCode,
  hotTopicDetailInterpretationOf,
  hotTopicDetailToClassifyItem,
  parseHotTopicDetail
} from './hotTopicDetail'

const full = {
  classification: {
    coinOrSector: 'BTC',
    eventKind: 'etf-flow',
    importance: 4,
    why: 'ETF 资金流创月内新高',
    audience: '交易员',
    marketImpact: true
  },
  interpretation: {
    what: '大家在争资金流能不能持续',
    whyHot: '排名靠前、浏览数高',
    whenCold: '资金流转负'
  }
}

describe('hotTopicDetail 契约（#88 合并对象：只查结构/闭集/阈值）', () => {
  it('完整对象映射到 coin/sector/eventKind/importance/why/audience/marketImpact + 三段解读', () => {
    const parsed = parseHotTopicDetail(JSON.stringify(full), 3)
    expect(parsed.state).toBe('ok')
    if (parsed.state !== 'ok') return
    expect(hotTopicDetailToClassifyItem(parsed, 'a', true)).toMatchObject({
      slug: 'a', coin: 'BTC', eventKind: 'etf-flow', importance: 4,
      why: 'ETF 资金流创月内新高', audience: '交易员', marketImpact: true,
      marketInfo: true, missing: []
    })
    expect(hotTopicDetailInterpretationOf(parsed)).toEqual([
      '大家在争资金流能不能持续', '排名靠前、浏览数高', '资金流转负'
    ])
    const sector = parseHotTopicDetail(JSON.stringify({
      ...full, classification: { ...full.classification, coinOrSector: '稳定币板块' }
    }), 3)
    if (sector.state !== 'ok') throw new Error('expected ok')
    expect(hotTopicDetailToClassifyItem(sector, 'b', true)).toMatchObject({ sector: '稳定币板块' })
    expect(hotTopicDetailToClassifyItem(sector, 'b', true).coin).toBeUndefined()
  })

  it('soft 缺失：coinOrSector 为「无」不算 missing；eventKind 不在闭集按缺席；部分字段缺席照落已有', () => {
    const parsed = parseHotTopicDetail(JSON.stringify({
      classification: {
        coinOrSector: '无', eventKind: 'made-up-kind', importance: 4,
        why: '值得看', audience: '', marketImpact: null
      },
      interpretation: full.interpretation
    }), 3)
    expect(parsed.state).toBe('ok')
    if (parsed.state !== 'ok') return
    expect(parsed.missing).toEqual(['event-kind', 'audience', 'market-impact'])
    const fields = hotTopicDetailToClassifyItem(parsed, 'a', true)
    expect(fields.eventKind).toBeUndefined()
    expect(fields.importance).toBe(4)
    expect(fields.why).toBe('值得看')
    expect(fields.marketImpact).toBeUndefined()
    expect(fields.coin).toBeUndefined()
    expect(fields.sector).toBeUndefined()
  })

  it('importance <3 / 缺失：解读整块忽略且不要求；解读字段乱也不因此失败', () => {
    for (const importance of [1, 2, undefined]) {
      const parsed = parseHotTopicDetail(JSON.stringify({
        classification: { coinOrSector: 'ETH', eventKind: 'market-move', importance, why: 'w', audience: 'a', marketImpact: false },
        interpretation: { what: 123, whyHot: [], whenCold: {} }
      }), 3)
      expect(parsed.state, String(importance)).toBe('ok')
      if (parsed.state !== 'ok') continue
      expect(hotTopicDetailInterpretationOf(parsed)).toEqual([])
    }
    const parsed = parseHotTopicDetail(JSON.stringify({
      classification: { coinOrSector: 'ETH', eventKind: 'market-move', importance: 2, why: 'w', audience: 'a', marketImpact: false },
      interpretation: full.interpretation
    }), 3)
    if (parsed.state !== 'ok') throw new Error('expected ok')
    expect(hotTopicDetailInterpretationOf(parsed)).toEqual([])
  })

  it('硬结构缺陷一次收集：非 JSON/非对象/容器类型/字段类型错/六字段全无；失败码按 no-output 或 shape-invalid', () => {
    expect(parseHotTopicDetail('not-json', 3)).toMatchObject({ state: 'defect', defects: ['json-invalid'] })
    expect(parseHotTopicDetail('[]', 3)).toMatchObject({ state: 'defect', defects: ['json-not-object'] })
    expect(parseHotTopicDetail(JSON.stringify({ classification: [] }), 3)).toMatchObject({
      state: 'defect', defects: expect.arrayContaining(['classification-not-object'])
    })
    const wrongTypes = parseHotTopicDetail(JSON.stringify({
      classification: { coinOrSector: 1, eventKind: 2, importance: '4', why: 123, audience: [], marketImpact: 'yes' },
      interpretation: full.interpretation
    }), 3)
    expect(wrongTypes.state).toBe('defect')
    if (wrongTypes.state !== 'defect') return
    for (const expected of ['coinOrSector-not-string', 'eventKind-not-string', 'importance-not-1-5-integer', 'why-not-string', 'audience-not-string', 'marketImpact-not-boolean']) {
      expect(wrongTypes.defects).toContain(expected)
    }
    expect(wrongTypes.salvage).toBeUndefined()
    expect(hotTopicDetailFailureCode(wrongTypes.defects)).toBe('classify-failed:shape-invalid')

    const empty = parseHotTopicDetail(JSON.stringify({ classification: {}, interpretation: full.interpretation }), 3)
    expect(empty).toMatchObject({ state: 'defect', defects: ['no-classification-fields'] })
    expect(hotTopicDetailFailureCode(['no-classification-fields'])).toBe('classify-failed:no-output')
  })

  it('产品修正：coinOrSector=无/空是合法「无币种」，不算缺失、不触发修复/失败；其余五问缺失只记 partial', () => {
    for (const value of ['无', '', '   ', 'none', 'N/A']) {
      const parsed = parseHotTopicDetail(JSON.stringify({ classification: { coinOrSector: value } }), 3)
      expect(parsed.state, JSON.stringify(value)).toBe('ok')
      if (parsed.state !== 'ok') continue
      expect(parsed.missing).toEqual(['event-kind', 'importance', 'why', 'audience', 'market-impact'])
      expect(parsed.reasonCode).toBe('classify-missing:event-kind,importance,why,audience,market-impact')
      expect(parsed.classification.coin).toBeUndefined()
      expect(parsed.classification.sector).toBeUndefined()
    }
    // 完全没有任何分类回答（连 coinOrSector 也没有）才按 no-output 硬失败。
    expect(parseHotTopicDetail(JSON.stringify({ classification: {} }), 3)).toMatchObject({
      state: 'defect', defects: ['no-classification-fields']
    })
  })

  it('importance>=3 必需解读：缺失/容器非对象/字段类型错；三段全空触发可修复缺陷并保留合法分类供兜底', () => {
    const missing = parseHotTopicDetail(JSON.stringify({
      classification: full.classification
    }), 3)
    expect(missing).toMatchObject({ state: 'defect', defects: ['interpretation-missing'] })
    if (missing.state === 'defect') {
      expect(missing.salvage).toBeDefined()
      expect(missing.salvage?.classification.importance).toBe(4)
      expect(hotTopicDetailFailureCode(missing.defects)).toBe('classify-failed:shape-invalid')
    }
    const wrongContainer = parseHotTopicDetail(JSON.stringify({
      classification: full.classification, interpretation: 'three paragraphs'
    }), 3)
    expect(wrongContainer).toMatchObject({ state: 'defect', defects: ['interpretation-not-object'] })
    if (wrongContainer.state === 'defect') expect(wrongContainer.salvage).toBeUndefined()
    const wrongTypes = parseHotTopicDetail(JSON.stringify({
      classification: full.classification,
      interpretation: { what: 1, whyHot: false, whenCold: [] }
    }), 3)
    expect(wrongTypes.state).toBe('defect')
    if (wrongTypes.state === 'defect') {
      expect(wrongTypes.defects).toEqual(expect.arrayContaining([
        'interpretation.what-not-string', 'interpretation.whyHot-not-string', 'interpretation.whenCold-not-string'
      ]))
      expect(wrongTypes.salvage).toBeUndefined()
    }
    const allEmpty = parseHotTopicDetail(JSON.stringify({
      classification: full.classification, interpretation: { what: '  ', whyHot: '', whenCold: null }
    }), 3)
    expect(allEmpty).toMatchObject({ state: 'defect', defects: ['interpretation-missing'] })
  })

  it('不做内容/措辞/词表/字数门禁：超长/怪异措辞照结构接收（只沿用既有存储截断，不判失败）', () => {
    const weird = {
      classification: {
        coinOrSector: '某个非常非常长的板块名称超过二十个字也照样接收',
        eventKind: 'policy',
        importance: 5,
        why: '没有数字也没有方向，只有很长的措辞'.repeat(20),
        audience: '非常非常长的一群关心者'.repeat(10),
        marketImpact: false
      },
      interpretation: {
        what: '没有任何数字的奇怪解读'.repeat(50),
        whyHot: '不用引用排名浏览数的解读'.repeat(50),
        whenCold: '随便写点什么'.repeat(50)
      }
    }
    const parsed = parseHotTopicDetail(JSON.stringify(weird), 3)
    expect(parsed.state).toBe('ok')
    if (parsed.state !== 'ok') return
    const fields = hotTopicDetailToClassifyItem(parsed, 'a', true)
    expect(fields.importance).toBe(5)
    expect(fields.marketImpact).toBe(false)
    expect([...(fields.why ?? '')].length).toBeLessThanOrEqual(40)
    expect([...(fields.audience ?? '')].length).toBeLessThanOrEqual(12)
    const paras = hotTopicDetailInterpretationOf(parsed)
    expect(paras).toHaveLength(3)
    expect([...paras[0]!].length).toBeLessThanOrEqual(80)
    expect([...paras[1]!].length).toBeLessThanOrEqual(100)
    expect([...paras[2]!].length).toBeLessThanOrEqual(60)
  })

  it('允许一层代码围栏；空文本/数组/字符串非对象给具名缺陷', () => {
    expect(parseHotTopicDetail('```json\n' + JSON.stringify(full) + '\n```', 3).state).toBe('ok')
    expect(parseHotTopicDetail('', 3)).toMatchObject({ state: 'defect', defects: ['json-invalid'] })
    expect(parseHotTopicDetail('"text"', 3)).toMatchObject({ state: 'defect', defects: ['json-not-object'] })
  })
})
