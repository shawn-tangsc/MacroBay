import { describe, expect, it } from 'vitest'

import type { NewsSentimentRecord } from '@capabilities/intelligence'
import { newsScoringMaterialRowsOf } from './newsSentimentMaterialRows'

const AT = '2026-12-13T11:00:00.000Z'

const record = (overrides: Partial<NewsSentimentRecord> = {}): NewsSentimentRecord => ({
  itemId: 'item-binance-square-news:398176303996591',
  sourceId: 'binance-square-news',
  publishedAt: '2026-12-13T10:50:00.000Z',
  scoredAt: '2026-12-13T11:00:00.000Z',
  polarity: 'bearish',
  symbols: ['BTC'],
  reasonCode: 'news.exploit.v1',
  caveats: [],
  engine: 'model',
  title: 'Accretion Says It Misjudged Hylo Exploit',
  titleZh: 'Accretion承认误判Hylo漏洞',
  factText: 'Accretion 承认 7 月审计时误判漏洞。',
  factQuotes: ['Our assessment was wrong', 'risk downgraded later'],
  eventKind: 'exploit',
  entities: [{ name: 'Hylo', kind: 'org' }, { name: 'Accretion', kind: 'org' }],
  impactGrade: { score: 18, magnitude: 7, systemic: false, sensitivity: 'medium' },
  audienceTag: 'Solana 生态存款人',
  deepRead: 'yes',
  deepReadReason: '低风险自评与 986 万损失不符',
  reasonText: '偏空：审计方误判漏洞',
  ...overrides
})

describe('评分素材行：按字段拆，不存整段', () => {
  it('一次评分拆出各字段行；实体与引句是多行不是拼接串', () => {
    const rows = newsScoringMaterialRowsOf(record(), AT)
    const byField = (field: string) => rows.filter(row => row.field === field)

    expect(byField('title')[0]?.textValue).toContain('Accretion')
    expect(byField('title_zh')[0]?.textValue).toBe('Accretion承认误判Hylo漏洞')
    expect(byField('fact_text')[0]?.textValue).toContain('误判漏洞')
    expect(byField('fact_quote').map(row => row.textValue)).toEqual(['Our assessment was wrong', 'risk downgraded later'])
    expect(byField('entity').map(row => row.textValue)).toEqual(['Hylo', 'Accretion'])
    expect(byField('event_kind')[0]?.textValue).toBe('exploit')
    expect(byField('magnitude')[0]?.numValue).toBe(7)
    expect(byField('systemic')[0]?.boolValue).toBe(false)
    expect(byField('sensitivity')[0]?.textValue).toBe('medium')
    expect(byField('audience')[0]?.textValue).toBe('Solana 生态存款人')
    expect(byField('deep_read')[0]?.boolValue).toBe(true)
    expect(byField('deep_read_reason')[0]?.textValue).toContain('986 万')
    expect(byField('reason_text')[0]?.textValue).toBe('偏空：审计方误判漏洞')
    // 没有整段题面/答复行（字段闭集里也没有 prompt/answer）。
    expect(rows.every(row => !row.field.includes('prompt') && !row.field.includes('answer'))).toBe(true)
  })

  it('某问解析失败：只落那一行的 failed 标记，不落半成品值', () => {
    const rows = newsScoringMaterialRowsOf(record({
      factText: undefined,
      factQuotes: undefined,
      factState: 'failed:model-invalid-output',
      titleZh: undefined,
      titleTranslationState: 'failed:title-too-long'
    }), AT)
    const failures = rows.filter(row => row.unit?.startsWith('failed:') === true)
    expect(failures.map(row => `${row.field}:${row.unit}`)).toEqual([
      'fact_text:failed:model-invalid-output',
      'title_zh:failed:title-too-long'
    ])
    expect(rows.some(row => row.field === 'fact_text' && row.textValue !== undefined)).toBe(false)
  })

  it('缺席字段不写行：没有量级/受众/深读就不出这些键', () => {
    const rows = newsScoringMaterialRowsOf(record({
      impactGrade: undefined,
      audienceTag: undefined,
      deepRead: 'unanswered',
      deepReadReason: undefined
    }), AT)
    expect(rows.some(row => row.field === 'magnitude' || row.field === 'systemic' || row.field === 'sensitivity')).toBe(false)
    expect(rows.some(row => row.field === 'audience')).toBe(false)
    expect(rows.some(row => row.field === 'deep_read')).toBe(false)
  })
})
