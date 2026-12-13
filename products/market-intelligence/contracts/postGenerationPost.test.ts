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
