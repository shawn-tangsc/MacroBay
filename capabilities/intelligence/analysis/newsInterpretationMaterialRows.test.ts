import { describe, expect, it } from 'vitest'

import { newsMaterialFieldOf, newsMaterialFields } from '../contracts/newsMaterialFields'
import { newsInterpretationMaterialRowsOf } from './newsInterpretationMaterialRows'

/**
 * 判读素材行（用户 2026-12-13：素材按字段存，不按整段原文存）。
 *
 * 守三件：一行一个字段（不是一段文本）、取不到的字段不写行、字段名全在共用闭集里。
 * 样本用真库那条 `mi-ar-5fdd8e88` 的判读记录形状（Accretion/Hylo）。
 */
const record = {
  itemId: 'item-binance-square-news:398408972866623',
  what: {
    evidenceRefId: 'item-binance-square-news:398408972866623',
    actor: '',
    action: 'Accretion 说，它在 7 月审计 Hylo 时已经发现造成约 986 万美元损失的那个漏洞。',
    whyRelated: '影响落在 Solana 生态的 DeFi 和审计方的可信度上。',
    stance: 'neutral' as const
  },
  reading: { checks: [], contradiction: false, verdict: 'supports' as const },
  outlook: {
    direction: 'neutral' as const,
    mechanism: '影响落在 Solana 生态的 DeFi 和审计方的可信度上。',
    watchFor: [],
    invalidation: { refKind: 'instant' as const, at: '2026-12-13T10:59:20.005Z' },
    invalidationText: '若 Hylo 公布赔付与整改排期，这个看法就不成立。',
    economicImpactText: '审计方与存款人账面上约 986 万美元，影响按周。'
  },
  deepReview: { transfer: true, reason: '低风险自评与986万损失不符，存款人撤离' }
}
const at = '2026-12-13T11:00:24.876Z'

const fieldNames = (rows: readonly { field: string }[]) => rows.map(row => row.field)

describe('newsInterpretationMaterialRowsOf', () => {
  it('一行一个字段：该有的都成行，字段名全在共用闭集里', () => {
    const rows = newsInterpretationMaterialRowsOf(record as never, at)
    expect(fieldNames(rows)).toEqual([
      'interpretation_fact', 'market', 'transmission', 'invalidation', 'economic_impact',
      'deep_review_transfer', 'deep_review_reason'
    ])
    for (const row of rows) {
      expect(newsMaterialFieldOf(row.field)).toBeDefined()
      expect(row.source).toBe('interpretation')
      expect(row.itemId).toBe(record.itemId)
      expect(row.at).toBe(at)
    }
    // 每一行只有一个值列（文本或布尔），不是把整段原文塞进 text_value。
    for (const row of rows) {
      expect([row.textValue, row.boolValue, row.numValue].filter(value => value !== undefined)).toHaveLength(1)
      if (row.textValue !== undefined) expect(row.textValue.length).toBeLessThanOrEqual(200)
    }
  })

  it('取不到的字段不写行；读数一条都没有时，核对结论与有无矛盾都不写', () => {
    const bare = { ...record, outlook: { direction: 'neutral' as const, mechanism: record.outlook.mechanism, watchFor: [], invalidation: record.outlook.invalidation }, deepReview: undefined }
    const rows = newsInterpretationMaterialRowsOf(bare as never, at)
    expect(fieldNames(rows)).toEqual(['interpretation_fact', 'market', 'transmission'])
    expect(JSON.stringify(rows)).not.toContain('economic_impact')
    expect(JSON.stringify(rows)).not.toContain('reading_verdict')
  })

  it('有读数核对的记录：才写核对结论与有无矛盾', () => {
    const checked = { ...record, reading: { checks: [{ evidenceRefId: 'e1', effect: 'contradicts' as const, statement: 'x' }], contradiction: true, verdict: 'supports' as const } }
    const rows = newsInterpretationMaterialRowsOf(checked as never, at)
    expect(fieldNames(rows)).toContain('reading_verdict')
    expect(rows.find(row => row.field === 'reading_contradiction')?.boolValue).toBe(true)
    expect(rows.find(row => row.field === 'reading_verdict')?.textValue).toBe('有否证')
  })

  it('闭集里没有任何「整段原文」字段：不许出现 prompt／answer／raw 这类列', () => {
    for (const definition of newsMaterialFields) {
      expect(definition.field).not.toMatch(/prompt|answer|raw|body|gzip/u)
    }
  })
})

describe('三小项受众也落素材（用户 2026-12-14）', () => {
  const withAudience = {
    ...record,
    audience: {
      cared: 'Hylo漏洞利用者',
      harmed: 'Hylo 存款人，约 986 万美元损失按周体现',
      benefited: '做空者，价格下行后账面受益'
    }
  }

  it('三项各一行；「谁最关心」与评分侧同一个字段名，靠 source 区分', () => {
    const rows = newsInterpretationMaterialRowsOf(withAudience as never, at)
    const audienceRows = rows.filter(row => row.field.startsWith('audience'))
    expect(audienceRows.map(row => [row.field, row.textValue])).toEqual([
      ['audience', 'Hylo漏洞利用者'],
      ['audience_harmed', 'Hylo 存款人，约 986 万美元损失按周体现'],
      ['audience_benefited', '做空者，价格下行后账面受益']
    ])
    for (const row of audienceRows) {
      expect(row.source).toBe('interpretation')
      expect(newsMaterialFieldOf(row.field)).toBeDefined()
    }
  })

  it('缺哪项不写哪项：「无」在记录里就是缺席，不写真值假行', () => {
    const partial = { ...record, audience: { cared: 'Hylo漏洞利用者' } }
    const rows = newsInterpretationMaterialRowsOf(partial as never, at)
    expect(rows.filter(row => row.field.startsWith('audience')).map(row => row.field)).toEqual(['audience'])
    // 整块缺席时一行都不写。
    const none = newsInterpretationMaterialRowsOf(record as never, at)
    expect(none.some(row => row.field.startsWith('audience'))).toBe(false)
  })
})

describe('event_kind 由第一问判出后落判读素材（S4，2026-12-24）', () => {
  it('magnitude 带 eventKind 时写一行 interpretation 的 event_kind，覆盖准入占位 other', () => {
    const withKind = { ...record, magnitude: { eventKind: 'corporate' } }
    const rows = newsInterpretationMaterialRowsOf(withKind as never, at)
    const kindRows = rows.filter(row => row.field === 'event_kind')
    expect(kindRows).toEqual([
      expect.objectContaining({ itemId: record.itemId, field: 'event_kind', source: 'interpretation', textValue: 'corporate', at })
    ])
  })

  it('没有 eventKind 时不写这一行（不拿 other 顶）', () => {
    const withMagnitude = { ...record, magnitude: { score: 14 } }
    const rows = newsInterpretationMaterialRowsOf(withMagnitude as never, at)
    expect(rows.some(row => row.field === 'event_kind')).toBe(false)
  })
})

describe('confirmation 确认状态落判读素材（E1，2026-12-24）', () => {
  it('取到确认状态时写一行 interpretation 的 confirmation（原值三态）', () => {
    for (const value of ['official', 'multi-source', 'rumor'] as const) {
      const rows = newsInterpretationMaterialRowsOf({ ...record, confirmation: value } as never, at)
      expect(rows.filter(row => row.field === 'confirmation')).toEqual([
        expect.objectContaining({ itemId: record.itemId, field: 'confirmation', source: 'interpretation', textValue: value, at })
      ])
    }
  })

  it('没拿到确认状态时不写这一行（缺席＝未判，不写未确认）', () => {
    const rows = newsInterpretationMaterialRowsOf(record as never, at)
    expect(rows.some(row => row.field === 'confirmation')).toBe(false)
  })

describe('关注相关度字段 interest_relevance（r57 P1-3）', () => {
  it('闭集里有 interest_relevance（number）；magnitude 带 interestRelevance 才写行，缺席不写（不补 0）', () => {
    expect(newsMaterialFieldOf('interest_relevance')).toMatchObject({ kind: 'number' })
    const withInterest = newsInterpretationMaterialRowsOf(
      { ...record, magnitude: { interestRelevance: 7 } } as never, at
    )
    const row = withInterest.find((entry) => entry.field === 'interest_relevance')
    expect(row).toMatchObject({ field: 'interest_relevance', source: 'interpretation', numValue: 7 })
    const without = newsInterpretationMaterialRowsOf(
      { ...record, magnitude: { interestRelevance: undefined } } as never, at
    )
    expect(without.some((entry) => entry.field === 'interest_relevance')).toBe(false)
  })
})

})
