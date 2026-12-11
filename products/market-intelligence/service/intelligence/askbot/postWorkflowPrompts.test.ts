import { describe, expect, it } from 'vitest'

import {
  GROUP_CONCLUSION_MAX_CHARS, normalizeReceiptLines, parseCardOk, parseChat, parseFetchedDraft,
  parseGroupConclusion, parseGroupState, parsePassOk, parsePublishFailure, parsePublished,
  STALLED_IDLE_ROUNDS, publishPollQuestion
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

  it('STATE 仍是四态闭集，拿不准归一 pending（不受结论影响）', () => {
    const state = parseGroupState('STATE: 白鳞=done|巳蛇=乱写|墨鳞=pending')
    expect(state.members.map((entry) => entry.status)).toEqual(['done', 'pending', 'pending'])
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

describe('巡检退成兜底（2026-12-12 用户定调：完成的 bot 自己用 delegate_work 推动）', () => {
  it('正常推进：不点任何人，只读群回报', () => {
    const question = publishPollQuestion('发稿·x 09:30', 0)
    expect(question).toContain('只读群、回报，不要推人')
    expect(question).toContain('最近 10 条发言')
    expect(question).toContain('下一步归谁')
    expect(question).toContain('正常推进中：不要 @ 任何人')
    expect(question).toContain('delegate_work')
    // 正常推进时不许出现「现在就 @ 他」。
    expect(question).not.toContain('现在 @ 最后该动的那个人')
  })

  it('链子停了（连续 5 轮没有新发言）才兜底点一个人', () => {
    const idle = publishPollQuestion('发稿·x 09:30', STALLED_IDLE_ROUNDS)
    expect(idle).toContain('已经连续 5 轮没有任何新发言')
    expect(idle).toContain('现在 @ 最后该动的那个人')
    expect(idle).toContain('这一轮只 @ 一个人')
    // 差一轮就还不许点。
    const almost = publishPollQuestion('发稿·x 09:30', STALLED_IDLE_ROUNDS - 1)
    expect(almost).not.toContain('现在 @ 最后该动的那个人')
  })

  it('门限是 5 轮（60 秒一轮 ≈ 5 分钟）', () => {
    expect(STALLED_IDLE_ROUNDS).toBe(5)
  })
})
