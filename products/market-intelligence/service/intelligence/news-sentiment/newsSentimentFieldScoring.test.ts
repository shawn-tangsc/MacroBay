import { describe, expect, it, vi } from 'vitest'

import { createStructuredModelInvocationService, stripChatTemplateTokens } from '@platform/ai/invocation/structuredModelInvocation'
import { createDefaultProviderState } from '@platform/ai/providers/providerStore'

import { NEWS_SENTIMENT_EVENT_KINDS } from '../schema/newsSentiment'
import {
  FIELD_TOKEN_BUDGET,
  NEWS_SENTIMENT_EVENT_KIND_CRITERIA,
  estimatedTokens,
  parseDirectionAnswer,
  parseStrengthAnswer,
  parseTitleAnswer,
  scoreWithFieldQuestions,
  type FieldCall,
  type FieldQuestionMessage
} from './newsSentimentFieldScoring'

const BODY = 'A'.repeat(1500) + 'ZZZ-MARKER' + 'A'.repeat(4489) + 'B'.repeat(6000)
const TITLE = 'Fed holds rates steady as inflation cools'

function mockCall(answers: Record<string, string[]>) {
  const messages: Record<string, FieldQuestionMessage[][]> = { direction: [], strength: [], title: [] }
  const call = vi.fn(async (field: string, sent: readonly FieldQuestionMessage[], attempt: number) => {
    messages[field]!.push([...sent])
    const text = answers[field]?.[attempt] ?? ''
    return { ok: true as const, text, durationMs: 10 + attempt }
  }) as unknown as FieldCall
  return { call, messages }
}


function readyProviderState() {
  const state = createDefaultProviderState()
  const provider = state.providers[0]
  if (!provider) throw new Error('Missing default provider')
  provider.enabled = true
  provider.apiKey = 'test-key'
  provider.baseUrl = 'https://example.com/v1'
  provider.defaultChatModelId = provider.models.find((model) => model.capabilities.chat)?.id
  return state
}

const base = { title: TITLE, body: BODY, sourceName: 'binance-square-news' }

describe('三问字段流', () => {
  it('三问各回一个合规答案：拼出极性/强度/实体/事件类/译文，3 次调用', async () => {
    const { call } = mockCall({
      direction: ['bearish | BTC,ETF | exploit'],
      strength: ['4'],
      title: ['美联储维持利率不变']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result).toMatchObject({
      polarity: 'bearish', strength: 4, titleZh: '美联储维持利率不变', eventKind: 'exploit', calls: 3
    })
    expect(result.entities).toEqual([
      { name: 'BTC', kind: 'asset' },
      { name: 'ETF', kind: 'org' }
    ])
    expect(result.durations).toHaveLength(3)
    expect(result.estimatedInputTokens.direction).toBeGreaterThan(0)
    expect(result.estimatedInputTokens.strength).toBeGreaterThan(0)
    expect(result.estimatedInputTokens.title).toBeGreaterThan(0)
    expect(result.maxTokens).toEqual({ direction: 64, strength: 32, title: 100 })
  })

  it('方向带一句解释但只要闭集词唯一就接受；实体空、事件类闭集外归 other', async () => {
    const { call } = mockCall({
      direction: ['我认为是 bearish | | not-a-kind'],
      strength: ['4'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.polarity).toBe('bearish')
    expect(result.entities).toEqual([])
    expect(result.eventKind).toBe('other')
  })

  it('强度回 strong → 重试一次；第二次回 4 → 成功且共 4 次调用', async () => {
    const { call } = mockCall({
      direction: ['neutral | | other'],
      strength: ['strong', '4'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.strength).toBe(4)
    expect(result.calls).toBe(4)
  })

  it('强度两次都无效 → 整条失败并写明字段；不调用标题问', async () => {
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      strength: ['strong', 'strong'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result).toMatchObject({ ok: false, code: 'field-invalid:strength', calls: 3 })
    expect(messages.title).toHaveLength(0)
  })

  it('译文超 90 字/超原题 2 倍 → 丢弃译文，极性与强度照常返回', async () => {
    const { call } = mockCall({
      direction: ['bullish | BTC | etf-approval'],
      strength: ['5'],
      title: ['中'.repeat(91)]
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.polarity).toBe('bullish')
    expect(result.strength).toBe(5)
    expect(result.titleZh).toBeUndefined()
  })

  it('三次问法各自带正文的分寸：第 1 问带正文、第 2 问只带 1500 字、第 3 问只带标题', async () => {
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      strength: ['3'],
      title: ['译文']
    })
    await scoreWithFieldQuestions({ ...base, call })
    const userOf = (field: string, index = 0) => messages[field]![index]!.find((message) => message.role === 'user')!.content
    expect(userOf('direction')).toContain('article:')
    expect(userOf('direction')).toContain(BODY.slice(0, 100))
    // 第 2 问只带前 1500 字：BODY 第 1500 个字符之后的内容不该出现。
    expect(userOf('strength')).toContain(BODY.slice(0, 100))
    expect(userOf('strength')).not.toContain('ZZZ-MARKER')
    expect(userOf('title')).toBe(TITLE)
  })

  it('输入超预算自动截断：单问 ≤ 8k、三问合计 ≤ 20k，仍是 3 问', async () => {
    const huge = { ...base, title: 'T'.repeat(30_000), body: 'A'.repeat(60_000) }
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      strength: ['3'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...huge, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    for (const field of ['direction', 'strength', 'title'] as const) {
      const sent = messages[field]![0]!
      const tokens = sent.reduce((sum, message) => sum + estimatedTokens(message.content), 0)
      expect(tokens).toBeLessThanOrEqual(FIELD_TOKEN_BUDGET.perCall)
    }
    const total = result.estimatedInputTokens.direction + result.estimatedInputTokens.strength + result.estimatedInputTokens.title
    expect(total).toBeLessThanOrEqual(FIELD_TOKEN_BUDGET.perItem)
    expect(result.calls).toBe(3)
  })

  it('解析边界：强度 strong 无效、数字 4 有效；方向闭集外单词无效', () => {
    expect(parseStrengthAnswer('strong')).toBeUndefined()
    expect(parseStrengthAnswer('4')).toBe(4)
    expect(parseStrengthAnswer('强度 5 档')).toBeUndefined()
    expect(parseStrengthAnswer('4/5')).toBeUndefined()
    expect(parseStrengthAnswer('4分')).toBeUndefined()
    expect(parseStrengthAnswer('10')).toBeUndefined()
    expect(parseDirectionAnswer('sideways | BTC | other')).toBeUndefined()
    expect(parseDirectionAnswer('neutral | BTC | other')?.polarity).toBe('neutral')
    expect(parseTitleAnswer('“译文”')).toBe('译文')
    expect(parseTitleAnswer('   ')).toBeUndefined()
  })

  it('模板结束符剥掉之后：事件类不再被降级成 other，译文也不带脏尾巴', async () => {
    // 本机千问每条回复都带 `<|im_end|>`（2026-12-08 实测，stop 参数去不掉），剥除在平台纯文本通道。
    // 这里**走真实的 invokeText**，而不是自己先剥一遍：把平台那处剥除删掉，这条就红。
    const replies: Record<string, string> = {
      direction: 'bearish | BTC | delisting<|im_end|>',
      strength: '4<|im_end|>',
      title: '币安将下架某永续合约<|im_end|>'
    }
    const service = createStructuredModelInvocationService({
      getProviderState: async () => readyProviderState(),
      fetch: (async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as { messages: { content: string }[] }
        const asked = body.messages.map((message) => message.content).join('\n')
        const key = asked.includes('eventKind') ? 'direction' : asked.includes('integer from 1 to 5') ? 'strength' : 'title'
        return new Response(JSON.stringify({ choices: [{ message: { content: replies[key] } }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      }) as unknown as typeof fetch
    })

    const call = (async (field: string, messages: readonly FieldQuestionMessage[]) => {
      const result = await service.invokeText({ taskId: `p-${field}`, messages: [...messages] })
      // 成功族是两个分支的联合（纯文本与结构化共用返回类型），取文本要按属性判。
      if (!result.ok) return { ok: false as const, errorCode: result.errorCode, durationMs: 1 }
      if (!('text' in result)) return { ok: false as const, errorCode: 'invalid-json', durationMs: 1 }
      return { ok: true as const, text: result.text, durationMs: 1 }
    }) as unknown as FieldCall

    const result = await scoreWithFieldQuestions({ ...base, call })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    // 剥除前 `"delisting<|im_end|>"` 比不中闭集，会被静默降级成 other。
    expect(result.eventKind).toBe('delisting')
    expect(result.polarity).toBe('bearish')
    expect(result.strength).toBe(4)
    expect(result.titleZh).toBe('币安将下架某永续合约')
  })

  it('不剥除时事件类会退化成 other —— 这条钉住上面那条用例真的在测剥除', () => {
    expect(parseDirectionAnswer('bearish | BTC | delisting<|im_end|>')?.eventKind).toBe('other')
    expect(parseDirectionAnswer(stripChatTemplateTokens('bearish | BTC | delisting<|im_end|>'))?.eventKind).toBe('delisting')
  })

  it('事件类的判据逐类写在提示词里（只给名字时小模型全落 other）', async () => {
    // 2026-12-08 实测：只列 11 个名字，国债拍卖那类全被判成 other；补了半句判据后
    // 三条真实新闻分别落 macro-release / delisting / macro-release。
    for (const kind of NEWS_SENTIMENT_EVENT_KINDS) {
      expect(NEWS_SENTIMENT_EVENT_KIND_CRITERIA[kind], kind).toBeTruthy()
      expect(NEWS_SENTIMENT_EVENT_KIND_CRITERIA[kind].length, kind).toBeGreaterThan(10)
    }
    const { call, messages } = mockCall({
      direction: ['neutral | U.S. Treasuries,Federal Reserve | macro-release'],
      strength: ['2'],
      title: ['美国国债小幅收平']
    })
    await scoreWithFieldQuestions({ ...base, call })
    const system = messages.direction![0]!.find((message) => message.role === 'system')!.content
    // 每一类的判据都必须真的进到提示词里，而不是只存在常量表里。
    for (const kind of NEWS_SENTIMENT_EVENT_KINDS) {
      expect(system).toContain(`${kind} = ${NEWS_SENTIMENT_EVENT_KIND_CRITERIA[kind]}`)
    }
  })
})
