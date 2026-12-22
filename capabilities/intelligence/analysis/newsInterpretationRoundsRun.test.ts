import { readFileSync } from 'node:fs'

import { describe, expect, it, vi } from 'vitest'

import { newsRoundQuestions } from '@capabilities/intelligence'

import type { EvidenceSnapshot } from '@capabilities/briefing/browser'
import { newsBrevityRules, runNewsInterpretationRounds as capabilityRunNewsInterpretationRounds } from '@capabilities/intelligence'
import { mergeAnalysisModelVocabulary } from '@capabilities/shared-contracts'
import { newsAudienceFollowUpQuestion } from '@capabilities/intelligence'
import { resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'

const analysisModelVocabulary = mergeAnalysisModelVocabulary({
  subject: { BTC: 'BTC' },
  metric: { 'etf-net-flow-usd': 'ETF 净流入', 'funding-rate-percent': '资金费率' }
})

const runNewsInterpretationRounds = (input: Parameters<typeof capabilityRunNewsInterpretationRounds>[0]) =>
  capabilityRunNewsInterpretationRounds({ ...input, vocabulary: input.vocabulary ?? analysisModelVocabulary })

/**
 * 新闻解读四轮问答的执行器（用户 2026-12-09）：不再要 JSON，也不再因「不是 JSON」判失败。
 *
 * 钉四件：一问一次调用（共 4 次）；题面里没有 JSON 要求；纯文本答案能组稿；
 * 只有「一次都没答出来」才失败，且码不是 invalid-json。
 */
const snapshot = {
  id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf: '2026-12-09T02:00:00.000Z',
  dataCutoff: '2026-12-09T02:00:00.000Z', snapshotHash: 'h', profileId: 'p',
  facts: [
    {
      factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1', metric: 'news-sentiment', domain: 'sentiment',
      subject: 'BTC', subjectLabel: 'Binance moves 248,600 bitcoin', value: 'bearish · strength 4/5｜title｜quote',
      observedAt: '2026-12-09T01:40:00.000Z'
    },
    { factId: 'f1', evidenceRefId: 'ev-1', metric: 'etf-net-flow-usd', domain: 'capital', subject: 'BTC', value: -2.92, unit: 'percent', observedAt: '2026-12-09T00:00:00.000Z' },
    { factId: 'f2', evidenceRefId: 'ev-2', metric: 'funding-rate-percent', domain: 'funding', subject: 'BTC', value: 0.01, unit: 'percent', observedAt: '2026-12-09T01:00:00.000Z' }
  ],
  evidenceRefs: [{ evidenceRefId: 'news:item-1' }, { evidenceRefId: 'ev-1' }, { evidenceRefId: 'ev-2' }],
  sourceHealth: [], createdAt: '2026-12-09T02:00:00.000Z', policyVersion: 'p',
  trigger: { source: 'intelligence-item', itemId: 'item-1', factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1' }
} as unknown as EvidenceSnapshot

const answers = [
  '币安因公钥暴露，把约 24.86 万枚比特币转入新钱包。',
  'A：印证，价格没跟着涨，抛压没有兑现\nB：否证，ETF 还在净流出\nZ：编号不在清单里',
  '影响 BTC 现货与托管信心，经交易所净流出传导，一天内可见。',
  '若 ETF 净流转正，这个判断不成立。',
  '「做 ETH 合约的短线交易者」',
  '交易所损失约 986 万美元，持币人账面亏损，影响按周。'
]

const SCORE_PASS_ANSWER = ['S1=2 | 测试', 'S2=2 | 测试', 'S3=1 | 测试', 'S4=1 | 测试', 'S5=2 | 测试', 'systemic=否', 'sensitivity=中'].join('\n')
const SCORE_HIGH_ANSWER = ['S1=3 | 测试', 'S2=3 | 测试', 'S3=2 | 测试', 'S4=2 | 测试', 'S5=3 | 测试', 'systemic=是', 'sensitivity=高'].join('\n')

describe('四轮问答执行器', () => {
  it('第一问是申猴权重评分：分数不够就停在第一问，后面几问一次都不问', async () => {
    const asked: string[] = []
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      asked.push(question)
      if (question.includes('权重评分')) {
        return { ok: true as const, text: ['S1=0 | 无金额', 'S2=0 | 单一项目', 'S3=0 | 一次性', 'S4=0 | 日常', 'S5=0 | 超过72小时', 'systemic=否', 'sensitivity=低'].join('\n') }
      }
      return { ok: true as const, text: '不该被问到' }
    })
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-low', snapshot, invokeText, language: 'zh-CN' })
    expect(outcome).toMatchObject({ ok: false, errorCode: 'news-score-below-threshold', calls: 1 })
    expect(invokeText).toHaveBeenCalledTimes(1)
    expect(asked[0]).toContain('权重评分')
  })

  it('asks four questions once each, over plain text, and assembles the record', async () => {
    const sent: string[] = []
    const invokeText = vi.fn(async (request: { taskId: string; messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      for (const message of request.messages) sent.push(message.content)
      // 按问句分派（问的影响排在读数之前，不能再用下标猜）。
      const text = question.includes('发生了什么') ? answers[0]!
        : question.includes('影响哪个资产') ? answers[2]!
          : question.includes('印证') ? answers[1]!
            : question.includes('这个判断就不成立') ? answers[3]!
              : question.includes('经济影响') ? answers[5]!
                : answers[4]!
      return { ok: true as const, text }
    })
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-1', snapshot, invokeText, language: 'zh-CN', eventTimeText: '本周四', sourceLabel: '币安广场'
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    // 一问一次：正文五问 + 经济影响 + 转深评 = 七次调用（用户 2026-12-13 加第七问）。
    expect(invokeText).toHaveBeenCalledTimes(7)
    expect(outcome.calls).toBe(7)
    // 题面里不再要求任何 JSON 结构（这次要拆掉的就是它）；系统提示里那句「不要输出 JSON」不算要求。
    for (const text of sent) {
      expect(text).not.toContain('"what"')
      expect(text).not.toContain('字段结构')
      expect(text).not.toContain('JSON 对象')
    }
    // 三段正文都来自纯文本答案，且编号对不上的 Z 只记录不出错。
    expect(outcome.paragraphs.summary).toContain('币安')
    expect(outcome.paragraphs.change).toContain('印证')
    expect(outcome.paragraphs.causalChain).toContain('不成立')
    expect(outcome.ignoredLetters).toEqual(['Z'])
    // 受众按开放回答收（12 字上限、去掉包裹引号）。
    expect(outcome.audienceText).toBe('做 ETH 合约的短线交易者')
    // 第一问的权重评分随正文一起落进判读记录（后续素材行/推送门槛都读它）。
    expect(outcome.body.magnitude).toMatchObject({ score: 22, magnitude: 6 })
    // 方向沿用评分极性（触发事实开头），不编。
    expect(outcome.body.outlook.direction).toBe('bearish')
    // 传导与作废条件**分成两格**（2026-12-12）：抽屉要单独画「什么情况作废」一块，
    // 早先作废句被拼进 mechanism，界面只能切句子——那是拿句式判语义，禁的。
    expect(outcome.body.outlook.mechanism).toContain('影响')
    expect(outcome.body.outlook.mechanism).not.toContain('不成立')
    expect(outcome.body.outlook.invalidationText).toContain('不成立')
    // 第七问（用户 2026-12-13）：经济影响单独一段，写进 outlook，不混进其它字段。
    expect(outcome.body.outlook.economicImpactText).toContain('986 万美元')
    // 「这条新闻是什么」那一块按 `action` 画：actor 恒空是**约定**（2026-12-12 用户拍定，
    // 不为一个字段多问一次模型），不许因为它空就把整块藏起来。
    expect(outcome.body.what.actor).toBe('')
    expect(outcome.body.what.action.length).toBeGreaterThan(0)
    // 缺口恒空 = 没算，不是「确实没有」：这一块在内容页上先不出现。
    expect(outcome.body.gaps).toEqual([])
  })

  it('leaves the invalidation block absent when the model wrote no condition', async () => {
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      const text = question.includes('发生了什么') ? answers[0]!
        : question.includes('影响哪个资产') ? answers[2]!
          : question.includes('印证') ? answers[1]!
            : question.includes('这个判断就不成立') ? '   '
              : answers[4]!
      return { ok: true as const, text }
    })
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-2', snapshot, invokeText, language: 'zh-CN' })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.outlook.invalidationText).toBeUndefined()
    expect(outcome.body.outlook.mechanism).not.toContain('；')
  })

  /**
   * 真样本夹具（Chief 2026-12-12 指派）：那条真库判读（`mi-ar-0b21185d`）的
   * 作废句是「…这个判断就不成立。」，早先它被拼进 `mechanism`，详情页的「传导」就会带上
   * 「不成立」。这里用它逐字跑一遍：传导只留第 3 问那一句，作废句只进 `invalidationText`。
   */
  it('keeps the real invalidation sentence out of the transmission cell', async () => {
    const realTransmission = '影响 ETH 现货的成交与申赎通道：FETH 这类产品连续赎回时，授权参与者会卖出底层 ETH 并调整对冲敞口；这种影响反映在日频资金流上，当天收盘到次日披露就能看到。'
    // 真库原句（`outlook.mechanism` 拆分前把它和方向一起塞在同一格）。
    const realInvalidation = '下一个交易日 ETH 现货 ETF 合计净流转正，或者富达 FETH 恢复净申购并盖过赎回；又或者发行商披露，这批赎回属于单一客户换仓而非持续撤资。出现以上任一情况，这个判断就不成立。'
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      const text = question.includes('发生了什么') ? '灰度以太坊迷你信托单日净流出 290 万美元。'
        : question.includes('印证') ? 'A：印证，价格没跟着涨'
          : question.includes('影响哪个资产') ? realTransmission
            : question.includes('这个判断就不成立') ? realInvalidation
              : question.includes('值不值得转成深评') ? '否'
                : 'ETH 现货持有者'
      return { ok: true as const, text }
    })
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-real-1', snapshot, invokeText, language: 'zh-CN' })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.outlook.mechanism).toContain('影响 ETH 现货的成交与申赎通道')
    for (const word of ['不成立', '失效', '作废']) expect(outcome.body.outlook.mechanism).not.toContain(word)
    expect(outcome.body.outlook.mechanism).not.toContain(realInvalidation)
    expect(outcome.body.outlook.invalidationText).toContain('这个判断就不成立')
  })

  it('fails only when the model answered nothing — never because it is not JSON', async () => {
    const failing = vi.fn(async () => ({ ok: false as const, errorCode: 'timeout' }))
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-1', snapshot, invokeText: failing, language: 'zh-CN' })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.errorCode).toBe('timeout')
    expect(outcome.errorCode).not.toBe('invalid-json')
    expect(outcome.calls).toBe(0)
  })

  it('uses an answer wrapped in code fences as-is', async () => {
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      const text = question.includes('发生了什么') ? '```\n某公司宣布裁员。\n```'
        : question.includes('印证') ? 'A：印证，价格没动'
          : question.includes('影响哪个资产') ? '影响现货，经 ETF 净流传导。'
            : question.includes('失效') ? '跌破 60,000 就不成立'
              : '现货持有者'
      return { ok: true as const, text }
    })
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-1', snapshot, invokeText, language: 'zh-CN' })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.paragraphs.summary).toBe('某公司宣布裁员。')
  })
})

describe('唯一的失败条件是「没有输出」', () => {
  it('fails with a named no-output code when all four answers are blank', async () => {
    const blank = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      return { ok: true as const, text: question.includes('权重评分') ? SCORE_PASS_ANSWER : '   ' }
    })
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-1', snapshot, invokeText: blank, language: 'zh-CN' })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.errorCode).toBe('news-no-output')
    expect(outcome.errorCode).not.toBe('invalid-json')
  })

  it('does not even ask the deep-review question when the magnitude is below the systemic tier', async () => {
    // 判据自己筛，不靠配额（Chief 2026-12-13）：量级不到系统性档 → 直接「否」，连问都不问。
    const asked: string[] = []
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      asked.push(question)
      const text = question.includes('发生了什么') ? answers[0]!
        : question.includes('影响哪个资产') ? answers[2]!
          : question.includes('印证') ? answers[1]!
            : question.includes('这个判断就不成立') ? answers[3]!
              : answers[4]!
      return { ok: true as const, text }
    })
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-mag8', snapshot, invokeText, language: 'zh-CN' })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(asked.some(question => question.includes('转成深评'))).toBe(false)
    expect(outcome.body.deepReview).toEqual({ transfer: false })
  })

  it('asks the deep-review question at the systemic tier, and keeps a plain "no" as no', async () => {
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_HIGH_ANSWER }
      const text = question.includes('发生了什么') ? answers[0]!
        : question.includes('影响哪个资产') ? answers[2]!
          : question.includes('印证') ? answers[1]!
            : question.includes('这个判断就不成立') ? answers[3]!
              : question.includes('转成深评') ? '否'
                : answers[4]!
      return { ok: true as const, text }
    })
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-mag9', snapshot, invokeText, language: 'zh-CN' })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.deepReview).toEqual({ transfer: false })
  })

  it('never parses JSON on the new path (no validation import)', () => {
    // 新路径不经过 `newsValidation`：JSON 解析与为 JSON 服务的形状校验随 JSON 一起退役。
    const source = readFileSync(new URL('./newsInterpretationRoundsRun.ts', import.meta.url), 'utf8')
    expect(source).not.toContain('validateNewsInterpretation')
    expect(source).not.toContain('JSON.parse')
    expect(source).not.toContain('invalid-json')
  })
})

describe('受众：答成「……的」就追问一次（用户 2026-12-09）', () => {
  const base = { runId: 'mi-ar-1', snapshot, language: 'zh-CN' as const }

  it('asks once more when the answer is not a group name, and uses the second answer', async () => {
    const asked: string[] = []
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      asked.push(question)
      if (question === newsAudienceFollowUpQuestion) return { ok: true as const, text: '拉美宏观基金' }
      if (question.includes('发生了什么')) return { ok: true as const, text: '日银表态。' }
      if (question.includes('影响哪个资产')) return { ok: true as const, text: '影响日元。' }
      if (question.includes('印证')) return { ok: true as const, text: 'A：印证，ETF 净流入' }
      if (question.includes('这个判断就不成立')) return { ok: true as const, text: '若 ETF 转净流出，判断不成立。' }
      if (question.includes('经济影响')) return { ok: true as const, text: '损失约 1 亿日元，出口商受益，影响按周。' }
      if (question.includes('值不值得转成深评')) return { ok: true as const, text: '否' }
      return { ok: true as const, text: '关注巴西对冲基金流动性的' }
    })
    const outcome = await runNewsInterpretationRounds({ ...base, invokeText })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    // 追问恰好一次：5 问正文 + 经济影响 + 1 次追问 + 1 次转深评 = 8 次。
    expect(invokeText).toHaveBeenCalledTimes(8)
    expect(asked).toContain(newsAudienceFollowUpQuestion)
    expect(outcome.audienceText).toBe('拉美宏观基金')
    expect(outcome.audienceText?.endsWith('的')).toBe(false)
  })

  it('adopts a still-unclear follow-up answer without asking a third time', async () => {
    let audienceCalls = 0
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      if (question.includes('发生了什么')) return { ok: true as const, text: '日银表态。' }
      if (question.includes('影响哪个资产')) return { ok: true as const, text: '影响日元。' }
      if (question.includes('印证')) return { ok: true as const, text: 'A：印证，ETF 净流入' }
      if (question.includes('这个判断就不成立')) return { ok: true as const, text: '若 ETF 转净流出，判断不成立。' }
      if (question.includes('值不值得转成深评')) return { ok: true as const, text: '否' }
      if (question.includes('经济影响')) return { ok: true as const, text: '损失约 1 亿日元，出口商受益，影响按周。' }
      audienceCalls += 1
      return { ok: true as const, text: audienceCalls === 1 ? '关注巴西对冲基金流动性的' : '关注巴西流动性的人群的' }
    })
    const outcome = await runNewsInterpretationRounds({ ...base, invokeText })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    // 第 3 次必须不发生：受众这一问最多 2 次。
    expect(audienceCalls).toBe(2)
    expect(outcome.audienceText?.endsWith('的')).toBe(false)
  })
})

/**
 * 第 6 问：要不要转深评（Chief 2026-12-12，深评选题包的硬前置）。
 * 只记申猴自己的判断：是 → 带模型原话理由（≤20 字是题面约束，代码不截断）；
 * 否 → 不带理由；答不成是/否 → 整格缺席。
 */
describe('转深评：是 / 否 / 说不清', () => {
  const base = { runId: 'mi-ar-1', snapshot, language: 'zh-CN' as const }
  const answersWith = (deepReview: string) => vi.fn(async (request: { messages: readonly { content: string }[] }) => {
    const question = request.messages.at(-1)!.content
    if (question.includes('权重评分')) return { ok: true as const, text: SCORE_HIGH_ANSWER }
    const text = question.includes('发生了什么') ? '日银表态。'
      : question.includes('印证') ? 'A：印证，ETF 净流入'
        : question.includes('影响哪个资产') ? '影响日元。'
          : question.includes('这个判断就不成立') ? '若 ETF 转净流出，判断不成立。'
            : question.includes('值不值得转成深评') ? deepReview
              : '拉美宏观基金'
    return { ok: true as const, text }
  })

  it('keeps the model reason whole — 20 characters is a prompt constraint, not a code cut', async () => {
    // 22:35 真机那条（mi-ar-86eeda5c）的 q7 原话：原来被 slice(0, 20) 切在「这一价」。
    const modelAnswer = '是。这组数据里，1,733 倍与 26 美元这一价位对不上，需要 OG 查充值'
    const outcome = await runNewsInterpretationRounds({ ...base, invokeText: answersWith(modelAnswer) })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.deepReview).toBeDefined()
    expect(outcome.body.deepReview).toMatchObject({ transfer: true })
    const reason = (outcome.body.deepReview as { reason?: string }).reason ?? ''
    expect(reason).toBe('这组数据里，1,733倍与26美元这一价位对不上，需要OG查充值')
    expect(reason.length).toBeGreaterThan(20)
    expect(reason).toContain('需要OG查充值')
  })

  it('records 否 with no reason at all', async () => {
    const outcome = await runNewsInterpretationRounds({ ...base, invokeText: answersWith('否，这条已经说清楚了') })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.deepReview).toEqual({ transfer: false })
  })

  it('leaves the field absent when the answer is neither 是 nor 否', async () => {
    const outcome = await runNewsInterpretationRounds({ ...base, invokeText: answersWith('不太好说，得再看看') })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body).not.toHaveProperty('deepReview')
  })
})

/**
 * 会话被切断的**事后诊断**（Chief 2026-12-13）：第 2 问起，回答与题面的读数名/标题/事实词
 * 一个都不沾 → 记一行 `MI_NEWS_ROUND_DETACHED`。只记日志：不判失败、不重问、不改正文。
 *
 * 夹具用真库那三行的原始回答（00:16–00:23 本地，多问链中途换 part 导致后面答成寒暄）。
 */
/** 健康回答：每一问都沾着题面给过的读数名或事实（标题讲币安转币）。 */
function answerForTest(question: string): string {
  if (question.includes('发生了什么')) return '币安把约 24.86 万枚比特币转入新钱包。'
  if (question.includes('印证')) return 'A：印证，BTC 永续 持仓量 24 小时下降'
  if (question.includes('影响哪个资产')) return '影响 BTC 现货与永续盘口。'
  if (question.includes('这个判断就不成立')) return '若 BTC 现货 ETF 净流转正则不成立。'
  if (question.includes('值不值得转成深评')) return '否'
  return '现货持有者'
}

describe('会话切断诊断（只记日志）', () => {
  const sinkOf = () => {
    const lines: string[] = []
    setAnalysisDiagnosticLog((_level, _event, fields) => {
      const line = (fields as { line?: string } | undefined)?.line
      if (line !== undefined) lines.push(line)
    })
    return lines
  }

  it('logs MI_NEWS_ROUND_DETACHED when a later question is answered without ever seeing the first message', async () => {
    const lines = sinkOf()
    try {
      const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
        const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
        // 第 2 问落进没有前文的新会话：答成了跟自己上下文对话的样子。
        if (question.includes('印证')) return { ok: true as const, text: '我手上没看到「上面」那列读数，先翻一下自己这边的上下文，别瞎接。' }
        return { ok: true as const, text: answerForTest(question) }
      })
      const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-detached', snapshot, invokeText, language: 'zh-CN' })
      // 诊断不改判：这一条照样出稿。
      expect(outcome.ok).toBe(true)
      const detached = lines.filter(line => line.includes('MI_NEWS_ROUND_DETACHED'))
      expect(detached).toHaveLength(1)
      expect(JSON.parse(detached[0]!)).toMatchObject({ runId: 'mi-ar-detached', q: 4 })
    } finally {
      resetAnalysisDiagnosticLog()
    }
  })

  it('stays silent on a healthy run, and on a short answer that names nothing', async () => {
    const lines = sinkOf()
    try {
      const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
        const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
        if (question.includes('印证')) return { ok: true as const, text: '都不沾。' }
        return { ok: true as const, text: answerForTest(question) }
      })
      await runNewsInterpretationRounds({ runId: 'mi-ar-healthy', snapshot, invokeText, language: 'zh-CN' })
      expect(lines.filter(line => line.includes('MI_NEWS_ROUND_DETACHED'))).toEqual([])
    } finally {
      resetAnalysisDiagnosticLog()
    }
  })
})

describe('规则与读数只发一次（用户 2026-12-11 截图）', () => {
  const artSnapshot = (): EvidenceSnapshot => ({
    ...snapshot,
    facts: [
      { ...snapshot.facts[0]!, subjectLabel: '艺术品代币化团队在拍卖场上试水', value: 'neutral · strength 2/5｜艺术品代币化｜' },
      ...snapshot.facts.slice(1)
    ],
    trigger: { ...(snapshot.trigger as object), factId: 'triggered-news:item-1' }
  } as unknown as EvidenceSnapshot)

  it('sends the rules and the readings list once, in the first message only', async () => {
    const messages: Array<readonly { role: string; content: string }[]> = []
    const invokeText = vi.fn(async (request: { messages: readonly { role: string; content: string }[] }) => {
      messages.push(request.messages)
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      const text = question.includes('发生了什么') ? '一件事。'
        : question.includes('影响哪个资产') ? '影响现货。'
          : question.includes('印证') ? 'A 印证' : question.includes('不成立') ? '若转负则不成立。' : '现货持有者'
      return { ok: true as const, text }
    })
    await runNewsInterpretationRounds({ runId: 'mi-ar-1', snapshot, invokeText, language: 'zh-CN' })
    const flat = messages.flat().map(message => message.content).join('\n')
    expect(flat.match(/你是加密市场的新闻解读器/gu)).toHaveLength(1)
    expect(flat.match(/本次可用的盘面读数如下/gu)).toHaveLength(1)
    // 第一条之外的每条都只有一条消息（不再带系统提示）。
    for (const turn of messages.slice(1)) expect(turn).toHaveLength(1)
    // 后续问里不出现规则特征串。
    for (const turn of messages.slice(1)) expect(turn[0]!.content).not.toContain('你是加密市场的新闻解读器')
  })

  it('gives no readings to a news item that has nothing to do with crypto or macro', async () => {
    const sent: string[] = []
    const invokeText = vi.fn(async (request: { messages: readonly { role: string; content: string }[] }) => {
      const __scoreQuestion = request.messages[request.messages.length - 1]!.content
      if (__scoreQuestion.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      sent.push(request.messages.map(message => message.content).join('\n'))
      return { ok: true as const, text: ['1) 一件事。', '2) 影响拍卖。', '3) 都不沾', '4) 若流拍则不成立。', '5) 收藏家'].join('\n') }
    })
    await runNewsInterpretationRounds({ runId: 'mi-ar-1', snapshot: artSnapshot(), invokeText, language: 'zh-CN' })
    // 清单跟着「问读数」那一问走（2026-12-14）：没有相关读数时，那一问里明写「这次没有可用读数」，
    // 不让模型自己得出「这轮对话里没列过读数」这种结论。
    const readingsTurn = sent.find(turn => turn.includes('印证'))!
    expect(readingsTurn).toContain('这次没有可用读数')
    expect(readingsTurn).not.toContain('etf-net-flow-usd')
    expect(readingsTurn).not.toContain('funding-rate-percent')
    // 第一问不再夹读数清单（整条分析只贴一次，贴给真正要核对的那一问）。
    expect(sent[0]).not.toContain('这次没有可用读数')
  })
})

/**
 * 2026-12-11 真机：当天 25 条新闻分析死在 `analysis-storage-failed`，明细码
 * `news-interpretation-paragraphs-empty`。「四问都有字」与「三段都非空」之间没有桥：
 * 读数那一问答成「都不沾」（或答了话但没用编号）时，`change` 就拼成空串，落库前的关口直接抛。
 *
 * 口径（团队原则「先问，再判」+「拼接不是闸」）：
 * - 答案里有字就**用它的原话**填这一段，不因为「没有编号」把整条解读判死；
 * - 某一问回空 → **再问一次**（每问最多一次），不把空回答当结论；
 * - 再问还是空 → 具名 `news-no-output:<段>`，绝不落到 `analysis-storage-failed`。
 */
describe('空段不许把一条解读判死（2026-12-11）', () => {
  const base = { runId: 'mi-ar-1', snapshot, language: 'zh-CN' as const }

  it('keeps the readings paragraph when the answer carries no numbered judgement', async () => {
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      const text = question.includes('发生了什么') ? '币安因公钥暴露把 24.86 万枚比特币转入新钱包。'
        : question.includes('印证') ? '这几条读数都不沾：ETF 净流出是上周的事，资金费率也没动。'
          : question.includes('影响哪个资产') ? '影响现货与托管信心。'
            : question.includes('不成立') ? '若 ETF 净流转正则不成立。' : '现货持有者'
      return { ok: true as const, text }
    })
    const outcome = await runNewsInterpretationRounds({ ...base, invokeText })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    // 原话照用（不判定、不改写），第二段非空。
    expect(outcome.paragraphs.change.trim().length).toBeGreaterThan(0)
    expect(outcome.paragraphs.change).toContain('ETF 净流出')
    expect(outcome.paragraphs.summary.trim().length).toBeGreaterThan(0)
    expect(outcome.paragraphs.causalChain.trim().length).toBeGreaterThan(0)
  })

  it('asks a blank question once more and uses the second answer', async () => {
    const asked: string[] = []
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      if (question.includes('发生了什么')) {
        asked.push(question)
        // 第一次回空，第二次才答。
        return { ok: true as const, text: asked.length === 1 ? '   ' : '币安把比特币转入新钱包。' }
      }
      const text = question.includes('印证') ? 'A：印证，价格没动'
        : question.includes('影响哪个资产') ? '影响现货。'
          : question.includes('不成立') ? '若流正则不成立。'
            : question.includes('经济影响') ? '涉及金额未披露，现货持有者承担，影响按天。' : '现货持有者'
      return { ok: true as const, text }
    })
    const outcome = await runNewsInterpretationRounds({ ...base, invokeText })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    // 只重问一次：五问正文 + 经济影响 + 一次重问 + 一次转深评 = 8 次。
    expect(invokeText).toHaveBeenCalledTimes(8)
    expect(outcome.paragraphs.summary).toContain('币安把比特币转入新钱包')
  })

  it('names the missing section instead of leaving an empty paragraph', async () => {
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      if (question.includes('印证')) return { ok: true as const, text: '   ' }
      const text = question.includes('发生了什么') ? '一件事。'
        : question.includes('影响哪个资产') ? '影响现货。'
          : question.includes('不成立') ? '若流正则不成立。' : '现货持有者'
      return { ok: true as const, text }
    })
    const outcome = await runNewsInterpretationRounds({ ...base, invokeText })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.errorCode).toBe('news-no-output')
    expect(outcome.detailCode).toBe('news-no-output:change')
  })
})


describe('第七问「经济影响」的题面自检（用户 2026-12-13）', () => {
  it('题面要求三小项，且不出现方向词、不出现「注意风险」这类空话', () => {
    const questions = newsRoundQuestions({ options: [], title: '某条新闻' })
    const prompt = questions.economicImpact
    expect(prompt).toContain('涉及多少钱')
    expect(prompt).toContain('影响谁的账本')
    expect(prompt).toContain('影响持续多久')
    // 这些词只许以「禁止」的形式出现：出现方向词的每一行都必须带否定，否则就是让模型写它。
    for (const line of prompt.split('\n')) {
      if (!/偏多|偏空|中性|注意风险|值得关注/u.test(line)) continue
      expect(line).toMatch(/不要|不许|不写/u)
    }
    // 没有金额时不许编：题面必须明说这一点。
    expect(prompt).toContain('不许编')
  })
})

describe('读数跟进读数那一问 · 三小项受众 · 压短三条（用户 2026-12-14）', () => {
  it('读数清单贴在「问读数」那一条消息里，一行一条「指标 = 值（时点）」，第一问不夹', async () => {
    const turns: string[] = []
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const __scoreQuestion = request.messages[request.messages.length - 1]!.content
      turns.push(request.messages.map(message => message.content).join('\n'))
      if (__scoreQuestion.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      return { ok: true as const, text: '答。' }
    })
    await runNewsInterpretationRounds({ runId: 'mi-ar-1', snapshot, invokeText, language: 'zh-CN' })
    const readingsTurn = turns.find(turn => turn.includes('印证'))!
    expect(readingsTurn).toContain('本次可用的盘面读数如下')
    // 一行一条、形如「A. 指标 = 值（时点 UTC）」；编号只由 A/B/C 承担，不再叠一层序号。
    const lines = readingsTurn.split('\n').filter(line => /^[A-Z]\. /u.test(line))
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) {
      expect(line).toMatch(/^[A-Z]\. .+ = .+（\d{2}-\d{2} \d{2}:\d{2} UTC）$/u)
    }
    // 第一问不夹清单：整条分析只贴一次，贴给真正要核对的那一问。
    expect(turns[0]).not.toContain('本次可用的盘面读数如下')
  })

  it('受众三小项：按 | 切进记录，缺的那一项只缺那一项', async () => {
    let audienceAnswer = 'ETH 合约短线客 | 无 | 做市商，价差扩大，接货成本更低'
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      if (question.includes('跟谁有关')) return { ok: true as const, text: audienceAnswer }
      if (question.includes('发生了什么')) return { ok: true as const, text: '币安把 24 万枚比特币转入新钱包。' }
      if (question.includes('影响哪个资产')) return { ok: true as const, text: '影响 BTC 现货。' }
      if (question.includes('印证')) return { ok: true as const, text: '都不沾' }
      if (question.includes('这个判断就不成立')) return { ok: true as const, text: '若净流转正。' }
      if (question.includes('经济影响')) return { ok: true as const, text: '涉及约 1 亿美元，持仓人账面承压，影响按周。' }
      return { ok: true as const, text: '是' }
    })
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-1', snapshot, invokeText, language: 'zh-CN' })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.audience).toEqual({
      cared: 'ETH 合约短线客',
      benefited: '做市商，价差扩大，接货成本更低'
    })
    // 「谁最关心」仍是评分库 audience_tag 的来源（同一个值）。
    expect(outcome.audienceText).toBe('ETH 合约短线客')
    audienceAnswer = ''
  })

  it('压短三条逐字进题面（系统提示），且题面没有让模型自己数句子的实现痕迹', async () => {
    const turns: string[] = []
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const __scoreQuestion = request.messages[request.messages.length - 1]!.content
      turns.push(request.messages.map(message => message.content).join('\n'))
      if (__scoreQuestion.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      return { ok: true as const, text: '答。' }
    })
    await runNewsInterpretationRounds({ runId: 'mi-ar-1', snapshot, invokeText, language: 'zh-CN' })
    const first = turns[0]!
    for (const rule of newsBrevityRules) expect(first).toContain(rule)
    expect(first).toContain('每段只做一件事')
    expect(first).toContain('每段不超过两句')
    expect(first).toContain('导语不重复标题')
  })
})

describe('对比基线接线（用户 2026-12-14 批的第 ② 条）', () => {
  const snapshotWithTwoPeriods = {
    ...snapshot,
    facts: [
      ...(snapshot as unknown as { facts: readonly unknown[] }).facts,
      // 同域 + 同主语 + 同指标 + 同单位，时点更早的一条：这就是「上一期」。
      { factId: 'f0', evidenceRefId: 'ev-0', metric: 'etf-net-flow-usd', domain: 'capital', subject: 'BTC', value: -4.0, unit: 'percent', observedAt: '2026-12-08T00:00:00.000Z' }
    ],
    evidenceRefs: [
      ...(snapshot as unknown as { evidenceRefs: readonly unknown[] }).evidenceRefs,
      { evidenceRefId: 'ev-0' }
    ]
  } as unknown as EvidenceSnapshot

  const run = async (input: EvidenceSnapshot) => {
    const turns: string[] = []
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const __scoreQuestion = request.messages[request.messages.length - 1]!.content
      if (__scoreQuestion.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      turns.push(request.messages.map(message => message.content).join('\n'))
      return { ok: true as const, text: '答。' }
    })
    await runNewsInterpretationRounds({ runId: 'mi-ar-1', snapshot: input, invokeText, language: 'zh-CN' })
    return turns.find(turn => turn.includes('印证'))!
  }

  it('有上一期：同一行里给出「上一期 … 变动 …」，差值由代码算、符号正确', async () => {
    const turn = await run(snapshotWithTwoPeriods)
    const line = turn.split('\n').find(candidate => /^[A-Z]\. .*ETF/u.test(candidate))!
    expect(line).toContain('上一期')
    expect(line).toContain('变动 +1.08%')
    expect(line).toContain('间隔 1 天')
    // 整批里有可比的一条时，不再印「这次没有可对比的上一期」。
    expect(turn).not.toContain('这次没有可对比的上一期')
  })

  it('资金费率这类小百分数在题面里不印成 0%（按量级留位数）', async () => {
    const fundingSnapshot = {
      ...snapshot,
      facts: [
        ...(snapshot as unknown as { facts: readonly unknown[] }).facts,
        { factId: 'fund-old', evidenceRefId: 'ev-old', metric: 'funding-rate-percent', domain: 'funding', subject: 'BTC', value: 0.002353, unit: 'percent', observedAt: '2026-12-08T08:00:00.000Z' }
      ],
      evidenceRefs: [...(snapshot as unknown as { evidenceRefs: readonly unknown[] }).evidenceRefs, { evidenceRefId: 'ev-old' }]
    } as unknown as EvidenceSnapshot
    const turn = await run(fundingSnapshot)
    const line = turn.split('\n').find(candidate => /^[A-Z]\. .*资金费率/u.test(candidate))!
    expect(line).toContain('= +0.01%（')
    expect(line).toContain('上一期 +0.0024%')
    expect(line).toContain('变动 +0.0076%')
    // 两位小数那一份会把它印成 0%——题面里不许出现这种丢精度的行。
    expect(line).not.toContain('= 0%')
    expect(line).not.toContain('+0%')
  })

  it('没有上一期：明写「这次没有可对比的上一期」，读数行里不出现「上一期 / 变动」，也不拿 0 顶', async () => {
    const turn = await run(snapshot)
    expect(turn).toContain('这次没有可对比的上一期')
    const readingLines = turn.split('\n').filter(line => /^[A-Z]\. /u.test(line))
    expect(readingLines.length).toBeGreaterThan(0)
    for (const line of readingLines) {
      expect(line).not.toContain('上一期')
      expect(line).not.toContain('变动')
    }
    expect(turn).not.toMatch(/上一期 0/u)
  })
})

describe('上一期优先来自历史库（用户 2026-12-14 批，Chief 派）', () => {
  const runWith = async (readingHistory?: (query: unknown) => unknown) => {
    const turns: string[] = []
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const __scoreQuestion = request.messages[request.messages.length - 1]!.content
      if (__scoreQuestion.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      turns.push(request.messages.map(message => message.content).join('\n'))
      return { ok: true as const, text: '答。' }
    })
    await runNewsInterpretationRounds({
      runId: 'mi-ar-1', snapshot, invokeText, language: 'zh-CN',
      ...(readingHistory === undefined ? {} : { readingHistory: readingHistory as never })
    })
    return turns.find(turn => turn.includes('印证'))!
  }

  it('传了 lookup：上一期取自历史库，而不是快照里的那条', async () => {
    const queries: Array<Record<string, unknown>> = []
    const turn = await runWith((query) => {
      queries.push(query as Record<string, unknown>)
      return { value: 0.002353, observedAt: '2026-12-08T08:00:00.000Z', unit: 'percent' }
    })
    // 逐条读数问一次；有历史序列的（资金费率）必须带对指标、标的与「严格早于现值」的时刻。
    const funding = queries.find(query => query.metric === 'funding-rate-percent')
    expect(funding).toMatchObject({ subject: 'BTC', before: '2026-12-09T01:00:00.000Z' })
    const line = turn.split('\n').find(candidate => /^[A-Z]\. .*资金费率/u.test(candidate))!
    expect(line).toContain('上一期 +0.0024%（12-08 08:00 UTC')
    expect(line).toContain('变动 +0.0076%')
  })

  it('lookup 给了但查不到 → 退回快照同期观测（不在历史库里硬凑）', async () => {
    const turn = await runWith(() => undefined)
    // 这条样本的读数是单期的：历史库也没有，就明写无可对比。
    expect(turn).toContain('这次没有可对比的上一期')
  })

  it('没有 lookup（老调用路径）→ 行为不变，退回快照同期观测', async () => {
    const turn = await runWith(undefined)
    expect(turn).toContain('这次没有可对比的上一期')
  })
})

describe('硬时效线（用户 2026-12-14）：第 1 问回来就判，过期当场停', () => {
  const runWith = async (options: Readonly<{ factsAnswer: string; eventKind?: string; publishedAt?: string }>) => {
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) return { ok: true as const, text: SCORE_PASS_ANSWER }
      if (question.includes('发生了什么')) return { ok: true as const, text: options.factsAnswer }
      return { ok: true as const, text: '答。' }
    })
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-1', snapshot, invokeText, language: 'zh-CN',
      ...(options.eventKind === undefined ? {} : { eventKind: options.eventKind }),
      publishedAt: options.publishedAt ?? '2026-12-09T01:40:00.000Z'
    })
    return { outcome, calls: invokeText.mock.calls.length }
  }

  it('① 事件 3 天前、类别普通 → 不判读、后续问零调用、码 event-stale', async () => {
    const { outcome, calls } = await runWith({ factsAnswer: '事件发生在 2026-12-06 00:00 UTC，资金被取走。', eventKind: 'exploit' })
    expect(calls).toBe(2)
    expect(outcome).toMatchObject({ ok: false, errorCode: 'event-stale' })
    if (outcome.ok) return
    expect(outcome.detailCode).toContain('不能：事件已过时效')
    expect(outcome.detailCode).toContain('距今')
  })

  it('② 事件 6 天前、类别 policy → 照常判读（7 天窗口）', async () => {
    const { outcome, calls } = await runWith({ factsAnswer: '政策于 2026-12-03 00:00 UTC 发布。', eventKind: 'policy' })
    expect(calls).toBe(7)
    expect(outcome.ok).toBe(true)
  })

  it('③ 事件 8 天前、类别 policy → 拦（超过 7 天）', async () => {
    const { outcome, calls } = await runWith({ factsAnswer: '政策于 2026-12-01 00:00 UTC 发布。', eventKind: 'policy' })
    expect(calls).toBe(2)
    expect(outcome).toMatchObject({ ok: false, errorCode: 'event-stale' })
  })

  it('④ 事件时间未知 → 照常判读，并记一笔「未知」', async () => {
    const { outcome, calls } = await runWith({ factsAnswer: '一名用户把种子短语交给了冒充客服的人。', eventKind: 'exploit' })
    expect(calls).toBe(7)
    expect(outcome.ok).toBe(true)
  })

  it('⑤ 事件 1 小时前 → 照常判读', async () => {
    const { outcome, calls } = await runWith({ factsAnswer: '事件发生在 2026-12-09 01:00 UTC。', eventKind: 'exploit' })
    expect(calls).toBe(7)
    expect(outcome.ok).toBe(true)
  })

  it('发布时刻已经超出窗口、又没有事件时间 → 按过期处理（发布时刻当上限）', async () => {
    const { outcome, calls } = await runWith({
      factsAnswer: '一名用户把种子短语交给了冒充客服的人。',
      eventKind: 'exploit',
      publishedAt: '2026-12-04T00:00:00.000Z'
    })
    expect(calls).toBe(2)
    expect(outcome).toMatchObject({ ok: false, errorCode: 'event-stale' })
  })
})

/**
 * 第一问入参（2026-12-20 真库事故）：
 * - 两条 fear-greed correction 被当作新闻评分，第一问题面标题为空、无 itemId → 模型七项全留空的
 *   `score-missing`；入参必须先给 itemId/标题回退，两者都没有时预检失败、不烧模型调用。
 * - Anglo American 那条模型答 `S1= | 原文没有金额…`，解析拼不出分；解析仍严格，但缺项要
 *   **同一问再问一次**（最多一次），仍缺才是 `score-missing`，detail 指出缺哪项。
 */
describe('第一问：入参回退与缺项重问', () => {
  const answerAll = (scoreAnswer: (attempt: number) => string) => {
    let attempts = 0
    return vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) {
        attempts += 1
        return { ok: true as const, text: scoreAnswer(attempts) }
      }
      const text = question.includes('发生了什么') ? answers[0]!
        : question.includes('影响哪个资产') ? answers[2]!
          : question.includes('印证') ? answers[1]!
            : question.includes('这个判断就不成立') ? answers[3]!
              : question.includes('经济影响') ? answers[5]!
                : answers[4]!
      return { ok: true as const, text }
    })
  }

  it('缺标题且缺 itemId：预检具名失败，0 次模型调用', async () => {
    const inputless = { ...snapshot, facts: [], evidenceRefs: [], trigger: undefined } as unknown as EvidenceSnapshot
    const invokeText = vi.fn(async () => ({ ok: true as const, text: '不该被问到' }))
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-noinput', snapshot: inputless, invokeText, language: 'zh-CN' })
    expect(outcome).toMatchObject({ ok: false, errorCode: 'news-input-missing', detailCode: 'missing-title-and-item-id', calls: 0 })
    expect(invokeText).not.toHaveBeenCalled()
  })

  it('第一问题面带 itemId 与标题回退（标题不在 subjectLabel 时用快照里的标题段）', async () => {
    const facts = [{ ...snapshot.facts[0]!, subjectLabel: '', value: 'bearish｜Anglo American’s Los Bronces Copper Mine Ordered to Halt Operations for 10 Days After Leaks' }]
    const withTitleInValue = { ...snapshot, facts: [...facts, ...snapshot.facts.slice(1)] } as unknown as EvidenceSnapshot
    let scoringQuestion = ''
    const invokeText = answerAll(() => SCORE_PASS_ANSWER)
    const wrapped = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      if (question.includes('权重评分')) scoringQuestion = question
      return invokeText(request)
    })
    await runNewsInterpretationRounds({ runId: 'mi-ar-title', snapshot: withTitleInValue, invokeText: wrapped, language: 'zh-CN' })
    expect(scoringQuestion).toContain('Anglo American’s Los Bronces Copper Mine')
    expect(scoringQuestion).toContain('item-1')
  })

  it('S1 留空 → 同一问再问一次；第二次给齐 S1=0 后继续，原话不默认成 0', async () => {
    const incomplete = ['S1= | 原文没有金额，只写了去年约 16.5 万吨铜产量', 'S2=2 | 测试', 'S3=0 | 测试', 'S4=1 | 测试', 'S5=2 | 测试', 'systemic=否', 'sensitivity=中'].join('\n')
    const invokeText = answerAll((attempt) => attempt === 1 ? incomplete : SCORE_PASS_ANSWER)
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-reask', snapshot, invokeText, language: 'zh-CN' })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    // 7 问 + 第一问重问一次 = 8 次调用。
    expect(invokeText).toHaveBeenCalledTimes(8)
    expect(outcome.body.magnitude).toMatchObject({ s1: 2, score: 22, magnitude: 6 })
    // 重问只发问题本身（不带系统提示），并指出缺 S1。
    const retry = invokeText.mock.calls[1]![0] as { messages: readonly { role: string; content: string }[] }
    expect(retry.messages).toHaveLength(1)
    expect(retry.messages[0]!.content).toContain('S1')
    expect(retry.messages[0]!.content).toContain('权重评分')
  })

  it('再问一次仍缺 S1 → score-missing 且 detail 指明缺哪项', async () => {
    const incomplete = ['S1= | 原文没有金额', 'S2=2 | 测试', 'S3=0 | 测试', 'S4=1 | 测试', 'S5=2 | 测试', 'systemic=否', 'sensitivity=中'].join('\n')
    const invokeText = answerAll(() => incomplete)
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-still-missing', snapshot, invokeText, language: 'zh-CN' })
    expect(outcome).toMatchObject({ ok: false, errorCode: 'news-score-below-threshold', detailCode: 'score-missing:s1', calls: 2 })
    expect(invokeText).toHaveBeenCalledTimes(2)
  })
})
