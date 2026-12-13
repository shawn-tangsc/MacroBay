import { describe, expect, it } from 'vitest'

import {
  GROUP_CONCLUSION_MAX_CHARS, findUnverifiedHandovers, parseCardItems, normalizeReceiptLines, outlineQuestion, parseOutline, parseCardOk, parseChat, parseFetchedDraft,
  parseGroupConclusion, parseGroupState, parsePassOk, parsePublishFailure, parsePublished,
  publishPollQuestion
} from './postWorkflowPrompts'

/**
 * 群里回执的解析（2026-12-12）。
 *
 * 一笔两件事：`<结论>` 只用来告诉用户群里发生了什么（驳回／终止／完成），**不参与发不发**——
 * 发不发仍只看 `<稿>`；结论拿不到就是 undefined，通知里写「结论未交」。
 */
describe('群内回执解析', () => {
  it('结论：驳回／终止／完成都认，正文按原文给', () => {
    expect(parseGroupConclusion('……\n<结论>驳回：素材里没有 NVDA 的价格读数</结论>\n没有稿'))
      .toBe('驳回：素材里没有 NVDA 的价格读数')
    expect(parseGroupConclusion('<结论>终止：素材是两条新闻混在一起</结论>')).toBe('终止：素材是两条新闻混在一起')
    expect(parseGroupConclusion('<结论>完成</结论>\n<稿>\n标题\n正文\n</稿>')).toBe('完成')
  })

  it('结论：没有标记、空块、半个标记都是 undefined（通知写「结论未交」）', () => {
    expect(parseGroupConclusion('没有稿')).toBeUndefined()
    expect(parseGroupConclusion('<结论>   </结论>')).toBeUndefined()
    expect(parseGroupConclusion('<结论>驳回：没有另一半')).toBeUndefined()
  })

  it('结论超过 200 字截断；结论不影响取稿——两件事各判各的', () => {
    const long = `驳回：${'理由'.repeat(400)}`
    const parsed = parseGroupConclusion(`<结论>${long}</结论>`)!
    expect(parsed.length).toBe(GROUP_CONCLUSION_MAX_CHARS)
    // 只有结论、没有 <稿>：结论拿得到，稿仍是没取到。
    expect(parseFetchedDraft('<结论>驳回：没有读数</结论>')).toBeUndefined()
    // 有稿没结论：稿照取，结论 undefined。
    const draft = '<稿>\n标题\n正文第一段说的是这件事到底怎么发生、影响谁的钱，读者读完知道自己该等还是该动。\n'
      + '正文第二段接着说条件与风险，给出一条可核的读数与时点，最后把话交回读者手里。\n</稿>'
    expect(parseFetchedDraft(draft)).toContain('正文第一段')
    expect(parseGroupConclusion(draft)).toBeUndefined()
  })

  it('CHAT：只收「发言人 · 摘要」行，按顺序；「（无）」就是没有新增', () => {
    const text = ['WAIT', 'CHAT:', '青鳞 · 三处已改，第一段删了', '巳蛇 · 过，已发出', '', 'STATE: 青鳞=done'].join('\n')
    expect(parseChat(text)).toEqual(['青鳞 · 三处已改，第一段删了', '巳蛇 · 过，已发出'])
    expect(parseChat('WAIT\nCHAT:（无）')).toEqual([])
    expect(parseChat('WAIT\nCHAT:\n这一行没有分隔符')).toEqual([])
  })

  it('2026-12-13：带固定前缀的交付行整行读，其它行仍只留 50 字', () => {
    const card = `开工卡：素材：某条新闻｜来源｜原文一段来回来回的正文。问题：这件事对读者有什么用？受众：持币者｜BTC。传导：二阶｜依据。读数：BTC 回报 3.2% 1h 币安 01:00。观点：先等。论证：① 一句｜依据。钱怎么办：先别动。身份：我长期看这条线。心情：读者：急／笔者：稳／依据：跌。版面：深度`
    const text = ['WAIT', 'CHAT:', `巳蛇 · 新闻编辑部 · ${card}`, `白鳞 · ${'很长的候选理由'.repeat(20)}`, '', 'STATE: 巳蛇=done'].join('\n')
    const said = parseChat(text)
    // 交付行整行都在（不截断），并且解析侧能直接拿到 11 项。
    expect(said[0]).toContain('钱怎么办：先别动')
    expect(said[0]).toContain('版面：深度')
    // 其它行照旧：50 字。
    expect(said[1]!.length).toBe('白鳞 · '.length + 50)
  })

  it('STATE 仍是四态闭集，拿不准归一 pending（不受结论影响）', () => {
    const state = parseGroupState('STATE: 白鳞=done|巳蛇=乱写|墨鳞=pending')
    expect(state.members.map((entry) => entry.status)).toEqual(['done', 'pending', 'pending'])
  })
})

describe('真机审稿那条（2026-12-13：一行写完、步名是「开头／转折」）', () => {
  const line = '结论：过 | 大纲：1 开头：5.21% / 31.4 亿美元是累计存量，24 小时只再烧 21,800 枚 | 2 事实：累计 52.05 百万枚、5.21% 最大供应量 | 3 转折：读者以为供应被砍掉 5.21%，其实是累计口径的旧账 | 4 观点：不是加仓理由 | 5 预判：盯日均销毁量 | 6 钩子：拿旧账当加仓理由，还是等销毁跳档 | 三拍：落=1 断=3 收=6 | 五段：标题／事实／观点／预判／钩子 | 轮次：第 3 轮'
  const parsed = parseOutline(line)

  it('一行内的竖线先拆开：六步按「序号＋短名」认，步名原样保留', () => {
    expect(parsed.chainSteps).not.toBeNull()
    expect(parsed.chainSteps!.map((step) => step.step)).toEqual(['开头', '事实', '转折', '观点', '预判', '钩子'])
    expect(parsed.chainSteps![2]!.text).toContain('读者以为')
  })

  it('三拍／五段／轮次同样从这一行里拆出来（五段只给段名就不编偏移）', () => {
    expect(parsed.beats).toEqual({ luo: 1, duan: 3, shou: 6 })
    expect(parsed.segmentNames).toEqual(['标题', '事实', '观点', '预判', '钩子'])
    expect(parsed.segments).toBeNull()
    expect(parsed.round).toBe(3)
  })
})

describe('回执挤成一行（2026-12-12 真机：PASS:ok PUBLISHFAIL:… <结论>… STATE:… CHAT:… 全在一行）', () => {
  const mergedLine = 'PASS:ok PUBLISHFAIL:publish_channel_post 回 invalid-input，本单开场未带一次性 orderPass <结论>定稿已过审，发布失败：缺本单 orderPass</结论> STATE: 白鳞=done|巳蛇=done|青鳞=done CHAT: 巳蛇 · 新闻编辑部 · 判过，七条都逐条过'

  it('正确分行：各项都解析到', () => {
    const text = [
      'PASS:ok', 'PUBLISHFAIL:invalid-input', '<结论>定稿已过审，发布失败</结论>',
      'STATE: 白鳞=done|巳蛇=done', 'CHAT:', '巳蛇 · 逐条过完了'
    ].join('\n')
    expect(parsePassOk(text)).toBe(true)
    expect(parsePublishFailure(text)).toBe('invalid-input')
    expect(parseGroupConclusion(text)).toBe('定稿已过审，发布失败')
    expect(parseGroupState(text).members).toHaveLength(2)
    expect(parseChat(text)).toEqual(['巳蛇 · 逐条过完了'])
  })

  it('挤成一行：仍然各项都取到，并标出 merged', () => {
    const receipt = normalizeReceiptLines(mergedLine)
    expect(receipt.merged).toBe(true)
    expect(parsePassOk(receipt.text)).toBe(true)
    expect(parsePublishFailure(receipt.text)).toContain('invalid-input')
    expect(parseGroupConclusion(receipt.text)).toBe('定稿已过审，发布失败：缺本单 orderPass')
    expect(parseGroupState(receipt.text).members.length).toBeGreaterThan(0)
    expect(parseChat(receipt.text).length).toBeGreaterThan(0)
    expect(parsePublished(receipt.text)).toBe(false)
  })

  it('结论不成对：不算有结论（记 conclusion-unpaired 由调用方做）', () => {
    expect(parseGroupConclusion('<结论>只开没关')).toBeUndefined()
    expect(parseCardOk('CARD:ok')).toBe(true)
  })
})

describe('管理员是泵（2026-12-12 真机：只在开场派了一次，链子停住）', () => {
  it('每轮巡检都用 delegate_work 派下一棒，不是 @、不是等', () => {
    const question = publishPollQuestion('发稿·x 09:30', 0)
    // 下一棒点名到具体角色：管理员派活时不用猜（2026-12-12：巳蛇答完就停，没人叫白鳞）。
    expect(question).toContain('候选=白鳞 · 选题')
    expect(question).toContain('写正文=青鳞／墨鳞／金鳞')
    expect(question).toContain('如果下一棒的人还没动')
    expect(question).toContain('用 delegate_work 把这一棒派给他')
    // 2026-12-12 真机：产物是本人发的，交接那句是小道童代发。现在交接也归本人，管理员只发【开工】。
    expect(question).toContain('不许出现「已交」')
    expect(question).toContain('不许复述上一位交了什么')
    expect(question).toContain('只能由交出东西的那个人自己说')
    expect(question).toContain('【开工】')
    expect(question).toContain('同一棒不重发')
    expect(question).toContain('一轮只派一个人')
    expect(question).toContain('同一个人 3 分钟内不重复派')
    expect(question).toContain('开场后的第一派（巳蛇初判）已经做过')
    expect(question).toContain('**如果他已经动了／正在做** → 什么都不要做')
    // 旧口径（只有停 5 轮才 @ 一个人）必须消失。
    expect(question).not.toContain('现在 @ 最后该动的那个人')
    expect(question).not.toContain('正常推进中：不要 @ 任何人')
  })

  it('说「已交」必须带首句引用：没引用那一行记 unverified-handover（2026-12-12 管理员编进度）', () => {
    const question = publishPollQuestion('发稿·x 09:30', 0)
    expect(question).toContain('没有「…」引用就不许说已交')
    expect(question).toContain('不许替它总结')
    // 有引用 = 有交付；没有引用 = 只是说了一句顺利的话。
    expect(findUnverifiedHandovers(['已交：白鳞三个候选'])).toHaveLength(1)
    expect(findUnverifiedHandovers(['已交：白鳞 的 候选，首句「这一期没有方向」，请 巳蛇 选'])).toHaveLength(0)
    expect(findUnverifiedHandovers(['收到，待命', '开始写正文'])).toHaveLength(0)
  })

  it('大纲解析：六步齐才给数组，缺一步整项 null；三拍/五段各自解析', () => {
    const ok = '大纲：\n1 立卡：宕机卡住本该进场的钱\n2 事实：87,040／净流出 4,180 枚\n3 断：读者以为恐慌砸盘，其实是钱被卡在门外\n4 观点：低位加空\n5 预判：守不住 86,400 作废\n6 钩子：等多空比 0.7\n三拍：落=1 断=3 收=6\n五段：标题[0,22] 事实[23,140] 观点[141,214] 预判[215,265] 钩子[266,300]'
    const parsed = parseOutline(ok)
    expect(parsed.chainSteps).toHaveLength(6)
    expect(parsed.chainSteps![2]!.text).toContain('读者以为')
    expect(parsed.beats).toEqual({ luo: 1, duan: 3, shou: 6 })
    expect(parsed.segments!['事实']).toEqual([23, 140])
    // 缺一步 → 整项 null（键由写入侧照写，不替它编）
    const short = '大纲：\n1 立卡：x\n2 事实：y\n3 断：z\n4 观点：w\n5 预判：v'
    expect(parseOutline(short).chainSteps).toBeNull()
    // 「缺」也不许当内容
    expect(parseOutline('大纲：\n1 立卡：缺\n三拍：落=1').chainSteps).toBeNull()
    expect(parseOutline('大纲：\n1 立卡：缺\n三拍：落=1').beats).toBeNull()
    expect(outlineQuestion()).toContain('大纲：')
    expect(outlineQuestion()).toContain('读者以为是 A，其实是 B')
  })

  it('开工卡解析：一行一项，缺项 null；读数按五段式拆', () => {
    const card = parseCardItems([
      '开工卡：', '素材：渣打宕机｜CoinDesk｜正文一段', '问题：这对持币的人意味着什么',
      '受众：持币人｜BTC', '传导：has｜宕机→资金卡在门外', '读数：BTC 87,040 USD 14:18 CoinDesk',
      '钱怎么办：不加仓，等多空比 0.7', '版面：deep'
    ].join('\n'))
    expect(card.material!.title).toBe('渣打宕机')
    expect(card.audience).toEqual({ circle: '持币人', ticker: 'BTC' })
    expect(card.conduction!.kind).toBe('has')
    expect(card.readings![0]).toEqual({ metric: 'BTC', value: '87,040', unit: 'USD', at: '14:18', source: 'CoinDesk' })
    expect(card.moneyAnswer).toContain('不加仓')
    // 缺项 null，不替它编
    expect(parseCardItems('开工卡：\n问题：缺').question).toBeNull()
  })

  it('带轮次：第 N 轮巡检，方便判断「3 分钟内不重复派」', () => {
    expect(publishPollQuestion('发稿·x 09:30', 0)).toContain('这是第 1 轮巡检')
    expect(publishPollQuestion('发稿·x 09:30', 2)).toContain('这是第 3 轮巡检')
  })
})
