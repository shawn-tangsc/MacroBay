import { afterEach, describe, expect, it, vi } from 'vitest'

import { analysisProfileTexts } from '@capabilities/briefing/browser'
import {
  NEWS_EXCERPT_LIMIT, applyNewsIdentityFallback, checkNewsIdentity, identityRuleForCheck, newsIdentityRejectionOf,
  newsIdentityRuleOf as baseNewsIdentityRuleOf, withIdentityInParagraphs, withNewsIdentityLine
} from '@capabilities/intelligence'
import { buildNewsIdentityLine as baseBuildNewsIdentityLine, newsSourceLabelOf as baseNewsSourceLabelOf } from '@capabilities/intelligence'
import { sourceCatalogReader as productSourceCatalogReader } from '@capabilities/data-sources/browser'

const catalog = productSourceCatalogReader
const newsIdentityRuleOf = (
  facts: Parameters<typeof baseNewsIdentityRuleOf>[0],
  timeZone: string,
  language: 'zh-CN' | 'en-US'
) => baseNewsIdentityRuleOf(facts, timeZone, language, catalog)
const buildNewsIdentityLine = (input: Parameters<typeof baseBuildNewsIdentityLine>[0]) => baseBuildNewsIdentityLine(input, catalog)
const newsSourceLabelOf = (sourceId: string) => baseNewsSourceLabelOf(sourceId, catalog)

/**
 * 舆情解读必须围绕那条新闻（用户 2026-12-02 验收：「AI 的解释必须围绕这一条新闻走，再对市场做预测」）。
 *
 * 钉三件：① 身份行由代码按快照事实拼（时区＝读者时区，来源＝注册显示名）；
 * ② 规则里五段顺序在、摘录有上限、读不到说「未取到正文」；③ 两条硬判据各能红。
 */
const fact = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  factId: 'triggered-news:item-binance-square-news:394046130857814',
  metric: 'news-sentiment',
  subjectLabel: 'Glassnode said Bitcoin is testing the $54,000–$59,000 range',
  sourceId: 'binance-square-news',
  observedAt: '2026-12-01T23:41:00.000Z',
  publishedAt: '2026-12-01T23:41:00.000Z',
  value: 'Glassnode 认为守住 54,000–59,000 就还是箱体，跌穿就是趋势转弱。',
  evidenceRefId: 'ev-news-1',
  ...overrides
})

describe('the news identity rule for a news-sentiment run', () => {
  it('builds the identity line from the frozen fact, in the reader’s time zone', () => {
    const line = buildNewsIdentityLine({
      publishedAt: '2026-12-01T23:41:00.000Z', sourceId: 'binance-square-news',
      title: 'Glassnode said Bitcoin is testing the $54,000–$59,000 range', timeZone: 'Asia/Shanghai'
    })
    expect(line).toBe('12-02 07:41 收到 Binance Square news：Glassnode said Bitcoin is testing the $54,000–$59,000 range')
    expect(line).not.toContain('binance-square-news')
  })

  it('puts the identity line, the five parts and the citation requirement into the rule', () => {
    const rule = newsIdentityRuleOf([fact()], 'Asia/Shanghai', 'zh-CN')!
    expect(rule.rule).toContain(rule.identityLine)
    // 「一个字都不许改」换成「由代码前置、你不要写」：判据从「求模型照抄」变成「代码保证」。
    for (const marker of ['由代码在发布前自动前置', '第二段', '第三段', '第四段', '第五段', '作废', '必须引用这条新闻自己的证据引用']) {
      expect(rule.rule, marker).toContain(marker)
    }
    expect(rule.evidenceRefId).toBe('ev-news-1')
  })

  it('caps the excerpt, marks it, and says 未取到正文 when there is nothing', () => {
    expect(newsIdentityRuleOf([fact({ value: 'x'.repeat(NEWS_EXCERPT_LIMIT + 10) })], 'Asia/Shanghai', 'zh-CN')!.rule).toContain('（摘录）')
    expect(newsIdentityRuleOf([fact({ value: '' })], 'Asia/Shanghai', 'zh-CN')!.rule).toContain('未取到正文')
  })

  it('adds nothing for runs without that fact — the other eight modules keep their prompt', () => {
    expect(newsIdentityRuleOf([], 'Asia/Shanghai', 'zh-CN')).toBeUndefined()
    expect(newsIdentityRuleOf([fact({ subjectLabel: '' })], 'Asia/Shanghai', 'zh-CN')).toBeUndefined()
  })

  it('fails when the body does not start with the identity line', () => {
    const identity = '12-02 07:41 收到 Binance Square news：Glassnode…'
    expect(checkNewsIdentity({ summary: 'BTC ETF 流出在放缓。', identityLine: identity, citedEvidenceRefIds: ['ev-news-1'], newsEvidenceRefId: 'ev-news-1' }))
      .toBe('analysis-news-identity-missing')
    expect(checkNewsIdentity({ summary: `${identity}\nGlassnode 认为…`, identityLine: identity, citedEvidenceRefIds: ['ev-news-1'], newsEvidenceRefId: 'ev-news-1' }))
      .toBeUndefined()
  })

  it('fails when the news’s own evidence is not cited — that is the "about this news" proof', () => {
    const identity = '12-02 07:41 收到 Binance Square news：Glassnode…'
    expect(checkNewsIdentity({ summary: `${identity}\n…`, identityLine: identity, citedEvidenceRefIds: ['ev-other'], newsEvidenceRefId: 'ev-news-1' }))
      .toBe('analysis-news-evidence-missing')
  })

  it('keeps the registry display name, not the internal id', () => {
    expect(newsSourceLabelOf('binance-square-news')).not.toBe('binance-square-news')
  })
})

describe('prompt length budget', () => {
  const facts = [{ factId: 'triggered-news:item-1', subjectLabel: 'Glassnode said Bitcoin is testing the range',
    sourceId: 'binance-square-news', publishedAt: '2026-12-01T23:41:00.000Z', value: '正文若干。' }]

  it('states the 250-character budget in the prompt, in both languages', () => {
    // 2026-12-02 用户「AI 返回多少就推多少，不做代码层面的压缩」：长度只能写在提示词里，
    // 所以这条要求本身必须有守卫——谁把它顺手删掉，正文就会开始写长文而没人察觉。
    const zh = newsIdentityRuleOf(facts, 'Asia/Shanghai', 'zh-CN')
    expect(zh?.rule).toContain('250 字以内')
    const en = newsIdentityRuleOf(facts, 'Asia/Shanghai', 'en-US')
    expect(en?.rule).toContain('250 characters')
  })

  it('keeps the same requirement in the news profile body that ships in the prompt', () => {
    expect(analysisProfileTexts['07-news-sentiment.md']).toContain('250 字以内')
  })

  it('forbids percentages that are not in this snapshot, without touching the validator', () => {
    // 2026-12-02 真事故：模型在 conclusion.macro 写了 3.75%（10 年期利率），而这次快照里没有这个读数
    // → 校验按 prose-number-not-in-snapshot 拒收整条。修法只能是提示词，校验一条不许松。
    const rule = newsIdentityRuleOf(facts, 'Asia/Shanghai', 'zh-CN')?.rule ?? ''
    expect(rule).toContain('每个百分数都必须取自本次快照的读数')
    expect(rule).toContain('这次没有这项读数')
    expect(newsIdentityRuleOf(facts, 'Asia/Shanghai', 'en-US')?.rule).toContain('must come from the readings in this snapshot')
  })

  it('prepends the identity line when the model did not write it verbatim', () => {
    // 实测五条全挂在 news-identity-prefix-missing：模型总把时刻或来源改写成自己的样子。
    const identity = '12-02 07:41 收到 Binance Square news：Glassnode said Bitcoin is testing the range'
    const model = '这条新闻讲了什么：Glassnode 认为守住区间就还是箱体。'
    expect(withNewsIdentityLine(model, identity)).toBe(`${identity}\n\n${model}`)
    // 模型碰巧写对了就不重复加。
    expect(withNewsIdentityLine(`${identity}\n\n第二段`, identity)).toBe(`${identity}\n\n第二段`)
    // 空正文时只剩身份行，不会出现两个空行。
    expect(withNewsIdentityLine('   ', identity)).toBe(identity)
  })

  it('shapes the news paragraphs so the identity line is the first paragraph', () => {
    // 编排器就是调这一个函数：编排流程本身要真跑模型，行为判据落在这里。
    const shaped = withIdentityInParagraphs({ summary: '第二段：这条新闻讲了什么。', other: 1 }, 'IDENTITY LINE')
    expect(shaped?.summary).toBe('IDENTITY LINE\n\n第二段：这条新闻讲了什么。')
    expect(shaped?.other).toBe(1)
  })

  it('checks the prefix against the line the validator actually prepended', () => {
    // 2026-12-03 生产实证：校验侧用 proseLanguage 拼身份行，编排器另用 zh-CN 又算一遍；
    // 两句话不同 → 已经拼上的正文被判「缺前缀」。判据必须读 `validated.identityLine`。
    const validatedLine = '12-02 07:41 received Binance Square: rates stayed high'
    const summary = `${validatedLine} 这条新闻讲了什么：…`
    // 用校验侧那行：通过
    expect(checkNewsIdentity({ summary, identityLine: validatedLine, citedEvidenceRefIds: [] })).toBeUndefined()
    // 用另一语言档那句：被拒（正是线上发生的事）
    expect(checkNewsIdentity({ summary, identityLine: '12-02 07:41 收到 Binance Square：利率仍高', citedEvidenceRefIds: [] }))
      .toBe('analysis-news-identity-missing')
  })

  it('uses the validated identity line for the check, never a second calculation', () => {
    const rule = { identityLine: '另一语言档的身份行', evidenceRefId: 'ev-1' }
    expect(identityRuleForCheck(rule, '校验侧拼进去的那行')).toEqual({
      identityLine: '校验侧拼进去的那行', evidenceRefId: 'ev-1'
    })
    // 没有校验侧那一行时退回原规则（老路径/市场线）。
    expect(identityRuleForCheck(rule, undefined)).toEqual(rule)
  })
})

describe('身份行只算一次：校验与发布读同一句（2026-12-07）', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('accepts a summary built from the very same identity line, and rejects one built from a different line', () => {
    const rule = newsIdentityRuleOf([fact() as never], 'Asia/Shanghai', 'zh-CN')!
    const body = '据报道，Glassnode 认为守住区间就还是箱体。'
    const same = withNewsIdentityLine(body, rule.identityLine)
    expect(newsIdentityRejectionOf(rule, { conclusion: { summary: same }, evidenceRefs: ['ev-news-1'] })).toBeUndefined()
    // 换一个字符（时区不同 → 时刻不同）就是另一句：必须红。这一条钉住「两处各算一次必漂」。
    const otherLine = buildNewsIdentityLine({
      publishedAt: '2026-12-01T23:41:00.000Z', sourceId: 'binance-square-news',
      title: 'Glassnode said Bitcoin is testing the $54,000–$59,000 range', timeZone: 'UTC'
    })
    expect(otherLine).not.toBe(rule.identityLine)
    const drifted = withNewsIdentityLine(body, otherLine)
    expect(newsIdentityRejectionOf(rule, { conclusion: { summary: drifted }, evidenceRefs: ['ev-news-1'] }))
      .toMatchObject({ code: 'analysis-news-identity-missing' })
  })

  it('logs both the expected identity line and the actual opening when it rejects', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const rule = newsIdentityRuleOf([fact() as never], 'Asia/Shanghai', 'zh-CN')!
    const actualBody = '模型自己把时刻改成了 12-01 23:41，并且没有按身份行开头。'
    const rejection = newsIdentityRejectionOf(rule, { conclusion: { summary: actualBody }, evidenceRefs: ['ev-news-1'] })
    expect(rejection?.code).toBe('analysis-news-identity-missing')
    const logged = warn.mock.calls.map(call => call.map(String).join(' ')).find(line => line.includes('MI_NEWS_IDENTITY_REJECTED'))
    expect(logged).toBeDefined()
    expect(logged).toContain(JSON.stringify(rule.identityLine).slice(1, -1))
    expect(logged).toContain(actualBody.slice(0, 20))
  })
})

describe('内容不判失败（用户 2026-12-09/10）：身份行缺就拼，证据没引只记录', () => {
  it('身份行没在前：拼到正文最前面，返回 spliced', () => {
    const value = { conclusion: { summary: '铜价在亚洲时段下跌。' } }
    const result = applyNewsIdentityFallback({ code: 'analysis-news-identity-missing' }, '某某新闻（12-07）', value)
    expect(result.spliced).toBe(true)
    expect(value.conclusion.summary.startsWith('某某新闻（12-07）')).toBe(true)
    // 拼接处有分隔，身份行与正文不粘成一句。
    expect(value.conclusion.summary.slice('某某新闻（12-07）'.length)).toMatch(/^\s/)
  })

  it('新闻线（paragraphs 形态）同样拼第一段', () => {
    const value = { paragraphs: { summary: '第二段开始。' } }
    const result = applyNewsIdentityFallback({ code: 'analysis-news-identity-missing' }, '身份行', value)
    expect(result.spliced).toBe(true)
    expect(value.paragraphs.summary.startsWith('身份行')).toBe(true)
  })

  it('证据没被引用：不动正文，只说没拼（照发）', () => {
    const value = { conclusion: { summary: '正文原样。' } }
    expect(applyNewsIdentityFallback({ code: 'analysis-news-evidence-missing' }, '身份行', value))
      .toEqual({ spliced: false })
    expect(value.conclusion.summary).toBe('正文原样。')
  })

  it('没有可拼的位置：也不抛、也不判失败，只说没拼', () => {
    expect(applyNewsIdentityFallback({ code: 'analysis-news-identity-missing' }, '身份行', {})).toEqual({ spliced: false })
    expect(applyNewsIdentityFallback({ code: 'analysis-news-identity-missing' }, undefined, { conclusion: { summary: 'x' } }))
      .toEqual({ spliced: false })
  })
})
