import { describe, expect, it } from 'vitest'

import { PREP_ITEM_NAMES, parsePrepOf, parseReviewOf } from './postGenerationItems'

/**
 * 按项收的解析守卫（2026-12-13 真机「这个一个都没抓到」后定）：
 * 1. 只按行首项名匹配；一整段话 → 全部 undefined（不许猜）；
 * 2. 只交了几项 → 只有那几项有值，其余键不出现（详情画「未记录」）；
 * 3. 多行值按缩进并入同一项，不被拆散；
 * 4. 审稿结论只认「发 / 不发 / 不继续」，别的写法不收。
 */
describe('开工前：按项解析', () => {
  it('① 11 项逐行交 → 全部收齐', () => {
    const text = [
      '素材：日本圣诞预算调查',
      '要答的问题：这张单子对持币的人意味着什么',
      '受众：宏观交易者',
      '传导：CPI → 利率预期 → 美元',
      '关键读数：18,050 日元',
      '观点：这张单不会改变仓位',
      '论证：没有可交易标的',
      '逻辑大纲：事实 → 传导 → 结论',
      '读者的钱怎么办：不加仓',
      '身份：持仓读者',
      '心情：观望',
      // 版面（第 12 项）故意不交，验「缺的键不出现」
    ].join('\n')
    const prep = parsePrepOf(text)
    expect(Object.keys(prep).sort()).toEqual([...PREP_ITEM_NAMES].filter((name) => name !== '版面').sort())
    expect(prep['素材']).toBe('日本圣诞预算调查')
  })

  it('② 只交 3 项 → 只有 3 个键', () => {
    const prep = parsePrepOf('素材：标题\n受众：宏观\n心情：观望')
    expect(Object.keys(prep).sort()).toEqual(['受众', '心情', '素材'].sort())
  })

  it('③ 一整段话没有项名 → 一个都不收（不猜）', () => {
    expect(parsePrepOf('我先按 publish-angle 判这条值不值得写。素材是日本的圣诞预算。')).toEqual({})
  })

  it('④ 多行值按缩进并入同一项，不拆散', () => {
    const prep = parsePrepOf('关键读数：18,050 日元\n  112 美元\n  同比 9.9%\n素材：X')
    expect(prep['关键读数']).toBe('18,050 日元\n112 美元\n同比 9.9%')
    expect(prep['素材']).toBe('X')
  })
})

describe('产物：按项解析', () => {
  it('⑤ 结论/理由/改稿轮次 → 三项齐', () => {
    expect(parseReviewOf('结论：发\n理由：三点都对得上\n改稿轮次：2')).toEqual({ verdict: '发', reason: '三点都对得上', rounds: '2' })
  })

  it('⑥ 结论写了三值之外 → 当没写（不猜）', () => {
    expect(parseReviewOf('结论：看看再说\n理由：不确定')).toEqual({ reason: '不确定' })
  })

  it('⑦ 没按项写 → 空对象', () => {
    expect(parseReviewOf('收到。我先按 publish-review 逐条审核这篇稿子。')).toEqual({})
  })
})
