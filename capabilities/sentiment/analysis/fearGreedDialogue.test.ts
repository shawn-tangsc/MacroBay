import { describe, expect, it, vi } from 'vitest'

import { triggerBriefLines, triggerBriefOf, type TriggerBriefEvidence } from '@platform/ai/analysis-run/prompt/triggerBrief'
import {
  runSessionDialogueForProfile,
  type SessionDialogueEngineFact,
  type SessionDialogueEngineInput,
  type SessionDialogueEngineOutcome
} from '@platform/ai/analysis-run/run/sessionDialogueEngine'

import { fearGreedBandLabels } from '../contracts'
import { fearGreedProfile } from './fearGreedProfile'
import { fearGreedSelfReview } from './selfReview'

/**
 * 寅虎六问的**编排层**判据（用户 2026-12-07 定：四层看情绪、没读的都要读）。
 *
 * 这份用例钉三件在配置里看不出来的行为：
 * 1. **只带该问切片**：多路证据那一问带得到稳定币 / ETF 当日净流 / 舆情，价格印证那一问拿不到它们，
 *    指数与偏斜也不再挤在第一问；
 * 2. **非骨架问失败只缺自己那一段**：多路证据那一问失败，整条照发，缺口写在该段，价格印证仍在；
 * 3. **骨架问失败整条失败**：第 1 问拿不到就不发布半截。
 */
type FactIn = SessionDialogueEngineFact

const fact = (metric: string, value: string | number, unit: string | null = null, subject = 'market'): FactIn => ({
  metric,
  value,
  unit,
  observedAt: '2026-12-07T00:00:00.000Z',
  asOf: '2026-12-07T00:00:00.000Z',
  subject,
  sourceLabel: '快照',
  factId: `f-${metric}`,
  evidenceRefId: `e-${metric}`
})

/** 一次运行能切到的读数：四层里用得到的那几条。 */
const FACTS: readonly FactIn[] = [
  fact('fear-greed-index', 6, 'score'),
  fact('fear-greed-band', 'extreme-fear'),
  fact('fear-greed-previous-band', 'fear'),
  fact('fear-greed-change-points', -15, 'points'),
  fact('fear-greed-band-streak-days', 3, 'days'),
  fact('option-skew-risk-reversal-points', 17.9, 'points', 'BTC'),
  fact('funding-rate-percent', 0.01, 'percent', 'BTC'),
  fact('etf-net-flow-usd', -12000000, 'USD', 'BTC'),
  fact('current-usd', 160000000000, 'USD', 'stablecoins'),
  fact('news-sentiment', 'negative'),
  fact('price-return-24h', -3.2, 'percent', 'BTC'),
  fact('price-return-3d', -5.1, 'percent', 'BTC')
]

const ANSWERS: Readonly<Record<string, string>> = {
  previous: '指数 6，落在极度恐惧档；比上一份降了 15 点，是换了档，这档里连续待了 3 天。',
  judgement: '六路：指数在极度恐惧、保费走高、费率 0.01% 偏紧、ETF 当日净流出、稳定币水平下降、舆情偏空；其中费率与舆情分歧。',
  divergence: '价格 24 小时跌 3.2%、3 天跌 5.1%：跌了才怕。',
  expectation: '阶段：出清。看到指数回到中性档、保费收窄才算转折。',
  plan: '这份情绪对持仓意味着先别加。\n建议：先不动，等确认。\n避免：不追第一根放量。',
  chip: '方向：偏空｜置信度：中'
}

/** 只取「这一问可用的读数」那一段：前面几问的答案会带着别的读数，不能拿来判切片。 */
function readingsOf(content: string): string {
  const marker = '## 这次可用的读数（冻结切片，可直接引用）'
  const at = content.indexOf(marker)
  return at === -1 ? '' : content.slice(at)
}

/** 每轮消息按题面认问：题面改了这里跟着改（认不出就落空，用例会红）。 */
function questionIdOf(message: string): string | undefined {
  if (message.includes('现在是什么状态')) return 'previous'
  if (message.includes('六路证据一致吗')) return 'judgement'
  if (message.includes('价格有没有印证')) return 'divergence'
  if (message.includes('现在处在什么阶段')) return 'expectation'
  if (message.includes('该怎么做')) return 'plan'
  if (message.includes('只回答一行')) return 'chip'
  return undefined
}

function harness(
  invokeText: SessionDialogueEngineInput['invokeText'],
  extras: Readonly<{ triggerEvidence?: TriggerBriefEvidence; facts?: readonly FactIn[]; review?: string }> = {}
) {
  /**
   * 自审那一回合（第六问之后的额外一次调用）默认回 `pass`，让既有用例只测它们各自那件事；
   * 要测 `fixed` / `unresolved` 的用 `review` 覆盖。
   */
  type InvokeText = NonNullable<SessionDialogueEngineInput['invokeText']>
  const reviewed: InvokeText = vi.fn(async (request: Parameters<InvokeText>[0]) => {
    const content = request.messages.map(message => message.content).join('\n')
    if (content.includes('审自己写的这四段')) {
      return { ok: true as const, text: extras.review ?? '{"verdict":"pass","issues":[]}' }
    }
    return invokeText === undefined ? { ok: false as const, errorCode: 'text-invoker-missing' } : invokeText(request)
  })
  const triggerEntries = triggerBriefOf({ evidence: extras.triggerEvidence ?? null, language: 'zh-CN' })
  const triggerBrief = triggerEntries === undefined ? undefined : triggerBriefLines({
    entries: triggerEntries,
    language: 'zh-CN',
    ruleName: () => undefined,
    clock: iso => iso.slice(11, 16)
  })
  const facts = extras.facts ?? FACTS
  return runSessionDialogueForProfile({
    runId: 'mi-ar-fear-greed',
    asOf: '2026-12-07T00:00:00.000Z',
    facts: [...facts],
    evidenceRefs: [],
    language: 'zh-CN',
    profile: fearGreedProfile,
    signal: undefined,
    now: () => '2026-12-07T00:00:00.000Z',
    timeoutMs: 30_000,
    directionTerms: ['偏多', '偏空', '震荡', '暂不判断', '信号冲突'],
    metricName: metric => metric,
    valueName: (metric, value) => (metric === 'fear-greed-band' || metric === 'fear-greed-previous-band')
      && typeof value === 'string'
      ? fearGreedBandLabels[value as keyof typeof fearGreedBandLabels]
      : undefined,
    selfReview: fearGreedSelfReview,
    ...(triggerBrief === undefined
      ? {}
      : { triggerBrief, triggerBriefQuestionIds: fearGreedProfile.triggerBriefQuestionIds }),
    invokeText: reviewed,
  })
}

function sectionOf(
  result: SessionDialogueEngineOutcome,
  key: 'previous' | 'judgement' | 'expectation' | 'plan'
): string {
  if (result.kind !== 'ok') return ''
  return (fearGreedProfile.narrative.sections.find(section => section.key === key)?.from ?? [])
    .map(id => result.answers[id] ?? '')
    .join('\n\n')
}

describe('寅虎六问：每问只带自己那一层读数', () => {
  it('多路证据问拿得到稳定币、ETF 当日与舆情，价格问拿不到它们，指数与偏斜不再挤在第一问', async () => {
    const asked: Record<string, string> = {}
    const result = await harness(vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
      const content = messages.map((message) => message.content).join('\n')
      const id = questionIdOf(content) ?? 'unknown'
      asked[id] = content
      return { ok: true as const, text: ANSWERS[id] ?? '' }
    }))
    expect(result.kind).toBe('ok')

    // 第一问：水平与时间结构；偏斜与价格都不在这里。
    expect(readingsOf(asked.previous!)).toContain('fear-greed-index')
    expect(readingsOf(asked.previous!)).not.toContain('current-usd')
    expect(readingsOf(asked.previous!)).not.toContain('option-skew-risk-reversal-points')
    // 段里不许出现名词标签：这条规则写进每一段的散文契约（不是句式正则）。
    // 那句「第一个词不许是…」已不在题面（2026-12-15 按现行问法对齐）：
    // 现口径是不给词表、只给「这一段写什么」，禁令本身会把词塞给模型（用户 2026-12-07）。
    expect(asked.judgement).toContain('## 前面几问已经确认的读数')
    // 第二问：六路证据里此前没读的那几路都进得来。
    // 稳定币那一路的行是「stablecoins 当前值 …」：词表只译指标名，主语与取值照原样（已知粗糙点）。
    expect(readingsOf(asked.judgement!)).toContain('current-usd')
    expect(readingsOf(asked.judgement!)).toContain('etf-net-flow-usd')
    expect(readingsOf(asked.judgement!)).toContain('news-sentiment')
    expect(readingsOf(asked.judgement!)).not.toContain('price-return-24h')
    // 第三问：只有两条价格窗口。
    expect(readingsOf(asked.divergence!)).toContain('price-return-24h')
    expect(readingsOf(asked.divergence!)).toContain('price-return-3d')
    expect(readingsOf(asked.divergence!)).not.toContain('current-usd')
    // 四段：多路证据与价格印证合成同一段（合成在记录层，不在编排层）。
    if (result.kind !== 'ok') return
    expect(sectionOf(result, 'judgement')).toContain('六路：')
    expect(sectionOf(result, 'judgement')).toContain('跌了才怕')
    expect(result.sessionPlan?.suggested).toBe('先不动，等确认。')
  })

  it('多路证据那一问失败只缺那一段，整条照发，价格印证仍在', async () => {
    const result = await harness(vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
      const id = questionIdOf(messages.map((message) => message.content).join('\n')) ?? 'unknown'
      if (id === 'judgement') return { ok: false as const, errorCode: 'provider-error' }
      return { ok: true as const, text: ANSWERS[id] ?? '' }
    }))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.answers.judgement).toContain('这次没拿到')
    expect(sectionOf(result, 'judgement')).toContain('这次没拿到')
    expect(sectionOf(result, 'judgement')).toContain('跌了才怕')
  })

  it('第一问是唯一骨架：它失败整条失败，不发布半截', async () => {
    const result = await harness(vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
      const id = questionIdOf(messages.map((message) => message.content).join('\n')) ?? 'unknown'
      if (id === 'previous') return { ok: false as const, errorCode: 'provider-error' }
      return { ok: true as const, text: ANSWERS[id] ?? '' }
    }))
    expect(result).toEqual({ kind: 'failed', questionId: 'previous', reason: 'provider-error' })
  })
})

describe('六路证据那一问的口径（用户 2026-12-09 真机：符号读反、ETF 归属混、名单自相矛盾）', () => {
  const judgement = fearGreedProfile.questions.find(question => question.id === 'judgement')!

  it('asks for the raw value and sign first, and states plus/minus as the rule', () => {
    expect(judgement.zh).toContain('先写这条读数的原始值与符号')
    expect(judgement.zh).toContain('正号＝流入')
    expect(judgement.zh).toContain('负号＝流出')
    expect(judgement.zh).toContain('不许把负号说成流入')
  })

  it('requires ETFs split by asset, never one word for both legs', () => {
    expect(judgement.zh).toContain('ETF 必须按资产分开报')
    expect(judgement.zh).toContain('BTC、ETH 各自报当日与 5 日')
    expect(judgement.zh).toContain('不许把一条腿的数说成另一条腿')
  })

  it('lets the agreement list cite only legs already given a direction', () => {
    expect(judgement.zh).toContain('只许引用你刚在前面报过方向的那几路')
    expect(judgement.zh).toContain('前面说偏弱的不许出现在「偏强」里')
  })
})

describe('自审回合（用户 2026-12-09）：三种结局都不许拦发布', () => {
  const run = async (review: string) => harness(vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
    const content = messages.map(message => message.content).join('\n')
    const id = questionIdOf(content) ?? 'unknown'
    return { ok: true as const, text: ANSWERS[id] ?? '' }
  }), { review })

  it('fixed: the corrected section replaces the old one and the count is recorded', async () => {
    const corrected = '仍按出清判断——指数 6 分、连续 25 天，偏斜已回落到 13.7。'
    const result = await run(JSON.stringify({ verdict: 'fixed', issues: [{ where: 'expectation', what: '缺了偏斜', corrected }] }))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.narrative.expectation).toBe(corrected)
    expect(result.selfReview).toMatchObject({ verdict: 'fixed', correctedCount: 1 })
  })

  it('unresolved: still publishes, with the self-check sentence in the verdict section', async () => {
    const result = await run(JSON.stringify({ verdict: 'unresolved', issues: [{ where: 'judgement', what: '符号说反' }], notes: '稳定币读数与正文冲突' }))
    // 关键防回归：这里必须是 ok，不许因为自审没过就判失败。
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.narrative.expectation).toContain('未通过自检：稳定币读数与正文冲突')
    expect(result.selfReview).toMatchObject({ verdict: 'unresolved', issueCount: 1, correctedCount: 0 })
  })

  it('pass: the four sections go out exactly as written', async () => {
    const result = await run('{"verdict":"pass","issues":[]}')
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.narrative.expectation).not.toContain('未通过自检')
    expect(result.selfReview).toMatchObject({ verdict: 'pass', issueCount: 0 })
  })
})

describe('寅虎第一问要交代「刚刚发生了什么」', () => {
  const evidence = {
    signalCount: 1,
    signals: [{
      severity: 'high' as const,
      observedAt: '2026-12-07T00:00:00.000Z',
      window: { unit: 'calendar-days' as const, amount: 1, upperBoundMs: 1_800_000 },
      values: { observedMove: -49, crossedBucket: 1, thresholdPoints: 5, absoluteFloorPoints: 15 },
      moduleId: 'fear-greed' as const,
      ruleId: 'fear-greed-index-move',
      asset: null
    }]
  }

  it('puts the ledger reading into the first question only', async () => {
    const asked: Record<string, string> = {}
    await harness(vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
      const content = messages.map((message) => message.content).join('\n')
      const id = questionIdOf(content) ?? 'unknown'
      asked[id] = content
      return { ok: true as const, text: ANSWERS[id] ?? '' }
    }), { triggerEvidence: evidence as never })

    // 第一问：跳幅与「跨了一档」都在，阈值一个数都不印（阈值是规则参数，不进正文）。
    // 小节名 2026-12-15 起是「触发背景」（原「触发证据」；口径不变，只换标题）。
    expect(asked.previous).toContain('## 触发背景')
    expect(asked.previous).toContain('恐惧贪婪指数跳幅 -49点')
    expect(asked.previous).toContain('情绪跨了一档')
    expect(asked.previous).not.toContain('触发阈值')
    // 别的问不塞这一段：塞了模型会把触发值说成自己读到的最新价。
    expect(asked.judgement).not.toContain('## 触发背景')
  })

  it('renders fact values as reader words, never the kebab identifier', async () => {
    // 2026-12-07 真机 mi-ar-29558f9a：正文写「档位 extreme-fear」——模型是从提示里那条事实的**值**抄的。
    const asked: Record<string, string> = {}
    await harness(vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
      const content = messages.map((message) => message.content).join('\n')
      const id = questionIdOf(content) ?? 'unknown'
      asked[id] = content
      return { ok: true as const, text: ANSWERS[id] ?? '' }
    }))

    const readings = readingsOf(asked.previous!)
    expect(readings).toContain('极端恐惧')
    expect(readings).toContain('fear-greed-previous-band')
    expect(readings).toContain('恐惧')
    // kebab 一个字都不许进模型可读的文本。
    expect(asked.previous).not.toContain('extreme-fear')
  })

  it('names the missing window in the question that asked for it (no silent 24-hour-only answer)', async () => {
    // 2026-12-07 真机：快照里 price-return-3d 一条都没有，价格那问只剩 24 小时，正文只能写「接不上」。
    // 判据：缺哪一档就在那一问的提示里点名（读者可读名），不是静默。
    const asked: Record<string, string> = {}
    // 真机形状：24 小时有、3 天这一条快照里没有。
    const without3d = FACTS.filter(fact => fact.metric !== 'price-return-3d')
    await harness(vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
      const content = messages.map((message) => message.content).join('\n')
      const id = questionIdOf(content) ?? 'unknown'
      asked[id] = content
      return { ok: true as const, text: ANSWERS[id] ?? '' }
    }), { facts: without3d as never })

    expect(asked.divergence).toContain('## 这次**没给到**的读数')
    expect(asked.divergence).toContain('price-return-3d')
    // 没问这一档的问不许挂这条（挂了模型会去解释一个它没被要求的缺口）。
    expect(asked.judgement).not.toContain('price-return-3d')
  })

  it('injects nothing at all when a manual run has no trigger reading', async () => {
    const asked: Record<string, string> = {}
    await harness(vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
      const content = messages.map((message) => message.content).join('\n')
      const id = questionIdOf(content) ?? 'unknown'
      asked[id] = content
      return { ok: true as const, text: ANSWERS[id] ?? '' }
    }))

    // 手动发起：没有「刚刚发生了什么」可写，所以一段触发读数都不注入……
    expect(asked.previous).not.toContain('## 触发背景')
    // ……而且**不许**把「没有触发读数」当成一句话塞进正文（用户 2026-12-07 二次纠正）。
    expect(asked.previous).not.toContain('这次是读者手动发起的，账本里没有触发读数')
    expect(asked.previous).not.toContain('没拿到触发证据')
    // 题面本身非空：两态与禁令的措辞由配置承担，这里只钉「不注入任何触发段」这一条行为。
    expect(asked.previous?.trim().length ?? 0).toBeGreaterThan(0)
  })
})
