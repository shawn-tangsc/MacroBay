import { describe, expect, it } from 'vitest'

import { productText } from './productText'
import { productTextKeys, resolveProductTextKey } from './productTextKey'

const LANGUAGES = ['zh-CN', 'en-US'] as const

/**
 * **有意留空**的句子，逐条具名并写清为什么必须空。
 *
 * 写进测试是为了让「多出一个空串」当场变红——空串和「键不存在」的解析结果一样，靠肉眼看不出
 * 差别。所以这张表**不是**「所有空串都合规」的豁免：每一条都要有理由，理由写不出来就说明它
 * 不该空（那就去写一句真话，别登记）。
 */
/**
 * 按语言不同的**数字单位词**，只有一侧存在的那几个键，逐条具名。
 *
 * 不是「数字单位随语言变」这种规则级豁免——那等于允许任何键各写一半。这里写死三个键名和
 * 各自属于哪一侧：中文用「亿 / 万」，英文用「million」。它们是格式化的责任、不是文案的责任，
 * 口径由架构师 2026-11-02 定，债务出口是 `MI-1-E7`（把三个单位词收成一个 `{value}` 模板）。
 *
 * 断言写成「单侧键集合 === 这张表」，一条同时管三件事：债务还清（表里还有、实际没了）会红；
 * 有人新留一个单侧键会红并报出键名；改名或挪层级也会红，豁免表不会悄悄失效。
 */
const LANGUAGE_SPECIFIC_KEYS = [
  { key: 'pages.intelligence.portal.dashboard.capitalConditions.a11yAmountYi', side: 'zh-CN', reason: '中文金额单位：亿' },
  { key: 'pages.intelligence.portal.dashboard.capitalConditions.a11yAmountWan', side: 'zh-CN', reason: '中文金额单位：万' },
  { key: 'pages.intelligence.portal.dashboard.capitalConditions.a11yAmountMillion', side: 'en-US', reason: 'English amount unit: million' }
] as const

const DELIBERATELY_EMPTY = [
  {
    key: 'pages.intelligence.portal.dashboard.dailyBriefing.states.available',
    reason: '「正常」不显示标签：状态句在健康那一档整句不出现，不是换个说法'
  },
  {
    key: 'pages.intelligence.portal.dashboard.dailyBriefing.changeWindows.latest',
    reason: '「最新」不带变化量后缀：那一档只写窗口名，后面没有可加的短语'
  },
  {
    key: 'pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac.unknown',
    // 消费者是 `CardZodiacMark`：干支名为空时整枚徽记不渲染（用户 2026-12-03 定的「来源未知
    // 不配生肖」）。给它写一句真话，卡标题前就会多出一个没有生肖的空框。
    reason: '来源未知不配生肖：名称为空时整枚徽记不出现，写任何一句都会变成空框里的字'
  },
  {
    key: 'pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac.readerRerun',
    // 用户 2026-12-07 纠正徽记分工：**读者重跑不占生肖**（它不是一个分析来源，是读者的动作）。
    // 两张 zodiac 表都留空，徽记按空值不渲染；给它配一个干支，卡上就会多出一枚没有来源的记号。
    reason: '读者重跑不是来源、不占生肖：名称为空时徽记不出现，配一个干支会多出无来源的记号'
  }
] as const

const DELIBERATELY_EMPTY_KEYS: readonly string[] = DELIBERATELY_EMPTY.map((entry) => entry.key)

describe('product text dotted-key resolver', () => {
  it('resolves a nested sentence the same way the object reads it', () => {
    const key = 'pages.intelligence.portal.analysisDrawer.close'
    expect(resolveProductTextKey('zh-CN', key)).toBe(productText['zh-CN'].pages.intelligence.portal.analysisDrawer.close)
    expect(resolveProductTextKey('en-US', key)).toBe(productText['en-US'].pages.intelligence.portal.analysisDrawer.close)
  })

  it('returns an empty string for an unknown key instead of the key name', () => {
    const key = 'pages.intelligence.analysisDrawer.noSuchSentence'
    expect(resolveProductTextKey('zh-CN', key)).toBe('')
    expect(resolveProductTextKey('zh-CN', key)).not.toBe(key)
  })

  it('covers every leaf in both languages', () => {
    for (const key of productTextKeys('zh-CN')) {
      if (DELIBERATELY_EMPTY_KEYS.includes(key)) continue
      // A named one-sided unit is only asserted on the side it belongs to.
      const languageSpecific = LANGUAGE_SPECIFIC_KEYS.find((entry) => entry.key === key)
      expect(resolveProductTextKey('zh-CN', key), `zh-CN ${key}`).not.toBe('')
      if (languageSpecific) continue
      expect(resolveProductTextKey('en-US', key), `en-US is missing ${key}`).not.toBe('')
    }
  })

  it('makes every deliberately empty sentence say why it has to be empty', () => {
    // 「理由写不出来就不该空」：没有这句，清单就会退化成「所有空串都合规」，而它的全部价值
    // 恰恰是逼人解释每一个空串。
    for (const entry of DELIBERATELY_EMPTY) {
      expect(entry.reason.trim().length, `${entry.key} needs a reason`).toBeGreaterThan(8)
      expect(resolveProductTextKey('zh-CN', entry.key), `${entry.key} is not actually empty`).toBe('')
      expect(resolveProductTextKey('en-US', entry.key), `${entry.key} is empty in one locale only`).toBe('')
    }
  })

  it('keeps the deliberately empty sentences the only ones', () => {
    const empty = [...productTextKeys('zh-CN')].filter((key) => resolveProductTextKey('zh-CN', key) === '')
    expect(empty.sort()).toEqual([...DELIBERATELY_EMPTY_KEYS].sort())
  })

  it('keeps both language tables on the same key set, minus the named one-sided units', () => {
    const zh = productTextKeys('zh-CN')
    const en = productTextKeys('en-US')
    // Named, not a rule: each entry says which side it belongs to. One assertion covers debt paid
    // back, a new silent one-sided key, and a rename.
    const oneSided = [
      ...[...en].filter((key) => !zh.has(key)).map((key) => ({ key, side: 'en-US' })),
      ...[...zh].filter((key) => !en.has(key)).map((key) => ({ key, side: 'zh-CN' }))
    ]
    const byKey = (a: { key: string }, b: { key: string }): number => a.key.localeCompare(b.key)
    expect(oneSided.sort(byKey)).toEqual(LANGUAGE_SPECIFIC_KEYS.map(({ key, side }) => ({ key, side })).sort(byKey))
  })

  it('keeps every key usable as an aria label key (dotted, no spaces, no CJK)', () => {
    for (const language of LANGUAGES) {
      for (const key of productTextKeys(language)) {
        expect(key, key).not.toMatch(/\s/)
        expect(key, key).not.toMatch(/[\u3400-\u9fff]/)
      }
    }
  })
})
