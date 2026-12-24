import { describe, expect, it } from 'vitest'

import { stripHotInterpretationIdentityLine } from './hotInterpretationText'

const IDENTITY = '#美国401(k)新规出炉，加密投资基金能否受益？ · https://www.binance.com/zh-CN/square/hashtag/abc'
const BODY = '争的是“明年或再加息两次”是否已确定。\n它排第1、讨论417。\n\n讨论数掉到115以下就凉了。'

describe('热点解读的身份行剥离', () => {
  it('首行是「话题 · http(s) URL」时剥掉，其余段落与空行原样保留', () => {
    expect(stripHotInterpretationIdentityLine(`${IDENTITY}\n\n${BODY}`)).toBe(BODY)
    expect(stripHotInterpretationIdentityLine(`${IDENTITY}\r\n\r\n${BODY}`)).toBe(BODY)
  })

  it('没有身份行时原样返回（正文里的 URL 行不剥）', () => {
    expect(stripHotInterpretationIdentityLine(BODY)).toBe(BODY)
    expect(stripHotInterpretationIdentityLine(`第一段\n话题 · https://example.com/a`)).toBe(`第一段\n话题 · https://example.com/a`)
  })

  it('只有身份行（后面没有正文）时返回空串，交给详情按暂无解读显示', () => {
    expect(stripHotInterpretationIdentityLine(IDENTITY)).toBe('')
    expect(stripHotInterpretationIdentityLine(`${IDENTITY}\n\n`)).toBe('')
  })
})
