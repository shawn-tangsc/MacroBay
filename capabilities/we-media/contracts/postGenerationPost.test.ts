import { describe, expect, it } from 'vitest'

import { finalReviewTitleOf, postBodyOfStep, postOf, postTitleOf, splitPostOf, titleOfReviewStep } from './postGenerationPost'

/**
 * 标题流程（用户 2026-12-13 定）：正文写完，**单独**起一句标题；标题挂在审稿那一棒。
 * 这里钉住切法：标题从审稿原文的「标题：」行取（不要求行首），正文只取青鳞【正文】包住的那份。
 */
describe('生成帖子：标题与正文分开切', () => {
  it('标题行在审稿原文里，不要求行首', () => {
    expect(titleOfReviewStep('结论：发。标题：算力新高不是利好，是成本线在抬')).toBe('算力新高不是利好，是成本线在抬')
    expect(titleOfReviewStep('结论：发\n标题：稳定币不是避险')).toBe('稳定币不是避险')
    expect(titleOfReviewStep('结论：发\n理由：三点齐')).toBe('')
  })

  it('postOf：标题取审稿、正文取青鳞；正文残留同一行标题要删掉，不许重复', () => {
    const review = '结论：发\n标题：算力新高不是利好，是成本线在抬'
    const withResidual = '【正文】\n算力新高不是利好，是成本线在抬\n\n第一段。\n\n第二段。\n\n【回执】\n…'
    expect(postOf(withResidual, review)).toEqual({
      title: '算力新高不是利好，是成本线在抬',
      body: '第一段。\n\n第二段。'
    })
    const clean = '【正文】\n第一段。\n\n第二段。\n\n【回执】\n…'
    expect(postOf(clean, review)).toEqual({
      title: '算力新高不是利好，是成本线在抬',
      body: '第一段。\n\n第二段。'
    })
  })

  it('审稿没给标题：退回旧切法（正文第一行当标题）', () => {
    expect(postOf('标题行\n\n正文。', '结论：发')).toEqual({ title: '标题行', body: '正文。' })
    // 首行是整句（以句末标点收尾）就不当标题，整条留在正文里。
    expect(postOf('第一段。\n\n第二段。', '结论：发')).toEqual({ title: '', body: '第一段。\n\n第二段。' })
    expect(splitPostOf('标题行\n\n正文。').body).toBe('正文。')
  })
})

describe('正文切干净（2026-12-14 真机：推送里混进改稿注与交接句）', () => {
  it('没有【回执】时，在「已交：」「改动说明：」这类交付附注行前截断', () => {
    const raw = [
      '【正文】',
      '麻了，12 月 8 日开曼群岛法院暂停了 BitMart 母公司的董事会权力。',
      '',
      '第二段正文。',
      '改动说明：身份句并进第 1 段末尾，其余未动。',
      '已交：墨鳞 · 观点评论 改过的【正文】，请 巳蛇 · 新闻编辑部 再审正文。'
    ].join('\n')
    const body = postBodyOfStep(raw)
    expect(body).toBe('麻了，12 月 8 日开曼群岛法院暂停了 BitMart 母公司的董事会权力。\n\n第二段正文。')
    expect(body).not.toContain('改动说明')
    expect(body).not.toContain('已交')
  })

  it('正文开头整行的改稿括注去掉；正文中间的正常括号保留', () => {
    const raw = [
      '【正文】',
      '（已按审正文意见改两处，重交本单记录）',
      '',
      '麻了，12 月 8 日法院暂停了董事会权力（清算人已接手）。'
    ].join('\n')
    const body = postBodyOfStep(raw)
    expect(body.startsWith('（已按')).toBe(false)
    expect(body).toBe('麻了，12 月 8 日法院暂停了董事会权力（清算人已接手）。')
  })

  it('正常正文不动（没有附注行时逐字保留）', () => {
    const raw = '【正文】\n第一段。\n\n第二段：已交稿这件事我们做到了。'
    expect(postBodyOfStep(raw)).toBe('第一段。\n\n第二段：已交稿这件事我们做到了。')
  })
})

describe('标题：真机三种写法（2026-12-14 复核四笔时补的）', () => {
  it('【标题】单独一行、成品另起一行 → 取下一行那句（不是空、不是候选块）', () => {
    expect(titleOfReviewStep('【标题】\n离谱！A7 的 104 亿美元 USDT，该怕的不是币价')).toBe('离谱！A7 的 104 亿美元 USDT，该怕的不是币价')
    // 下一行是候选行时不许当标题：那是候选表，不是成品。
    expect(titleOfReviewStep('【标题】\n候选1：完了，20.2 亿回购')).toBe('完了，20.2 亿回购')
  })

  it('「审标题：」不是「标题：」：审稿那一棒的开头不许被当成标题原文', () => {
    expect(titleOfReviewStep('【审标题】\n结论：过\n\n本单完成：离谱！A7 的 104 亿美元 USDT，该怕的不是币价，已交稿。')).toBe('')
    expect(titleOfReviewStep('审标题：过，选候选 2「防了半天设备，2.82 亿丢在「官方」两个字上」')).toBe('')
  })

  it('A107 终审原文只认明确标注「最终标题：…」；「标题：<原题>（…）→ 过」是评语不是成品标题', () => {
    expect(finalReviewTitleOf('结论：过\n\n标题：ETH 多头平仓离场，强平带 1465.2–1565 距现价只有 0.12%（38 字符）→ 过。是成品标题；与正文同一件事；未编造主体、日期、原因。')).toBeUndefined()
    expect(finalReviewTitleOf('结论：过\n最终标题：终审明确标注的成品标题')).toBe('终审明确标注的成品标题')
    expect(finalReviewTitleOf('最终标题：收到，这一棒交【标题】：我会先按正文拟出三个候选。')).toBeUndefined()
  })

  it('「我选的是候选2」这种写法也要认（写的是候选号、还带加粗）', () => {
    const step = '候选1：卧槽，一句话就没了 2.82 亿美元\n候选2：防了半天设备，2.82 亿丢在「官方」两个字上\n我选的是**候选2**。'
    expect(postOf(step, '').title).toBe('防了半天设备，2.82 亿丢在「官方」两个字上')
  })

  it('审稿改了标题（写手自选候选1、巳蛇第 2 轮选候选3）→ 以审稿为准（2026-12-14 Trezor 真机单）', () => {
    const draft = [
      '三条标题候选：',
      '',
      '候选1：完犊子了，2.82 亿被一句「我是官方」骗走',
      '候选2：2.82 亿美元血本无归，只追回 70 万',
      '候选3：服了，骗子顶个「官方」就卷走 2.82 亿',
      '我选**候选1**。'
    ].join('\n')
    const review = '审标题（第 2 轮）：过，选候选 3「服了，骗子顶个「官方」就卷走 2.82 亿」。\n\n淘汰理由：候选 1 的一句「我是官方」是我们替骗子编的台词。'
    expect(postOf(draft, review).title).toBe('服了，骗子顶个「官方」就卷走 2.82 亿')
  })

  it('审稿里点了候选号 → 压过草稿的「候选 1 兜底」（候选在草稿、选择在审稿）', () => {
    const draft = '候选1：卧槽，一句话就没了 2.82 亿美元\n候选2：防了半天设备，2.82 亿丢在「官方」两个字上'
    expect(postOf(draft, '审标题：过，选候选 2').title).toBe('防了半天设备，2.82 亿丢在「官方」两个字上')
  })
})

describe('§9.47.1 标题结构判定与 8 棒正文截断', () => {
  it('评审结论形状不当标题：过（成品标题…）/ → 过 / 字符数注记；正常成品标题照收', () => {
    expect(postTitleOf('过（成品标题，与正文同一件事，数字与正文一致）')).toBeUndefined()
    expect(postTitleOf('ETH 多头平仓离场，强平带 1465.2–1565 距现价只有 0.12%（38 字符）→ 过。是成品标题；与正文同一件事')).toBeUndefined()
    expect(postTitleOf('结论：过')).toBeUndefined()
    expect(postTitleOf('ETH 多头平仓离场，强平带 1465.2–1565 距现价只有 0.12%')).toBe('ETH 多头平仓离场，强平带 1465.2–1565 距现价只有 0.12%')
    expect(postTitleOf('通过这项法案的人该付什么代价')).toBe('通过这项法案的人该付什么代价')
  })

  it('8 棒正文棒同时带【标题】【正文】【回执】：正文在【标题】或【回执】处截断，标题行不进正文', () => {
    expect(postBodyOfStep('【标题】成品标题\n【正文】\n第一段。\n\n第二段。\n【回执】\n爆点：x')).toBe('第一段。\n\n第二段。')
    expect(postBodyOfStep('第一段。\n\n第二段。\n【标题】成品标题')).toBe('第一段。\n\n第二段。')
  })
})

describe('标题三级回落（用户 2026-12-14：【标题】行 → 选定：行 → 候选 1）', () => {
  it('①【标题】行优先：三候选里那一行是唯一成品的标题', () => {
    const step = '【标题】惊了：20.2 亿回购优先股，买币只 3.783 亿\n候选1（惊）：完了，20.2 亿回购\n情绪：惊｜词：完了\n候选2（悟）：都以为在加仓\n选定：候选1'
    expect(postOf(step, '').title).toBe('惊了：20.2 亿回购优先股，买币只 3.783 亿')
  })

  it('②没有【标题】行时按「选定：候选N」取那一条的句子', () => {
    const step = '候选1（惊）：完了，20.2 亿回购\n候选2（悟）：都以为在加仓\n选定：候选2'
    expect(postOf(step, '').title).toBe('都以为在加仓')
  })

  it('③两样都没有时取候选 1 的句子（不把三候选整块当标题）', () => {
    const step = '候选1（惊）：完了，20.2 亿回购\n候选2（悟）：都以为在加仓'
    expect(postOf(step, '').title).toBe('完了，20.2 亿回购')
  })

  it('④写手把【标题】当小标题、【标题】下另起候选行、「选：候选1」写候选号（2026-12-14 真机）', () => {
    const step = [
      '【标题】',
      '候选1：离谱！A7 的 104 亿美元 USDT，该怕的不是币价',
      '（情绪：惊｜词：离谱）',
      '候选2：注意！A7 的 104 亿美元 USDT，冻钱包只是开头',
      '（情绪：急｜词：注意）',
      '候选3：醒醒吧，换家平台也一样——A7 的 104 亿美元走 USDT',
      '（情绪：悟｜词：醒醒吧）',
      '选：候选1｜104 亿美元的体量＋「该怕的不是币价」的反常识反差压在一句里',
      '已交：标题（三候选＋自选1条），请 巳蛇 · 新闻编辑部 审标题。'
    ].join('\n')
    expect(postOf(step, '').title).toBe('离谱！A7 的 104 亿美元 USDT，该怕的不是币价')
  })
})

describe('§9.31 交接/计划话不算标题交付', () => {
  it('§9.35/#83 postTitleOf 拒收通用占位标签（标题候选/标题/候选），不误伤含这些字的成品标题', () => {
    for (const placeholder of ['标题候选', '标题', '候选', '标题：', '候选：', '标题候选1', '候选 2', '标题 3']) {
      expect(postTitleOf(placeholder), placeholder).toBeUndefined()
    }
    expect(postTitleOf('标题里的钱去哪了')).toBe('标题里的钱去哪了')
    expect(postTitleOf('候选名单里没有它')).toBe('候选名单里没有它')
    expect(postTitleOf('卧槽，BTC 堆新空、ETH 进新多，两条腿对着干')).toBe('卧槽，BTC 堆新空、ETH 进新多，两条腿对着干')
  })

  it('postTitleOf 拒收 12:08 真机计划话与常见交接/计划句式，有效成品标题照常通过', () => {
    expect(postTitleOf('收到，这一棒交【标题】：我会先按正文拟出三个候选，核对每个候选的汉字数，再选出最终两条标题。')).toBeUndefined()
    expect(postTitleOf('收到，这一棒交【标题】')).toBeUndefined()
    expect(postTitleOf('我会先拟出三个候选，再选出最终标题')).toBeUndefined()
    expect(postTitleOf('这一棒交【标题】：马上交')).toBeUndefined()
    expect(postTitleOf('已经交进记录：三条候选都放好了')).toBeUndefined()
    expect(postTitleOf('算力新高不是利好，是成本线在抬')).toBe('算力新高不是利好，是成本线在抬')
  })

  it('titleOfReviewStep 不把计划话当标题，有效【标题】行照常取', () => {
    expect(titleOfReviewStep('收到，这一棒交【标题】：我会先按正文拟出三个候选，核对每个候选的汉字数，再选出最终两条标题。')).toBe('')
    expect(titleOfReviewStep('【标题】算力新高不是利好，是成本线在抬')).toBe('算力新高不是利好，是成本线在抬')
  })
})
