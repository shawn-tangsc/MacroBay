import { describe, expect, it } from 'vitest'

import {
  PREP_ITEM_NAMES,
  initialVerdictOf,
  parsePrepOf,
  parseReviewOf,
  prepMissingOf,
  prepRecordOf,
  recheckVerdictOf,
  refusalReasonOf
} from './postGenerationItems'

/**
 * 按项收的解析守卫（2026-12-13 真机「这个一个都没抓到」后定）：
 * 1. 只按行首项名匹配；一整段话 → 全部 undefined（不许猜）；
 * 2. 只交了几项 → 只有那几项有值，其余键不出现（详情画「未记录」）；
 * 3. 多行值按缩进并入同一项，不被拆散；
 * 4. 审稿结论只认「发 / 不发 / 不继续」，别的写法不收。
 */
describe('开工前：按项解析', () => {
  it('① 15 项逐行交 → 全部收齐（含新增的痛点/痒点/爽点）', () => {
    const text = [
      '素材：日本圣诞预算调查',
      '问题：这张单子对持币的人意味着什么',
      '受众与标的：宏观交易者 / BTC',
      '传导：CPI → 利率预期 → 美元',
      '关键读数：18,050 日元（含参与成本：费率 0.3%）',
      '论证：没有可交易标的',
      '简报：一页纸说清',
      '逻辑大纲：① 判断 ② 数据 ③ 换算 ④ 行动 ⑤ 成本 ⑥ 情绪',
      '钱怎么办：窗口 12/18 后；触发 114 跌破；不满足就不动',
      '身份：持仓读者',
      '心情：观望',
      '体裁：观点评论',
      '痛点：怕 CPI 一出就被追保证金',
      '痒点：看到别人提前减仓的那一下',
      '爽点：一句话说清该不该动'
    ].join('\n')
    const prep = parsePrepOf(text)
    expect(Object.keys(prep).sort()).toEqual([...PREP_ITEM_NAMES].sort())
    expect(prep['素材']).toBe('日本圣诞预算调查')
    expect(prep['痛点']).toBe('怕 CPI 一出就被追保证金')
    expect(prep['爽点']).toBe('一句话说清该不该动')
  })

  it('①b 新增三项必填（缺任一项算缺；心情仍允许空）', () => {
    expect(prepMissingOf(parsePrepOf('素材：A\n体裁：观点评论\n痛点：p'))).toEqual(expect.arrayContaining(['痒点', '爽点']))
    expect(prepMissingOf(parsePrepOf('素材：A\n痛点：p\n痒点：y\n爽点：s'))).not.toContain('痛点')
    expect(prepMissingOf(parsePrepOf('素材：A'))).not.toContain('心情')
  })

  it('② 只交 3 项 → 只有 3 个键', () => {
    const prep = parsePrepOf('素材：标题\n受众与标的：宏观\n心情：观望')
    expect(Object.keys(prep).sort()).toEqual(['受众与标的', '心情', '素材'].sort())
  })

  it('③ 一整段话没有项名 → 一个都不收（不猜）', () => {
    expect(parsePrepOf('我先按 publish-angle 判这条值不值得写。素材是日本的圣诞预算。')).toEqual({})
  })

  it('③b 第 12 项叫「体裁」；老单写的「版面」按别名仍收（历史行不改写、UI 不另写映射）', () => {
    const canonical = parsePrepOf('素材：A\n体裁：观点评论')
    expect(canonical['体裁']).toBe('观点评论')
    const legacy = parsePrepOf('素材：A\n版面：快讯')
    expect(legacy['体裁']).toBe('快讯')
    expect(legacy).not.toHaveProperty('版面')
  })

  it('④ 多行值按缩进并入同一项，不拆散', () => {
    const prep = parsePrepOf('关键读数：18,050 日元\n  112 美元\n  同比 9.9%\n素材：X')
    expect(prep['关键读数']).toBe('18,050 日元\n112 美元\n同比 9.9%')
    expect(prep['素材']).toBe('X')
  })

  it('④b 整张卡写成一行、项之间用「｜」分隔（2026-12-14 真机）→ 逐项收齐，不丢不串', () => {
    const card = '开工卡：素材：CoinDesk 报道｜问题：先卡哪一头｜受众与标的：USDT 持有人 / USDT｜传导：冻结 → 出入金审核｜关键读数：6/169 个钱包被冻｜论证：① 原文有 ② 原文有｜简报：通道收紧｜钱怎么办：不碰俄相关地址的不动｜身份：常走大额 USDT 出入金的人｜心情：惊（主）＋急（次）｜体裁：观点评论｜痛点：钱卡在交易所｜痒点：别人先跑了｜爽点：一句话知道该不该动'
    const prep = parsePrepOf(card)
    expect(prep['素材']).toBe('CoinDesk 报道')
    expect(prep['问题']).toBe('先卡哪一头')
    expect(prep['关键读数']).toBe('6/169 个钱包被冻')
    expect(prep['身份']).toBe('常走大额 USDT 出入金的人')
    expect(prep['体裁']).toBe('观点评论')
    expect(prep['痛点']).toBe('钱卡在交易所')
  })

  it('④c 旧卡没有痛点/痒点/爽点 → 三键为 null（键全在，详情画未记录）', () => {
    const record = prepRecordOf('素材：A\n体裁：观点评论')
    expect(record['痛点']).toBeNull()
    expect(record['痒点']).toBeNull()
    expect(record['爽点']).toBeNull()
  })
})

describe('产物：按项解析', () => {
  it('⑤ 结论/理由/改稿轮次 → 三项齐', () => {
    expect(parseReviewOf('结论：发\n理由：三点都对得上\n改稿轮次：2')).toEqual({ verdict: '发', reason: '三点都对得上', rounds: 2 })
  })

  it('⑤b 轮次认「轮次」与「改稿轮次」，并把「第 3 轮」收成整数 3；纯数字直接用', () => {
    expect(parseReviewOf('结论：不过\n理由：改两处\n轮次：第 3 轮')).toMatchObject({ rounds: 3 })
    expect(parseReviewOf('结论：不过\n轮次：2')).toMatchObject({ rounds: 2 })
    // 没有数字就不收（不猜、不截一半）。
    expect(parseReviewOf('结论：不过\n轮次：第几轮来着')).not.toHaveProperty('rounds')
  })

  it('⑤c 审正文/审标题写「过」「过（第 2 次审）」也认（2026-12-14 真机：详情画了「这一单没记」）', () => {
    // 真机原文：审正文那一棒。
    expect(parseReviewOf('【审正文】\n结论：过（第 2 次审）\n\n改后第 1 段已按意见并进段末。'))
      .toMatchObject({ verdict: '过' })
    // 审标题那一棒。
    expect(parseReviewOf('【审标题】\n结论：过\n\n候选1 有事件也有情绪。')).toMatchObject({ verdict: '过' })
    // 打回类照旧能认，后面跟冒号继续说也认。
    expect(parseReviewOf('结论：不过：改三处')).toMatchObject({ verdict: '不过' })
    expect(parseReviewOf('结论：打回，重写第一段')).toMatchObject({ verdict: '打回' })
    // 认不出仍是「没写」，不猜。
    expect(parseReviewOf('结论：再看看')).toEqual({})
  })

  it('⑤d 单行「结论：过 理由：…」也认（2026-12-15 真机：巳蛇把结论与理由写成一行，判不出）', () => {
    // 真机原文（04:47:12 那单，05:06 审正文）。
    expect(parseReviewOf('【审正文】 结论：过 理由：正文只加了 3 处表情：😤 加在开头「扣一笔没有上限的钱！」之后'))
      .toMatchObject({ verdict: '过', reason: '正文只加了 3 处表情：😤 加在开头「扣一笔没有上限的钱！」之后' })
    // 打回类单行照旧认，后面跟理由也认。
    expect(parseReviewOf('【审正文】 结论：不过 理由：第二段的数字对不上原文')).toMatchObject({ verdict: '不过' })
    // 句尾句号不影响。
    expect(parseReviewOf('【审正文】 结论：过。')).toMatchObject({ verdict: '过' })
    // 「过程太长」这种句子不能被「过」抢走（打头那个词才算，且后面要接分隔）。
    expect(parseReviewOf('结论：过程太长，重写')).toEqual({})
  })

  it('⑥ 结论写了词表之外 → 当没写（不猜）', () => {
    expect(parseReviewOf('结论：看看再说\n理由：不确定')).toEqual({ reason: '不确定' })
  })

  it('⑦ 没按项写 → 空对象', () => {
    expect(parseReviewOf('收到。我先按 publish-review 逐条审核这篇稿子。')).toEqual({})
  })
})

describe('初判 / 复核 / 开工卡关键项（2026-12-13 九步流程）', () => {
  it('初判只认「能 / 不能 / 不写」开头，写别的算没判', () => {
    expect(initialVerdictOf('初判：能，素材有可核的数')).toBe('ok')
    expect(initialVerdictOf('能出：素材够')).toBe('ok')
    expect(initialVerdictOf('初判：不能，素材没有原文')).toBe('refused')
    expect(initialVerdictOf('不写：这条没有可交易标的')).toBe('refused')
    expect(initialVerdictOf('我先看看素材')).toBe('unknown')
  })

  it('不写的原因原样带回，不编', () => {
    expect(refusalReasonOf('初判：不能，素材没有原文')).toBe('不能，素材没有原文')
    expect(refusalReasonOf('不写')).toBe('不写')
  })

  it('复核只认「过 / 不过」开头；改第几项也算不过', () => {
    expect(recheckVerdictOf('复核：过')).toBe('pass')
    expect(recheckVerdictOf('复核：不过：改第 4 项，读数没有参与成本')).toBe('reject')
    expect(recheckVerdictOf('复核：改第 2 段')).toBe('reject')
    expect(recheckVerdictOf('看过了')).toBe('unknown')
    expect(recheckVerdictOf('审卡已过')).toBe('pass')
    expect(recheckVerdictOf('审卡已过。')).toBe('pass')
    expect(recheckVerdictOf('审卡还不过')).toBe('reject')
  })

  it('开工卡 12 键全在：没交的 null；关键项缺列出、心情不算缺', () => {
    const prep = prepRecordOf('素材：X\n问题：Y\n心情：观望')
    expect(Object.keys(prep)).toEqual([...PREP_ITEM_NAMES])
    expect(prep['体裁']).toBeNull()
    expect(prep['心情']).toBe('观望')
    const missing = prepMissingOf(prep)
    expect(missing).not.toContain('素材')
    expect(missing).not.toContain('心情')
    expect(missing).toContain('体裁')
    expect(missing).toContain('逻辑大纲')
  })

  it('关键项写「读不到：原因」算有结论；写「缺」「待定」算缺', () => {
    const prep = prepRecordOf('素材：读不到：新闻库没有这条\n问题：缺\n受众与标的：待定')
    expect(prepMissingOf(prep)).not.toContain('素材')
    expect(prepMissingOf(prep)).toContain('问题')
    expect(prepMissingOf(prep)).toContain('受众与标的')
  })
})


describe('开工卡多行编号续行（§9.23）', () => {
  it('「论证：」后换行 ①②③ 不缩进也并入论证，不误判缺项；无关散句不吞', () => {
    const card = '素材：BTC\n论证：\n① 成本抬升压制抛压\n② 抛压来自矿工成本线\n③ 价格还没反映\n简报：一页纸'
    const prep = parsePrepOf(card)
    expect(prep['论证']).toContain('① 成本抬升压制抛压')
    expect(prep['论证']).toContain('② 抛压来自矿工成本线')
    expect(prep['论证']).toContain('③ 价格还没反映')
    expect(prepMissingOf(prep)).not.toContain('论证')
    const stray = parsePrepOf('论证：成本抬升\n这是一句无关闲聊')
    expect(stray['论证']).toBe('成本抬升')
  })
})
