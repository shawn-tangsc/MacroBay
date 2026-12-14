import { describe, expect, it } from 'vitest'

import { postOf, splitPostOf, titleOfReviewStep } from './postGenerationPost'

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
