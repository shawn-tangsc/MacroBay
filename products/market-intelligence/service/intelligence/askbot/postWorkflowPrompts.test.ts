import { describe, expect, it } from 'vitest'

import {
  GROUP_CONCLUSION_MAX_CHARS, parseChat, parseFetchedDraft, parseGroupConclusion, parseGroupState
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
