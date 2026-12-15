import { describe, expect, it, vi } from 'vitest'

import { createStructuredModelInvocationService, stripChatTemplateTokens } from '@platform/ai/invocation/structuredModelInvocation'
import { createDefaultProviderState } from '@platform/ai/providers/providerStore'

import { NEWS_SENTIMENT_EVENT_KINDS, NEWS_SENTIMENT_MODEL_FAILURE_CODES } from '../schema/newsSentiment'
import { buildNewsSentimentMessages } from './newsSentimentModel'
import {
  FACTS_SYSTEM,
  FIELD_AUDIENCE_MAX_CHARS,
  parseConclusionAnswer,
  stripTemplateTokens,
  FIELD_FACTS_MAX_CHARS,
  FIELD_REASON_INSTRUCTION,
  FIELD_REASON_MAX_CHARS,
  FIELD_TOKEN_BUDGET,
  NEWS_SENTIMENT_EVENT_KIND_CRITERIA,
  TITLE_SYSTEM,
  NEWS_SENTIMENT_EVENT_KIND_COUNTER_EXAMPLES,
  NEWS_SENTIMENT_EVENT_KIND_BOUNDARIES,
  estimatedTokens,
  fieldFailureCode,
  fitMessages,
  parseDirectionAnswer,
  parseFactsAnswer,
  parseReasonAnswer,
  parseAudienceAnswer,
  parseDeepReadAnswer,
  DEEP_READ_SYSTEM,
  AUDIENCE_SYSTEM,
  parseTitleAnswer,
  scoreWithFieldQuestions,
  type FieldCall,
  type FieldQuestionMessage
} from './newsSentimentFieldScoring'

const BODY = 'A'.repeat(1500) + 'ZZZ-MARKER' + 'A'.repeat(4489) + 'B'.repeat(6000)
const TITLE = 'Fed holds rates steady as inflation cools'

/**
 * 事实问的合法答案（引句必须是正文子串）：测试正文是 'A' 重复，所以引句取一段 A。
 * 事实问默认答对，让「四问」用例仍只测它自己那几问的计数；要测事实问失败的在用例里显式喂坏答案。
 */
const DEFAULT_FACTS = 'facts: 交易所被盗，主流资产承压。\nquotes: AAAAAAAAAAAAAAAAAAAA'

function mockCall(answers: Record<string, string[]>) {
  const messages: Record<string, FieldQuestionMessage[][]> = { facts: [], direction: [], mainstream: [], impactgrade: [], reason: [], title: [], audience: [], deepread: [] }
  /** 这一轮实际问过哪些字段（用来钉「strength 那一问已经退役」）。 */
  const fields: string[] = []
  // 一问一次（用户 2026-12-09「回问即引导」）：answers[field] 只取第一个值，
  // messages[field] 的长度就是这一问的实际调用次数——长度 2 就说明有人把重试加回来了。
  const call = vi.fn(async (field: string, sent: readonly FieldQuestionMessage[]) => {
    fields.push(field)
    messages[field]!.push([...sent])
    const text = answers[field]?.[0]
      ?? (field === 'deepread'
        ? '否'
        : field === 'facts'
        ? DEFAULT_FACTS
        : field === 'mainstream'
          ? '是'
          : field === 'audience'
            ? '做 ETH 合约的短线交易者'
            : '')
    // 服务端报的真实用量：每问都带一条，日志才有 prompt_tokens 可记。
    return { ok: true as const, text, durationMs: 10, promptTokens: 100 }
  }) as unknown as FieldCall
  return { call, messages, fields }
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

const base = { title: TITLE, body: BODY, sourceName: 'binance-square-news', language: 'zh-CN' as const }

describe('五问字段流（中文界面）', () => {
  it('事实句里的名字正文找不到原词：带上名单，句子照发，且不加问一遍', async () => {
    const { call, messages } = mockCall({
      facts: ['facts: 中国研究人员估计量子计算机可在21秒内破解比特币密钥。\nquotes: AAAAAAAAAAAAAAAAAAAA'],
      direction: ['bearish | BTC | exploit'],
      strength: ['4'],
      reason: ['交易所被盗，主流资产承压'],
      title: ['美联储维持利率不变'],
      audience: ['关注量子计算安全的长期持币者']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.fact?.namesUnverified).toEqual(['中国研究人员'])
    expect(result.fact?.text).toContain('21秒')
    // 口径不变：事实问仍然只问一次（「回问即引导」不许借这次修复加回去）。
    expect(messages.facts).toHaveLength(1)
    // 受众：短版与模型原话各一份，R67 取原文时不拿截断版冒充。
    // 短版按「的」切：「关注量子计算安全的长期持币者」→「关注量子计算安全」。
    expect(result.audience).toBe('关注量子计算安全')
    expect(result.audienceRaw).toBe('关注量子计算安全的长期持币者')
  })

  it('八问各回一个合规答案：事实/极性/主流/量级/理由/译文/受众/深读，8 次调用', async () => {
    const { call } = mockCall({
      direction: ['bearish | BTC,ETF | exploit'],
      strength: ['4'],
      reason: ['交易所被盗，主流资产承压'],
      title: ['美联储维持利率不变']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result).toMatchObject({
      polarity: 'bearish',
      reason: '偏空：交易所被盗，主流资产承压',
      reasonState: 'done',
      titleZh: '美联储维持利率不变',
      titleTranslationState: 'done',
      scoredLanguage: 'zh-CN',
      eventKind: 'exploit',
      calls: 8
    })
    expect(result.entities).toEqual([
      { name: 'BTC', kind: 'asset' },
      { name: 'ETF', kind: 'org' }
    ])
    expect(result.durations).toHaveLength(8)
    expect(result.estimatedInputTokens.facts).toBeGreaterThan(0)
    expect(result.estimatedInputTokens.direction).toBeGreaterThan(0)
    expect(result.estimatedInputTokens.reason).toBeGreaterThan(0)
    expect(result.estimatedInputTokens.title).toBeGreaterThan(0)
    expect(result.maxTokens).toEqual({ facts: 200, direction: 64, mainstream: 8, impactgrade: 200, reason: 80, title: 100, audience: 24, deepread: 80 })
  })

  it('方向带一句解释但只要闭集词唯一就接受；实体空、事件类闭集外归 other', async () => {
    const { call } = mockCall({
      direction: ['我认为是 bearish | | not-a-kind'],
      strength: ['4'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.polarity).toBe('bearish')
    expect(result.entities).toEqual([])
    expect(result.eventKind).toBe('other')
  })

  it('方向一次无效 → 不追问、不写判定，一问都不往后走', async () => {
    const { call, messages } = mockCall({
      direction: ['sideways | BTC | other', 'neutral | BTC | other'],
      strength: ['4'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(messages.direction).toHaveLength(1)
    // 事实 1 + 方向 1：方向没答出来就停在这里，后面的问一次都不问。
    expect(result).toMatchObject({ ok: false, code: 'field-invalid:direction', calls: 2 })
    expect(messages.impactgrade).toHaveLength(0)
  })

  it('主流资产这一问在深读之前，答案随题面进深读问', async () => {
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      mainstream: ['否'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const mainstreamSystem = messages.mainstream![0]!.find((message) => message.role === 'system')!.content
    expect(mainstreamSystem).toContain('BTC/ETH')
    const deepReadUser = messages.deepread![0]!.find((message) => message.role === 'user')!.content
    expect(deepReadUser).toContain('mainstream: 否')
    expect(result.mainstream).toBe(false)
  })

  it('主流资产这一问没答出来 → 深读题面写 unanswered，不猜一个值顶上', async () => {
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      mainstream: ['说不好'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.mainstream).toBeUndefined()
    const deepReadUser = messages.deepread![0]!.find((message) => message.role === 'user')!.content
    expect(deepReadUser).toContain('mainstream: unanswered')
  })

  it('五问的题面里没有「只回一个词」那类追问提示（旧的第二次调用专属尾句已删）', async () => {
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      strength: ['3'],
      reason: ['理由'],
      title: ['译文']
    })
    await scoreWithFieldQuestions({ ...base, call })
    for (const field of ['facts', 'direction', 'mainstream', 'impactgrade', 'reason', 'title', 'audience', 'deepread'] as const) {
      const system = messages[field]![0]!.find((message) => message.role === 'system')!.content
      expect(system, field).not.toContain('Reply with ONLY')
      expect(system, field).not.toContain('no other words')
    }
  })
})

  it('strength 那一问已退役：评分链不再问 strength/strengthreason，结果里也没有这两项', async () => {
    const { call, fields } = mockCall({
      direction: ['bearish | BTC | exploit'],
      reason: ['理由'],
      title: ['译文'],
      impactgrade: ['S1=3 | 1200 万美元\nS2=2 | 一个板块\nS3=1 | 停提现\nS4=0 | 日常\nsystemic=是\nsensitivity=中']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(fields).not.toContain('strength')
    expect(fields).not.toContain('strengthreason')
    expect(result.ok && 'strength' in result).toBe(false)
    expect(result.ok && 'strengthReason' in result).toBe(false)
  })

describe('GDELT 三字段：问一次、按段解析、缺席不回落', () => {
  it('三字段齐：magnitude/systemic/sensitivity 原样进结果', async () => {
    const { call, messages } = mockCall({
      direction: ['bearish | BTC | exploit'],
      strength: ['4'],
      impactgrade: ['S1=3 | 原文写 12 亿美元\nS2=3 | 跨市场\nS3=2 | 改一类业务规则\nS4=2 | 首次\nS5=1 | 24小时内\nsystemic=是\nsensitivity=高'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // 四项 3/3/2/2 → 26 分；展示档 9。**分数由代码算，模型不报总分。**
    expect(result.impactGrade).toEqual({
      // 12+6+4+4+3 = 29 → 1+round(6.69)=8
      s1: 3, s2: 3, s3: 2, s4: 2, s5: 1, score: 29, magnitude: 8,
      // 每项依据原样带上（模型怎么写就怎么存），详情页据此说清「为什么是这一项分」。
      s1Reason: '原文写 12 亿美元',
      s2Reason: '跨市场',
      s3Reason: '改一类业务规则',
      s4Reason: '首次',
      s5Reason: '24小时内',
      systemic: true, sensitivity: 'high'
    })
    // 只问一次；题面是 6 行键值格式。
    expect(messages.impactgrade).toHaveLength(1)
    const system = messages.impactgrade![0]!.find((message) => message.role === 'system')!.content
    expect(system).toContain('S1=0-3 | 一句依据')
    // 先判类、再判量级：方向那一问给出 exploit，量级题面就带这一类的参考与真实例子。
    expect(system).toContain('这一类的量级感')
    expect(system).toContain('Accretion承认在7月审计降级后误判Hylo漏洞')
  })

  it('S5 的输入：题面带上发布时间（UTC）；没有发布时间就写 unknown，不编一个时刻', async () => {
    const withTime = mockCall({
      direction: ['bearish | BTC | exploit'],
      impactgrade: ['S1=1 | 百万美元级\nS2=1 | 一个平台\nS3=0 | 一次性\nS4=0 | 日常\nS5=3 | 按发布时间算，2 小时前\nsystemic=否\nsensitivity=中'],
      reason: ['理由'],
      title: ['译文']
    })
    await scoreWithFieldQuestions({ ...base, publishedAt: '2026-12-15T08:00:00.000Z', call: withTime.call })
    const sent = withTime.messages.impactgrade![0]!.find((message) => message.role === 'user')!.content
    expect(sent).toContain('published_at (UTC): 2026-12-15T08:00:00.000Z')

    const noTime = mockCall({
      direction: ['bearish | BTC | exploit'],
      impactgrade: ['S1=1 | 百万美元级\nS2=1 | 一个平台\nS3=0 | 一次性\nS4=0 | 日常\nS5=\nsystemic=否\nsensitivity=中'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call: noTime.call })
    const sentNoTime = noTime.messages.impactgrade![0]!.find((message) => message.role === 'user')!.content
    expect(sentNoTime).toContain('published_at (UTC): unknown')
    // S5 留空 → 五项不齐 → 算不出 score/magnitude（不拿 0 顶）。
    expect(result.ok && result.impactGrade?.score).toBeUndefined()
    expect(result.ok && result.impactGrade?.magnitude).toBeUndefined()
  })

  it('量级题面跟着这一条自己的事件类走：换成 capital-flow 就只给锚点、不给例子', async () => {
    const { call, messages } = mockCall({
      direction: ['bearish | BTC | capital-flow'],
      impactgrade: ['S1=2 | 千万美元级\nS2=2 | 一个板块\nS3=1 | 资金流\nS4=1 | 一年几次\nsystemic=否\nsensitivity=高'],
      reason: ['理由'],
      title: ['译文']
    })
    await scoreWithFieldQuestions({ ...base, call })
    const system = messages.impactgrade![0]!.find((message) => message.role === 'system')!.content
    expect(system).toContain('十亿美元级净流')
    // 这一类真库零行：例子故意留空，题面里不许出现「这一类的真实例子」，也不许编一条。
    expect(system).not.toContain('这一类的真实例子')
    expect(system).not.toContain('Accretion')
  })

  it('某个小项坏只丢那一项：不折算分数，另外几项与两个独立字段照留', async () => {
    const { call } = mockCall({
      direction: ['bearish | BTC | exploit'],
      strength: ['4'],
      impactgrade: ['S1=3 | 有金额\nS2=坏\nS3=1 | 改平台运营\nS4=0 | 日常\nS5=2 | 8小时\nsystemic=否\nsensitivity=中'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // 缺一项 → 拼不出 score/magnitude（不拿 0 顶），但已知项与两个独立字段都保留。
    expect(result.impactGrade).toEqual({
      s1: 3, s3: 1, s4: 0, s5: 2,
      s1Reason: '有金额', s3Reason: '改平台运营', s4Reason: '日常', s5Reason: '8小时',
      systemic: false, sensitivity: 'medium'
    })
  })

  it('整段乱答 → 缺席，不回落旧强度、不编默认值', async () => {
    const { call } = mockCall({
      direction: ['bearish | BTC | exploit'],
      strength: ['4'],
      impactgrade: ['看不出来'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.impactGrade).toBeUndefined()
  })
})

describe('四问字段流（英文界面，标题问跳过）', () => {
  it('英文界面只调用 7 次：事实、方向、主流、量级、英文理由、受众、深读；标题标 not-needed、不发起标题问', async () => {
    const { call, messages } = mockCall({
      direction: ['bearish | BTC | exploit'],
      strength: ['4'],
      reason: ['An exchange was drained and majors are selling off.'],
      title: ['这一问不该被问到']
    })
    const result = await scoreWithFieldQuestions({ ...base, language: 'en-US', call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.calls).toBe(7)
    expect(messages.title).toHaveLength(0)
    expect(result.titleZh).toBeUndefined()
    expect(result.titleTranslationState).toBe('not-needed')
    expect(result.reason).toBe('bearish: An exchange was drained and majors are selling off.')
    expect(result.scoredLanguage).toBe('en-US')
    expect(result.estimatedInputTokens.title).toBe(0)
    expect(result.durations).toHaveLength(7)
  })

  it('英文界面的理由指令用英文那一份（中英各一份常量，不互相串）', async () => {
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      strength: ['3'],
      reason: ['Reason.'],
      title: ['译文']
    })
    await scoreWithFieldQuestions({ ...base, language: 'en-US', call })
    const system = messages.reason![0]!.find((message) => message.role === 'system')!.content
    expect(system).toContain(FIELD_REASON_INSTRUCTION['en-US'])
    expect(system).not.toContain(FIELD_REASON_INSTRUCTION['zh-CN'])
  })

  it('中文界面的理由指令用中文那一份', async () => {
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      strength: ['3'],
      reason: ['理由'],
      title: ['译文']
    })
    await scoreWithFieldQuestions({ ...base, call })
    const system = messages.reason![0]!.find((message) => message.role === 'system')!.content
    expect(system).toContain(FIELD_REASON_INSTRUCTION['zh-CN'])
    expect(system).not.toContain(FIELD_REASON_INSTRUCTION['en-US'])
  })

  it('失败码收窄成闭集：平台原来的自由错误码不许直接落库', () => {
    expect(fieldFailureCode('timeout')).toBe('model-timeout')
    expect(fieldFailureCode('cancelled')).toBe('model-timeout')
    expect(fieldFailureCode('invalid-json')).toBe('model-invalid-output')
    expect(fieldFailureCode('schema-validation-failed')).toBe('model-invalid-output')
    expect(fieldFailureCode('rate-limited')).toBe('model-unavailable')
    expect(fieldFailureCode('http-502')).toBe('model-unavailable')
    expect(fieldFailureCode(undefined)).toBe('model-invalid-output')
    for (const code of ['timeout', 'invalid-json', 'http-502', 'cancelled']) {
      expect(NEWS_SENTIMENT_MODEL_FAILURE_CODES).toContain(fieldFailureCode(code))
    }
  })

  it('语言指令只有中英两条常量：不许在四问里各写一遍、也不许悄悄加第三种', () => {
    expect(Object.keys(FIELD_REASON_INSTRUCTION).sort()).toEqual(['en-US', 'zh-CN'])
    for (const text of Object.values(FIELD_REASON_INSTRUCTION)) expect(text.length).toBeGreaterThan(20)
  })
})

describe('失败语义：理由/标题问不到不许拖垮判定', () => {
  it('理由空 → 只问一次、极性照写、reasonState 记 failed:invalid-output', async () => {
    const { call, messages } = mockCall({
      direction: ['bullish | ETH | etf-approval'],
      strength: ['4'],
      reason: ['', '这次不许被问到'],
      title: ['以太坊 ETF 获批']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.polarity).toBe('bullish')
    expect(result.reason).toBeUndefined()
    expect(result.reasonState).toBe('failed:model-invalid-output')
    expect(result.titleTranslationState).toBe('done')
    // 事实 1 + 方向 1 + 主流资产 1 + 量级 1 + 理由 1 + 标题 1 + 受众 1 + 深读 1 = 8 次（谁都不追问）。
    expect(result.calls).toBe(8)
    expect(messages.reason).toHaveLength(1)
  })

  it('理由调用本身失败 → 记 failed:<那个错码>，不是假装没有理由', async () => {
    let reasonCalls = 0
    const call = (async (field: string, _sent: readonly FieldQuestionMessage[]) => {
      if (field === 'reason') {
        reasonCalls += 1
        return { ok: false as const, errorCode: reasonCalls === 1 ? 'timeout' : 'model-invalid-output', durationMs: 5 }
      }
      const text = field === 'direction' ? 'neutral | | other' : field === 'strength' ? '3' : '译文'
      return { ok: true as const, text, durationMs: 5 }
    }) as unknown as FieldCall
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // 只调一次：记那一次的错码（闭集），仍然把极性与强度交出去。
    expect(reasonCalls).toBe(1)
    expect(result.reasonState).toBe('failed:model-timeout')
    expect(result.polarity).toBe('neutral')
  })

  it('译文空 → 只问一次、判定照写、titleTranslationState 记失败、标题回落原文（不写「翻译失败」）', async () => {
    const { call, messages } = mockCall({
      direction: ['bearish | BTC | exploit'],
      strength: ['4'],
      reason: ['理由'],
      title: ['', '这次不许被问到']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.polarity).toBe('bearish')
    expect(result.titleZh).toBeUndefined()
    expect(result.titleTranslationState).toBe('failed:model-invalid-output')
    expect(messages.title).toHaveLength(1)
  })

  it('译文超 90 字/超原题 2 倍 → 丢弃译文并记 title-too-long，极性照常返回', async () => {
    const { call } = mockCall({
      direction: ['bullish | BTC | etf-approval'],
      strength: ['5'],
      reason: ['理由'],
      title: ['中'.repeat(91)]
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.polarity).toBe('bullish')
    expect(result.titleZh).toBeUndefined()
    expect(result.titleTranslationState).toBe('failed:title-too-long')
  })
})

describe('问法的分寸与预算', () => {
  it('各问带正文的分寸：事实/方向带正文、主流/量级/理由只带 1500 字、标题只带标题', async () => {
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      strength: ['3'],
      reason: ['理由'],
      title: ['译文']
    })
    await scoreWithFieldQuestions({ ...base, call })
    const userOf = (field: string, index = 0) => messages[field]![index]!.find((message) => message.role === 'user')!.content
    expect(userOf('direction')).toContain('article:')
    expect(userOf('direction')).toContain(BODY.slice(0, 100))
    // 主流/量级/理由只带前 1500 字：BODY 第 1500 个字符之后的内容不该出现。
    expect(userOf('impactgrade')).toContain(BODY.slice(0, 100))
    expect(userOf('impactgrade')).not.toContain('ZZZ-MARKER')
    expect(userOf('reason')).toContain(BODY.slice(0, 100))
    expect(userOf('reason')).not.toContain('ZZZ-MARKER')
    expect(userOf('title')).toBe(TITLE)
  })

  it('理由题面看得到方向（强度已退役，不再进题面）', async () => {
    const { call, messages } = mockCall({
      direction: ['bearish | BTC | exploit'],
      strength: ['4'],
      reason: ['理由'],
      title: ['译文']
    })
    await scoreWithFieldQuestions({ ...base, call })
    const user = messages.reason![0]!.find((message) => message.role === 'user')!.content
    expect(user).toContain('bearish | BTC | exploit')
    expect(user).not.toContain('strength:')
  })

  it('输入超预算自动截断：单问 ≤ 8k、五问合计 ≤ 30k，仍是 5 问', async () => {
    const huge = { ...base, title: 'T'.repeat(30_000), body: 'A'.repeat(60_000) }
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      strength: ['3'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...huge, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    for (const field of ['facts', 'direction', 'impactgrade', 'reason', 'title'] as const) {
      const sent = messages[field]![0]!
      const tokens = sent.reduce((sum, message) => sum + estimatedTokens(message.content), 0)
      expect(tokens).toBeLessThanOrEqual(FIELD_TOKEN_BUDGET.perCall)
    }
    const total = result.estimatedInputTokens.facts + result.estimatedInputTokens.direction
      + result.estimatedInputTokens.impactgrade + result.estimatedInputTokens.reason + result.estimatedInputTokens.title
    expect(total).toBeLessThanOrEqual(FIELD_TOKEN_BUDGET.perItem)
    expect(result.calls).toBe(8)
  })
})

describe('解析边界与模板尾符', () => {
  it('解析边界：方向闭集外单词无效；理由超 120 字截断', () => {
    expect(parseDirectionAnswer('sideways | BTC | other')).toBeUndefined()
    expect(parseDirectionAnswer('neutral | BTC | other')?.polarity).toBe('neutral')
    expect(parseTitleAnswer('“译文”')).toBe('译文')
    expect(parseTitleAnswer('   ')).toBeUndefined()
    expect(parseReasonAnswer('  ')).toBeUndefined()
    expect(parseReasonAnswer('“理由”')).toBe('理由')
    expect(parseReasonAnswer('理'.repeat(200))).toHaveLength(FIELD_REASON_MAX_CHARS)
  })

  it('模板结束符剥掉之后：事件类不再被降级成 other，理由/译文也不带脏尾巴', async () => {
    // 本机千问每条回复都带 `<|im_end|>`（2026-12-08 实测，stop 参数去不掉），剥除在平台纯文本通道。
    // 这里**走真实的 invokeText**，而不是自己先剥一遍：把平台那处剥除删掉，这条就红。
    const replies: Record<string, string> = {
      direction: 'bearish | BTC | delisting<|im_end|>',
      impactgrade: 'magnitude=7 | systemic=是 | sensitivity=中<|im_end|>',
      reason: '下架让该交易对流动性收缩<|im_end|>',
      title: '币安将下架某永续合约<|im_end|>'
    }
    const service = createStructuredModelInvocationService({
      getProviderState: async () => readyProviderState(),
      fetch: (async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as { messages: { content: string }[] }
        const asked = body.messages.map((message) => message.content).join('\n')
        const key = asked.includes('eventKind')
          ? 'direction'
          : asked.includes('magnitude=1-10')
            ? 'impactgrade'
            : asked.includes('写结论') || asked.includes('Write one conclusion')
              ? 'reason'
              : 'title'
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
    expect(result.reason).toBe('偏空：下架让该交易对流动性收缩')
    expect(result.titleZh).toBe('币安将下架某永续合约')
    expect(result.titleTranslationState).toBe('done')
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
      reason: ['理由'],
      title: ['美国国债小幅收平']
    })
    await scoreWithFieldQuestions({ ...base, call })
    const system = messages.direction![0]!.find((message) => message.role === 'system')!.content
    // 每一类的判据都必须真的进到提示词里，而不是只存在常量表里。
    for (const kind of NEWS_SENTIMENT_EVENT_KINDS) {
      expect(system).toContain(`${kind} = ${NEWS_SENTIMENT_EVENT_KIND_CRITERIA[kind]}`)
    }
  })

  it('真库错例做成反例进题面：5 条错法 + 两条类间边界（2026-12-13）', async () => {
    const { call, messages } = mockCall({
      direction: ['neutral | BTC | etf-flow'],
      impactgrade: ['magnitude=7 | systemic=否 | sensitivity=高'],
      reason: ['理由'],
      title: ['译文']
    })
    await scoreWithFieldQuestions({ ...base, call })
    const system = messages.direction![0]!.find((message) => message.role === 'system')!.content
    expect(system).toContain('Counter-examples from our own real rows')
    // 逐条钉关键短语：错法 → 正确类。反例只进题面，代码里没有按类改判的分支。
    expect(system).toContain('$769M into a BlackRock bitcoin ETF')
    expect(system).toContain('Never macro-release')
    expect(system).toContain('0.11% in 24h')
    expect(system).toContain('freezes withdrawals')
    expect(system).toContain('never exploit')
    expect(system).toContain('Nasdaq adds Anthropic')
    expect(system).toContain('not listing')
    expect(system).toContain('Tether freezes over $7B')
    expect(system).toContain('not enforcement')
    expect(system).toContain('stablecoin share falls to 46%')
    // 两条边界判据必须在场：价格/流量、ETF 流量/其他流量。
    for (const boundary of NEWS_SENTIMENT_EVENT_KIND_BOUNDARIES) expect(system).toContain(boundary)
    expect(NEWS_SENTIMENT_EVENT_KIND_COUNTER_EXAMPLES.length).toBeGreaterThanOrEqual(5)
  })
})

describe('标题翻译的专名口径与校正（2026-12-13：BlackRock 被译成「黑石」）', () => {
  it('翻译题面写明专名口径与 few-shot（含 BlackRock ≠ 黑石 的反例）', () => {
    // 口径只喂给这一问；这里钉住它真的进了 system 消息，而不是只写在常量里。
    expect(TITLE_SYSTEM).toContain('BlackRock is 贝莱德')
    expect(TITLE_SYSTEM).toContain('Blackstone is 黑石')
    expect(TITLE_SYSTEM).toContain('never translate BlackRock as 黑石')
    expect(TITLE_SYSTEM).toContain('Keep ETF tickers in uppercase English')
    expect(TITLE_SYSTEM).toContain('when unsure keep the English name')
    expect(TITLE_SYSTEM).toContain('贝莱德的 IBIT 形成第二次死亡交叉')
    expect(TITLE_SYSTEM).toContain('Wrong: BlackRock → 黑石')
  })

  it('真库那条：原文与实体是 BlackRock、模型给「黑石」→ 落库标题校正成贝莱德', async () => {
    const { call, messages } = mockCall({
      direction: ['bearish | IBIT,Bitcoin,BlackRock | market-move'],
      impactgrade: ['magnitude=7 | systemic=否 | sensitivity=高'],
      reason: ['理由'],
      title: ['黑石IBIT形成第二次死亡交叉，持有者面临40%亏损']
    })
    const result = await scoreWithFieldQuestions({
      ...base,
      title: "BlackRock's IBIT Forms Second Death Cross as Holders Face 40% Losses",
      call
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.titleZh).toBe('贝莱德IBIT形成第二次死亡交叉，持有者面临40%亏损')
    // 题面里也带上了专名口径（模型侧与代码侧各一道）。
    const system = messages.title![0]!.find((message) => message.role === 'system')!.content
    expect(system).toContain('BlackRock is 贝莱德')
  })

  it('原文是 Blackstone 时「黑石」原样保留，不被误改', async () => {
    const { call } = mockCall({
      direction: ['neutral | BTC,Blackstone | corporate'],
      impactgrade: ['magnitude=6 | systemic=否 | sensitivity=低'],
      reason: ['理由'],
      title: ['黑石增加比特币敞口']
    })
    const result = await scoreWithFieldQuestions({
      ...base,
      title: 'Blackstone adds bitcoin exposure through its credit fund',
      call
    })
    expect(result.ok && result.titleZh).toBe('黑石增加比特币敞口')
  })
})

describe('事实摘取问（用户 2026-12-09：抽取交小模型，判断留申猴）', () => {
  const GOOD_FACTS = 'facts: 某交易所被盗，损失约 1000 万美元。\nquotes: AAAAAAAAAAAAAAAAAAAA | AAAAAAAAAA'

  it('合法答案：返回中文事实与原文引句，factState=done', async () => {
    const { call, messages } = mockCall({
      facts: [GOOD_FACTS],
      direction: ['bearish | BTC | exploit'],
      strength: ['4'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.factState).toBe('done')
    expect(result.fact?.text).toContain('交易所被盗')
    expect(result.fact?.quotes).toHaveLength(2)
    // 事实问在**最前面**：第一次调用就是它，且带正文。
    expect(messages.facts).toHaveLength(1)
    const firstUser = messages.facts[0]!.find((message) => message.role === 'user')!.content
    expect(firstUser).toContain('article:')
    expect(firstUser).toContain(BODY.slice(0, 100))
  })

  it('引句对不上正文：只调用一次、照写并标未核实（不回问、不丢）', async () => {
    const { call, messages } = mockCall({
      facts: ['facts: 某交易所被盗。\nquotes: 这段话根本不在正文里'],
      direction: ['neutral | | other'],
      strength: ['3'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // 用户 2026-12-09：舆情链上每问只调用一次——不许引导式回问。
    expect(messages.facts).toHaveLength(1)
    expect(result.factState).toBe('done')
    expect(result.fact?.text).toBe('某交易所被盗。')
    expect(result.fact?.quotes).toEqual([{ text: '这段话根本不在正文里', verified: false }])
  })

  it('引句对不上也照样出判定：极性/结论都在（内容不一致只记录，不拦）', async () => {
    const { call } = mockCall({
      facts: ['facts: 编的。\nquotes: 不在正文里'],
      direction: ['bearish | BTC | exploit'],
      strength: ['4'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.factState).toBe('done')
    expect(result.fact?.quotes).toEqual([{ text: '不在正文里', verified: false }])
    expect(result.polarity).toBe('bearish')
    expect(result.reason).toBe('偏空：理由')
  })

  it('事实段超过 120 字 → 截断，不判失败', async () => {
    const longFacts = `facts: ${'长'.repeat(200)}\nquotes: AAAAAAAAAA`
    const { call } = mockCall({
      facts: [longFacts],
      direction: ['neutral | | other'],
      strength: ['3'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.factState).toBe('done')
    expect(result.fact?.text).toHaveLength(FIELD_FACTS_MAX_CHARS)
  })

  it('解析边界：缺 facts 段 / 缺 quotes 段 / 无引句 → 无效；弯引号与换行被抹平', () => {
    expect(parseFactsAnswer('facts: 只有事实', BODY)).toBeUndefined()
    expect(parseFactsAnswer('quotes: AAAAAAAAAA', BODY)).toBeUndefined()
    expect(parseFactsAnswer('facts: 事实\nquotes:', BODY)).toBeUndefined()
    // 引号拉直、空白折叠之后仍要能对上正文。
    expect(parseFactsAnswer('facts: 事实\nquotes: "AAAA AAAA"', 'AAAA   AAAA 其余正文')?.quotes)
      .toEqual([{ text: 'AAAA AAAA', verified: true }])
    expect(parseFactsAnswer('facts: 事实\nquotes: AAAA | AAAAA', BODY)?.quotes).toEqual([
      { text: 'AAAA', verified: true },
      { text: 'AAAAA', verified: true }
    ])
    // 正文里没有的引句：照样返回，只是标成未核实（不判无效）。
    expect(parseFactsAnswer('facts: 事实\nquotes: 不在正文里', BODY)?.quotes)
      .toEqual([{ text: '不在正文里', verified: false }])
  })

  it('提示词要求两段、原样抄写，并写明「不判断」', () => {
    expect(FACTS_SYSTEM).toContain('facts:')
    expect(FACTS_SYSTEM).toContain('quotes:')
    expect(FACTS_SYSTEM).toContain('VERBATIM')
    expect(FACTS_SYSTEM).toContain('do NOT judge')
  })
})

describe('token 预算：分系数、500 字步长截断、真实用量', () => {
  it('中文按更紧的系数估：同样 6000 字，中文估算 ≥ 英文的 2 倍（合并系数会红）', () => {
    const english = estimatedTokens('A'.repeat(6000))
    const chinese = estimatedTokens('中'.repeat(6000))
    expect(english).toBe(3000)
    expect(chinese).toBe(6000)
    expect(chinese / english).toBeGreaterThanOrEqual(2)
  })

  it('单问估算超 8k：按 500 字步长截正文，截到进预算为止', () => {
    // 60k 英文正文给方向问：一刀切不到位，按 500 字一格往下减。
    const built = fitMessages('direction', { ...base, body: 'A'.repeat(60_000) }, 60_000)
    expect(built.estimated).toBeLessThanOrEqual(FIELD_TOKEN_BUDGET.perCall)
    expect(built.truncatedChars).toBeGreaterThan(0)
    expect(built.truncatedChars % 500).toBe(0)
  })

  it('整条跑超预算：每问发出去的消息都在 8k 以内，且结果里带 truncated 表', async () => {
    const huge = { ...base, body: 'A'.repeat(60_000) }
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      strength: ['3'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...huge, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    for (const field of ['facts', 'direction', 'impactgrade', 'reason', 'title'] as const) {
      const sent = messages[field]![0]!
      const tokens = sent.reduce((sum, message) => sum + estimatedTokens(message.content), 0)
      expect(tokens, field).toBeLessThanOrEqual(FIELD_TOKEN_BUDGET.perCall)
    }
    expect(result.promptTokens.facts).toBe(100)
  })

  it('每问都记真实的 prompt_tokens（缺哪一问的用量就红）', async () => {
    const { call } = mockCall({
      direction: ['bearish | BTC | exploit'],
      strength: ['4'],
      reason: ['理由'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    for (const field of ['facts', 'direction', 'impactgrade', 'reason', 'title'] as const) {
      expect(result.promptTokens[field], field).toBe(100)
    }
  })
})

describe('受众标签（开放文本）与结论句形状', () => {
  it('受众问回什么就用什么：原样落进 result.audience', async () => {
    const { call } = mockCall({
      direction: ['bearish | BTC | exploit'],
      strength: ['4'],
      reason: ['偏空：ETF 连续净流出'],
      title: ['译文'],
      audience: ['做 ETH 合约的短线交易者']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // 不做词表匹配、不做归一：模型说什么就是什么。
    expect(result.audience).toBe('做ETH合约的短线交易者')
  })

  it('受众题面：必须是现实存在的机构/职业/群体，不许自造「X 者」，说不出回「无」', () => {
    // 2026-12-10 实测：它在造词（「港股做空主力」「日本通胀升温者」「亚洲夜盘」）。
    expect(AUDIENCE_SYSTEM).toContain('现实存在的机构、职业或群体名称')
    expect(AUDIENCE_SYSTEM).toContain('不许自造「X 者」')
    expect(AUDIENCE_SYSTEM).toContain('所有投资者')
    expect(AUDIENCE_SYSTEM).toContain('就回一个「无」')
    // 回「无」= 没有标签，不许把一个「无」字落库上屏。
    expect(parseAudienceAnswer('无')).toBeUndefined()
    expect(parseAudienceAnswer('没有')).toBeUndefined()
    expect(parseAudienceAnswer('拉美宏观基金')).toBe('拉美宏观基金')
  })

  it('受众超 12 字 → 在「的」处切成完整短语，不切出半句', async () => {
    const { call } = mockCall({
      direction: ['neutral | | other'],
      strength: ['3'],
      reason: ['中性：一般事件'],
      title: ['译文'],
      audience: ['这是一句十五个字的受众标签描述用来测截断']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // 切在「的」之前，切出来的是能读的短语；不是按字数硬切 12 个字。
    expect(result.audience).toBe('这是一句十五个字')
    expect(result.audience!.length).toBeLessThanOrEqual(FIELD_AUDIENCE_MAX_CHARS)
    expect(result.audience!.endsWith('的')).toBe(false)
  })

  it('12 字以内的完整短语原样保留（不许切得太早把短语切碎）', () => {
    // 「做ETH合约的短线交易者」11 字，是完整短语；早期按 10 字切会变成「做ETH合约」。
    expect(parseAudienceAnswer('做 ETH 合约的短线交易者')).toBe('做ETH合约的短线交易者')
    expect(parseAudienceAnswer('拉美宏观基金')).toBe('拉美宏观基金')
    // 以「的」结尾：剥掉尾巴那个「的」，标签不以「的」结尾。
    expect(parseAudienceAnswer('关注巴西对冲基金流动性的')).toBe('关注巴西对冲基金流动性')
  })

  it('受众答案以「的」结尾或为空 → 触发一次追问，追问的答案无条件采用', async () => {
    const calls: Record<string, string[]> = {
      audience: ['关注巴西对冲基金流动性的', '拉美宏观基金']
    }
    const sent: string[][] = []
    const call = (async (field: string, messages: readonly FieldQuestionMessage[]) => {
      const index = sent.filter((entry) => entry[0] === field).length
      sent.push([field, JSON.stringify(messages)])
      const text = calls[field]?.[index] ?? (field === 'direction' ? 'neutral | | other' : field === 'strength' ? '3' : '译文')
      return { ok: true as const, text, durationMs: 5 }
    }) as unknown as FieldCall
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.audience).toBe('拉美宏观基金')
    expect(result.audienceFollowUp).toBe('improved')
    // 受众这一问最多 2 次（首次 + 一次追问），第 3 次必须红。
    expect(sent.filter((entry) => entry[0] === 'audience')).toHaveLength(2)
  })

  it('追问后仍是「关注……的」→ 照用、不判失败、记 still-unclear（只留一条 warn）', async () => {
    const answer = ['关注巴西对冲基金流动性的', '关注巴西对冲基金流动性的']
    const call = (async (field: string) => {
      const text = field === 'audience'
        ? answer.shift() ?? '关注巴西对冲基金流动性的'
        : field === 'direction' ? 'neutral | | other' : field === 'strength' ? '3' : '译文'
      return { ok: true as const, text, durationMs: 5 }
    }) as unknown as FieldCall
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.audienceFollowUp).toBe('still-unclear')
    // 照用（只把结尾那个「的」剥掉），绝不因此把这条判成未评分。
    expect(result.audience).toBe('关注巴西对冲基金流动性')
    expect(result.polarity).toBe('neutral')
  })

  it('受众空/纯空白 → 不落标签，判定照写', async () => {
    const { call } = mockCall({
      direction: ['neutral | | other'],
      strength: ['3'],
      reason: ['中性：一般事件'],
      title: ['译文'],
      audience: ['   ']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.audience).toBeUndefined()
    expect(result.polarity).toBe('neutral')
  })

  it('受众结局三态：答了 / 空答 / 调用失败——不许糊成一个「没有」', async () => {
    const answered = await scoreWithFieldQuestions({ ...base, call: mockCall({
      direction: ['neutral | | other'], strength: ['3'], reason: ['中性：一般事件'], title: ['译文'],
      audience: ['做 ETH 合约的短线交易者']
    }).call })
    expect(answered.ok && answered.audienceState).toBe('answered')

    const empty = await scoreWithFieldQuestions({ ...base, call: mockCall({
      direction: ['neutral | | other'], strength: ['3'], reason: ['中性：一般事件'], title: ['译文'],
      audience: ['   ']
    }).call })
    expect(empty.ok && empty.audienceState).toBe('empty')
    expect(empty.ok && empty.polarity).toBe('neutral')

    // 调用本身失败（含预算/超时）：记那条具名码，不写成一个空标签。
    const failing = (async (field: string) => {
      if (field === 'audience') return { ok: false as const, errorCode: 'timeout', durationMs: 5 }
      const text = field === 'direction' ? 'neutral | | other' : field === 'strength' ? '3' : '译文'
      return { ok: true as const, text, durationMs: 5 }
    }) as unknown as FieldCall
    const failed = await scoreWithFieldQuestions({ ...base, call: failing })
    expect(failed.ok && failed.audienceState).toBe('failed:model-timeout')
    expect(failed.ok && failed.audience).toBeUndefined()
  })

  it('深读闸题面：默认否 + 必须答出影响谁/多大/改什么决定（字面断言）', () => {
    // 2026-12-11 两次放水：三条判据 57%、四条判据 86%（7 条样本）。看真库的「是」，
    // 理由全是「是否会导致…」「需进一步分析」——含糊被当成了理由。改成默认否 + 量级 + 具体决定。
    expect(DEEP_READ_SYSTEM).toContain('默认答案是「否」')
    expect(DEEP_READ_SYSTEM).toContain('影响谁：具体到 BTC/ETH 的价格或资金流')
    expect(DEEP_READ_SYSTEM).toContain('影响多大：答得出量级')
    expect(DEEP_READ_SYSTEM).toContain('答不出量级就回「否」')
    expect(DEEP_READ_SYSTEM).toContain('会改变什么决定：答得出一个具体决定')
    expect(DEEP_READ_SYSTEM).toContain('这类含糊说法**不算理由**')
    expect(DEEP_READ_SYSTEM).toContain('科普与入门')
    expect(DEEP_READ_SYSTEM).toContain('已经给出结论的通稿')
    expect(DEEP_READ_SYSTEM).toContain('必须带上第二句里的量级')
    // 反向：不许退回「四条同时满足」或「涉及主流资产或一大群读者」的放水口径。
    expect(DEEP_READ_SYSTEM).not.toContain('影响面涉及主流资产或一大群读者')
    expect(DEEP_READ_SYSTEM).not.toContain('四条**同时满足**')
  })

  it('深读答案解析：是/否/中英都收；认不出就是 unanswered（不是 no）', () => {
    expect(parseDeepReadAnswer('是')).toEqual({ verdict: 'yes' })
    expect(parseDeepReadAnswer('否')).toEqual({ verdict: 'no' })
    expect(parseDeepReadAnswer('是：牵涉两方且后果不明朗')).toEqual({ verdict: 'yes', reason: '牵涉两方且后果不明朗' })
    expect(parseDeepReadAnswer('否。例行公告')).toEqual({ verdict: 'no', reason: '例行公告' })
    expect(parseDeepReadAnswer('yes')).toEqual({ verdict: 'yes' })
    expect(parseDeepReadAnswer('no')).toEqual({ verdict: 'no' })
    expect(parseDeepReadAnswer('说不好')).toEqual({ verdict: 'unanswered' })
    expect(parseDeepReadAnswer('   ')).toEqual({ verdict: 'unanswered' })
    // 理由超 30 字截断，不因此改判。
    const long = parseDeepReadAnswer(`是：${'原因'.repeat(30)}`)
    expect(long.verdict).toBe('yes')
    expect(long.reason!.length).toBeLessThanOrEqual(30)
  })

  it('结论分隔符统一成「方向：事实」：模型给 |、，、不加分隔，落库都是同一种写法', () => {
    const norm = (text: string) => parseConclusionAnswer(text, 'bearish', 'zh-CN', stripTemplateTokens, 120)
    // 三种混着写的情况（2026-12-09 实测），统一成全角冒号；原文内容不动。
    expect(norm('偏空，AI融资审查加剧导致贷款 syndication 延误')).toBe('偏空：AI融资审查加剧导致贷款 syndication 延误')
    expect(norm('偏空 | Lumentum Holdings股价暴跌8.7%')).toBe('偏空：Lumentum Holdings股价暴跌8.7%')
    expect(norm('偏空—科技股受Nvidia担忧拖累')).toBe('偏空：科技股受Nvidia担忧拖累')
    expect(norm('偏空：本来就是冒号')).toBe('偏空：本来就是冒号')
    expect(norm('事实在前但没写方向词')).toBe('偏空：事实在前但没写方向词')
    // 英文同一套：分隔符是 ": "。
    expect(parseConclusionAnswer('bearish | ETF outflows', 'bearish', 'en-US', stripTemplateTokens, 120)).toBe('bearish: ETF outflows')
  })

  it('结论句形状：模型没写方向词 → 代码补在开头；已经写了就不重复', () => {
    expect(parseConclusionAnswer('ETF 连续净流出，抛压仍在', 'bearish', 'zh-CN', stripTemplateTokens, 120))
      .toBe('偏空：ETF 连续净流出，抛压仍在')
    expect(parseConclusionAnswer('偏空：ETF 连续净流出', 'bearish', 'zh-CN', stripTemplateTokens, 120))
      .toBe('偏空：ETF 连续净流出')
    expect(parseConclusionAnswer('An exchange was drained', 'bearish', 'en-US', stripTemplateTokens, 120))
      .toBe('bearish: An exchange was drained')
    expect(parseConclusionAnswer('   ', 'neutral', 'zh-CN', stripTemplateTokens, 120)).toBeUndefined()
  })
})
