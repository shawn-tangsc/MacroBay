import { describe, expect, it } from 'vitest'

import { normalizeDeliveryFields, parsedDeliveryFieldsOf } from './postGenerationDeliveryFields'
import { draftBodyOfStep, receiptOf } from './postGenerationPost'

/**
 * 正文那一棒：**交付物与交付话术分开**（2026-12-14 用户「你去切你能穷举所有情况吗？」）。
 *
 * 判据：稿子只认 `fields.正文`（显式提交的交付物）；写手在原文里附的「改动说明」「已交」属于交接话术，
 * 进不了稿子。老记录没有这个字段时才回落按结构标记切。
 */
describe('开工卡 15 项归一（2026-12-15 新增痛点/痒点/爽点）', () => {
  it('三项不会被归一丢掉；没交的项照样在、值为 null', () => {
    const normalized = normalizeDeliveryFields('开工卡', { prep: { 素材: 'A', 体裁: '观点评论', 痛点: 'p', 痒点: 'y', 爽点: 's' } })
    const prep = normalized?.['prep'] as Record<string, unknown>
    expect(Object.keys(prep)).toHaveLength(15)
    expect(prep['痛点']).toBe('p')
    expect(prep['爽点']).toBe('s')
    expect(prep['论证']).toBeNull()
  })
})

describe('正文那一棒：交付物与交付话术分开', () => {
  const messy = [
    '【正文】',
    '（已按审正文意见改两处，重交本单记录）',
    '',
    '麻了，12 月 8 日法院暂停了董事会权力。',
    '',
    '第二段正文。',
    '改动说明：身份句并进第 1 段末尾。',
    '已交：墨鳞 · 观点评论 改过的【正文】，请 巳蛇 · 新闻编辑部 再审正文。'
  ].join('\n')

  it('fields.正文 有值 → 正文就是它（content 里全是交接话也不影响）', () => {
    expect(draftBodyOfStep({ data: messy, fields: { 正文: '麻了，12 月 8 日法院暂停了董事会权力。\n\n第二段正文。' } }))
      .toBe('麻了，12 月 8 日法院暂停了董事会权力。\n\n第二段正文。')
  })

  it('老记录没有这个字段 → 回落按结构标记切，仍然干净', () => {
    const body = draftBodyOfStep({ data: messy })
    expect(body).toContain('麻了，12 月 8 日法院暂停了董事会权力。')
    expect(body).not.toContain('改动说明')
    expect(body).not.toContain('已交')
    expect(body.startsWith('（已按')).toBe(false)
  })

  it('字段是空串 / 没有步骤 → 拿不到就是空（空内容不推空稿）', () => {
    expect(draftBodyOfStep({ data: '', fields: { 正文: '   ' } })).toBe('')
    expect(draftBodyOfStep(undefined)).toBe('')
  })

  it('归一与回读：正文与回执两个键都在、缺的写 null、私货丢掉', () => {
    const raw = '【正文】\n正文一段。\n\n【回执】\n爆点：x\n依据：y'
    expect(receiptOf(raw)).toContain('爆点：x')
    const parsed = parsedDeliveryFieldsOf('正文', raw)
    expect(parsed).toMatchObject({ 正文: '正文一段。' })
    expect(String(parsed?.['回执'])).toContain('依据：y')
    expect(normalizeDeliveryFields('正文', { 正文: '正文一段。', 回执: '爆点：x', 私货: 'y' }))
      .toEqual({ 正文: '正文一段。', 回执: '爆点：x', title: null })
    // 缺的键照样在，值为 null（键全在、缺为 null）。
    expect(normalizeDeliveryFields('正文', {})).toEqual({ 正文: null, 回执: null, title: null })
  })
})

describe('§9.36.2 原文/素材包只进「素材单」一棒', () => {
  it('素材单归一保留 materialSheet 七项与 sourcePack；其它棒的 sourcePack 被丢掉；旧原文回落 sourcePack=null', () => {
    const pack = {
      version: 1,
      items: [{ ref: 'news:n1', kind: 'article', status: 'ok', content: '全文', fetchedAt: '2026-12-26T01:00:00Z' }]
    }
    const normalized = normalizeDeliveryFields('素材单', {
      materialSheet: { 事实句: 'A' },
      sourcePack: pack,
      extra: 'drop'
    })
    expect(Object.keys(normalized?.materialSheet as Record<string, unknown>)).toHaveLength(7)
    expect(normalized?.sourcePack).toMatchObject({
      version: 1,
      items: [expect.objectContaining({ ref: 'news:n1', status: 'ok', content: '全文' })]
    })
    expect(normalizeDeliveryFields('三候选', { sourcePack: pack })).toBeUndefined()
    expect(normalizeDeliveryFields('正文', { 正文: 'x', sourcePack: pack })).toEqual({ 正文: 'x', 回执: null, title: null })
    expect(parsedDeliveryFieldsOf('素材单', '事实句：A')).toMatchObject({ sourcePack: null })
  })
})
