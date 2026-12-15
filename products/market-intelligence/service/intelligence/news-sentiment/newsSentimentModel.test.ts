import { describe, expect, it } from 'vitest'

import { NEWS_SENTIMENT_EVENT_KINDS, NEWS_SENTIMENT_EVENT_KIND_DEFINITIONS } from '../schema/newsSentiment'
import {
  buildNewsSentimentMessages,
  NEWS_SENTIMENT_STRENGTH_SCALE,
  parseNewsPolarityModelOutput
} from './newsSentimentModel'

const BODY =
  'The U.S. risks losing digital asset business to faster-moving jurisdictions in Asia, the Middle East and Bermuda after the Senate failed to advance the Clarity Act.'

function output(overrides: Record<string, unknown> = {}) {
  return {
    polarity: 'bullish',
    strength: 2,
    confidence: 64,
    symbols: [],
    reasonCode: 'us-clarity-act-stalled',
    evidenceQuote: 'The U.S. risks losing digital asset business to faster-moving jurisdictions in Asia',
    ...overrides
  }
}

describe('newsSentimentModel', () => {
  it('accepts a valid output whose quote is a real substring', () => {
    const parsed = parseNewsPolarityModelOutput(output(), BODY)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.value.polarity).toBe('bullish')
  })

  it('accepts a quote whose whitespace differs from the source', () => {
    const parsed = parseNewsPolarityModelOutput(
      output({ evidenceQuote: 'The U.S.  risks\nlosing digital asset business' }),
      BODY
    )
    expect(parsed.ok).toBe(true)
  })

  it('rejects an invented quote', () => {
    const parsed = parseNewsPolarityModelOutput(output({ evidenceQuote: 'The SEC approved every ETF today' }), BODY)
    expect(parsed).toMatchObject({ ok: false, errorCode: 'news-model-invalid-output' })
  })

  it('keeps an over-long quote a verbatim substring instead of appending an ellipsis', () => {
    // The prompt asks for ≤200 characters; when the model ignores it, cutting the quote is fine,
    // but the stored text is shown as evidence and must still exist in the article word for word.
    const longBody = 'A'.repeat(300)
    const parsed = parseNewsPolarityModelOutput(output({ evidenceQuote: 'A'.repeat(201) }), longBody)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value.evidenceQuote).toHaveLength(200)
    expect(longBody.includes(parsed.value.evidenceQuote!)).toBe(true)
  })

  it('keeps an optional Chinese title from the same call, and treats empty/non-string as absent', () => {
    const withTitle = parseNewsPolarityModelOutput(output({ titleZh: '美联储推进《清晰法案》' }), BODY)
    expect(withTitle.ok).toBe(true)
    if (withTitle.ok) {
      expect(withTitle.value.titleZh).toBe('美联储推进《清晰法案》')
      // 译文只是显示字段：情绪判定一点不受影响。
      expect(withTitle.value).toMatchObject({ polarity: 'bullish', strength: 2, confidence: 64 })
    }

    for (const bad of ['', '   ', 42, null, undefined]) {
      const parsed = parseNewsPolarityModelOutput(output({ titleZh: bad }), BODY)
      expect(parsed.ok, `titleZh=${String(bad)} 不该让整条判定作废`).toBe(true)
      if (parsed.ok) {
        expect(parsed.value.titleZh).toBeUndefined()
        expect(parsed.value).toMatchObject({ polarity: 'bullish', strength: 2 })
      }
    }

    const long = parseNewsPolarityModelOutput(output({ titleZh: '中'.repeat(250) }), BODY)
    expect(long.ok).toBe(true)
    if (long.ok) expect(long.value.titleZh).toHaveLength(200)
  })

  it('asks for the Chinese title in the same prompt, not a second call', () => {
    const messages = buildNewsSentimentMessages({ sourceName: 'coindesk-rss', publishedAt: '2026-10-24T12:00:00.000Z', title: 'T', body: BODY })
    const system = messages.find((message) => message.role === 'system')?.content ?? ''
    expect(system).toContain('titleZh')
    expect(system).toContain('omit this field when the title is already Chinese')
  })

  it('rejects unknown symbols, invalid ranges and a missing reason', () => {
    expect(parseNewsPolarityModelOutput(output({ symbols: ['DOGE'] }), BODY).ok).toBe(false)
    expect(parseNewsPolarityModelOutput(output({ strength: 9 }), BODY).ok).toBe(false)
    expect(parseNewsPolarityModelOutput(output({ confidence: 101 }), BODY).ok).toBe(false)
    expect(parseNewsPolarityModelOutput(output({ reasonCode: '' }), BODY).ok).toBe(false)
  })

  it('keeps BTC and ETH symbols only', () => {
    const parsed = parseNewsPolarityModelOutput(output({ symbols: ['ETH', 'BTC'] }), BODY)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.value.symbols).toEqual(['ETH', 'BTC'])
  })

  it('keeps a normalised entity set so the same event merges across sources', () => {
    const parsed = parseNewsPolarityModelOutput(
      output({
        entities: [
          { name: 'U.S. SEC', kind: 'org' },
          { name: 'u.s. sec', kind: 'org' },
          { name: 'Clarity Act', kind: 'bill' }
        ]
      }),
      BODY
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value.entities).toEqual([
      { name: 'clarity act', kind: 'bill' },
      { name: 'u.s. sec', kind: 'org' }
    ])
  })

  it('rejects an entity kind outside the closed set instead of silently merging on it', () => {
    const parsed = parseNewsPolarityModelOutput(
      output({ entities: [{ name: 'sec', kind: 'regulator' }] }),
      BODY
    )
    expect(parsed).toMatchObject({ ok: false, errorCode: 'news-model-invalid-output' })
  })

  it('stores why at most 40 characters and rejects a longer one rather than cutting it', () => {
    const ok = parseNewsPolarityModelOutput(output({ why: '规则投票失败，亚洲市场可能抢走业务。' }), BODY)
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.value.why).toBe('规则投票失败，亚洲市场可能抢走业务。')

    const tooLong = parseNewsPolarityModelOutput(output({ why: 'x'.repeat(41) }), BODY)
    expect(tooLong.ok).toBe(false)
  })

  it('treats a missing entity field as no entities, not as a broken answer', () => {
    const parsed = parseNewsPolarityModelOutput(output(), BODY)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.value.entities).toBeUndefined()
  })

  it('keeps an event kind from the closed set, and files anything else under "other"', () => {
    // 闭集（架构师 2026-12-02 审计阻断 1）：跨媒体归并靠它判「同一件事」。
    const accepted = parseNewsPolarityModelOutput(output({ eventKind: 'etf-approval' }), BODY)
    expect(accepted.ok && accepted.value.eventKind).toBe('etf-approval')
    // 模型自造的短语不抛、不猜：归 `other`，而 `other` 不参与连边（宁可漏并）。
    const invented = parseNewsPolarityModelOutput(output({ eventKind: 'congressional hearing' }), BODY)
    expect(invented.ok && invented.value.eventKind).toBe('other')
    // 缺字段（旧提示词、规则兜底）同样落 `other`。
    const missing = parseNewsPolarityModelOutput(output(), BODY)
    expect(missing.ok && missing.value.eventKind).toBe('other')
  })

  it('asks the model for one event kind out of the closed set, never a free phrase', () => {
    const messages = buildNewsSentimentMessages({ sourceName: 'CoinDesk', publishedAt: '2026-12-02T00:00:00.000Z', title: 't', body: BODY })
    const system = messages.find((message) => message.role === 'system')!.content
    expect(system).toContain('"eventKind"')
    for (const kind of NEWS_SENTIMENT_EVENT_KINDS) expect(system).toContain(kind)
    expect(system).toContain('never invent a value')
  })

  it('builds a prompt that carries the body as data and caps it', () => {
    const messages = buildNewsSentimentMessages({
      sourceName: 'CoinDesk',
      publishedAt: '2026-10-24T12:00:00.000Z',
      title: 'U.S. Clarity Act failure gives Asia an edge',
      body: 'x'.repeat(20_000)
    })
    expect(messages[0]?.content).toContain('JSON')
    expect(messages[0]?.content).toContain('data')
    // 归并键的素材必须向模型要，否则抽取只能靠猜；`why` 同批要、但本版不上屏。
    expect(messages[0]?.content).toContain('entities')
    expect(messages[0]?.content).toContain('why')
    const user = messages[1]?.content ?? ''
    expect(user).toContain('<article>')
    expect(user.length).toBeLessThan(7_000)
  })
})

/**
 * 强度五档的**措辞守卫**（用户 2026-11-18 批准的最终版）。
 *
 * 判据不是「提示词里出现了 strength 这个词」，而是**每一档的定义逐字都在构建出的提示词里**：
 * 删掉一档、改掉一个词，这里就红。五档是推送门槛与触发判定共用的那把尺，悄悄少一档，
 * 模型就会自己发明中间档，而记录上看不出来。
 *
 * **期望值逐字写在这里、不 import 提示词常量的文本**：从常量循环断言「常量在提示词里」是拿同一份
 * 数据跟自己比，恒真——改词也不会红。文本身份由这张表保管，常量只管拼进提示词。
 */
const APPROVED_STRENGTH_SCALE = Object.freeze([
  '1 = 与加密资产无关，或纯背景科普（本不该进舆情）',
  '2 = 单个小币/小项目的消息，主流资产不受影响',
  '3 = 一个板块或一般行业事件：读者知道即可，不需要动作',
  '4 = 影响 BTC/ETH 或主流资产的价格、资金流、或主流交易所/托管风险：读者应重新看一眼仓位与风险',
  '5 = 可能改变趋势或监管格局：重大政策落地、系统性风险、头部平台级别的黑天鹅'
] as const)

describe('event kinds are one unique closed set with one definition each', () => {
  it('has no duplicate keys and every key has exactly one sentence', () => {
    expect(new Set(NEWS_SENTIMENT_EVENT_KINDS).size).toBe(NEWS_SENTIMENT_EVENT_KINDS.length)
    for (const kind of NEWS_SENTIMENT_EVENT_KINDS) {
      expect(NEWS_SENTIMENT_EVENT_KIND_DEFINITIONS[kind].length).toBeGreaterThan(0)
    }
    // 资金流不是价格异动：两个新类必须进闭集，题面也要提醒。
    expect(NEWS_SENTIMENT_EVENT_KINDS).toContain('etf-flow')
    expect(NEWS_SENTIMENT_EVENT_KINDS).toContain('capital-flow')
    const prompt = buildNewsSentimentMessages({ sourceName: 's', publishedAt: '2026-12-09T00:00:00.000Z', title: 't', body: 'b' })[0]!.content
    expect(prompt).toContain('etf-flow')
    expect(prompt).toContain('capital-flow')
    expect(prompt).toContain('ETF net inflow/outflow is etf-flow')
  })
})

describe('strength scale is written into the prompt, all five levels', () => {
  const system = (): string => buildNewsSentimentMessages({
    sourceName: 'CoinDesk',
    publishedAt: '2026-10-24T12:00:00.000Z',
    title: 'Nvidia earnings beat lifts chip stocks',
    body: 'Chip makers rallied after the results.'
  })[0]!.content

  it('carries all five approved definitions, verbatim', () => {
    const prompt = system()
    for (const line of APPROVED_STRENGTH_SCALE) {
      expect(prompt).toContain(line)
    }
    // 锚在动作上的两条判档规则（用户 2026-12-08）：介于两档取低；4/5 必须点出主流资产。
    expect(prompt).toContain('When a case sits between two levels, take the LOWER one')
    expect(prompt).toContain('requires naming the affected mainstream asset')
  })

  it('exposes exactly five levels, numbered 1..5, from one constant', () => {
    expect(NEWS_SENTIMENT_STRENGTH_SCALE.map((entry) => entry.level)).toEqual([1, 2, 3, 4, 5])
    expect(NEWS_SENTIMENT_STRENGTH_SCALE).toHaveLength(APPROVED_STRENGTH_SCALE.length)
  })

  it('lets the model see the scale in the same call as the JSON contract, not a second prompt', () => {
    const prompt = system()
    expect(prompt).toContain('"strength":1-5')
    expect(prompt).toContain('only these five levels')
  })
})
