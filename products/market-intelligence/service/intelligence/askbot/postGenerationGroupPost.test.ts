import { describe, expect, it } from 'vitest'

import { postFromGroupMessagesOf } from './postGenerationGroupPost'

/**
 * 兜底收口取正文的唯一判据（2026-12-14 真机：推出去的是【标题】那一棒的候选列表）。
 *
 * 群消息是唯一证据，按首行标记认步；找不到真正文就返回 undefined，不许拿别的东西凑。
 */
describe('从群消息拼成品：只认【正文】那一棒', () => {
  const titleStep = [
    '【标题】',
    '候选1：麻了，卡在 BitMart 的钱被清算人接管',
    '（情绪：无奈｜词：麻了）',
    '候选2：卧槽，BitMart 那三条赎回方案被法院叫停',
    '我选候选1。',
    '【标题】麻了，卡在 BitMart 的钱被清算人接管',
    '已交：【标题】，选定的句子「麻了，卡在 BitMart 的钱被清算人接管」，请 巳蛇 · 新闻编辑部 审标题。'
  ].join('\n')
  const draftStep = `【正文】\n卡在 BitMart 的钱已经进了清算程序，三条赎回方案被法院叫停。\n\n第二段。\n\n【回执】\n爆点：清算\n依据：①法院文件`
  const reviewStep = '【审标题】\n结论：过'

  it('取【正文】那一棒的正文、【标题】那一棒的成品句，候选与「已交」不进正文', () => {
    const post = postFromGroupMessagesOf(['开场白不是交付', titleStep, draftStep, reviewStep])
    expect(post?.title).toBe('麻了，卡在 BitMart 的钱被清算人接管')
    expect(post?.body).toContain('卡在 BitMart 的钱已经进了清算程序')
    expect(post?.body).not.toContain('候选')
    expect(post?.body).not.toContain('已交')
    expect(post?.body).not.toContain('【正文】')
    expect(post?.body).not.toContain('【回执】')
  })

  it('没有【正文】那一棒 → undefined（候选、审稿、闲聊都不许当正文）', () => {
    expect(postFromGroupMessagesOf([titleStep, reviewStep])).toBeUndefined()
    expect(postFromGroupMessagesOf(['随便聊两句', '已交：正文，请审'])).toBeUndefined()
  })

  it('正文那一棒只有标记没内容 → undefined（不推空的）', () => {
    expect(postFromGroupMessagesOf(['【正文】\n\n【回执】\n依据：x'])).toBeUndefined()
  })

  it('同一棒交过两次 → 取最后一版正文', () => {
    const newer = '【正文】\n改过之后的正文第二版，字数够长用来当正文的那种句子。'
    const post = postFromGroupMessagesOf([draftStep, titleStep, newer])
    expect(post?.body).toContain('改过之后的正文第二版')
  })

  it('审稿改了标题时以审稿为准（与生产同一条切法）', () => {
    const review = '【审标题】\n结论：过，选候选 2「第二条成品句，够长也算标题」。'
    const two = titleStep.replace('候选2：卧槽，BitMart 那三条赎回方案被法院叫停', '候选2：第二条成品句，够长也算标题')
    expect(postFromGroupMessagesOf([two, draftStep, review])?.title).toBe('第二条成品句，够长也算标题')
  })
})
