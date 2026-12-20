import { describe, expect, it, vi } from 'vitest'

import { capitalProfile } from '../analysis-runtime/analysisSessionProfiles'
import { runSessionOpenDialogueForRun, type SessionDialogueExecutionInput } from '../analysis-runtime/analysisSessionDialogueExecution'
import { dialogueRecordOf } from '../analysis-runtime/analysisSessionDialogueRecord'
import { sessionNarrativeBodyOf } from '../analysis-runtime/analysisSessionDialoguePrototype'

/**
 * 资金面（未羊）真的能跑成多轮问答（2026-12-06 规格）。
 *
 * 这一段钉四件读者能看到的事：
 * 1. 五问 + 芯片都问了，且**只问自己那一份读数**（切片按白名单切）；
 * 2. 时间轴那一行（也是推送第一行）是**第一问的首句**——「钱在往哪走」，不是动作句；
 * 3. 四段用资金面自己的四个标题，不套盘口那套；
 * 4. 「钱在进还是出」拿不到＝整条失败；「接下来盯什么」拿不到＝只缺那一段。
 */
const AS_OF = '2026-12-06T12:00:00.000Z'

type FactIn = SessionDialogueExecutionInput['facts'][number]
const fact = (metric: string, value: number, unit: string, subject: string, observedAt = AS_OF): FactIn => ({
  metric, value, unit, observedAt, asOf: AS_OF, subject, sourceLabel: '资金面', factId: `f-${metric}-${subject}`, evidenceRefId: `e-${metric}-${subject}`
})

/** 两条腿各自的数：稳定币美元金额（快照里没有百分比）、ETF 逐日净流与 5/20 日累计、价格与背离判定。 */
const FACTS: readonly FactIn[] = [
  fact('current-usd', 300_000_000_000, 'USD', '稳定币'),
  fact('change-1d-usd', -1_800_000_000, 'USD', '稳定币'),
  fact('change-7d-usd', -4_200_000_000, 'USD', '稳定币'),
  fact('etf-net-flow-usd', -500_000_000, 'USD', 'BTC', '2026-12-05T00:00:00.000Z'),
  fact('etf-net-flow-usd', -200_000_000, 'USD', 'ETH', '2026-12-05T00:00:00.000Z'),
  fact('etf-net-flow-5d-usd', -1_500_000_000, 'USD', 'BTC'),
  fact('price-return-24h', -1.2, 'percent', 'BTC'),
  fact('divergence-flows-price', 1, 'count', 'divergence')
]

const ANSWERS: Readonly<Record<string, string>> = {
  flow: '稳定币总供给 3000 亿美元，最近一个完整 UTC 日减少 18 亿美元。ETF 截至 2026-12-05 净流出 5 亿美元，两条腿同向。',
  persistence: '是持续的：7 日与 5 日累计都在流出，长窗口跟上了当日。',
  divergence: '价格只回落一点，现货却在流出，这次判出背离；只按这次读数说，不推断价格往哪走。',
  watch: '接下来只看稳定币总供给与 ETF 净流的下一轮方向。',
  plan: '局面是钱在离开。\n建议：分批建仓，不追第一天的大额流出。\n避免：不要在流出未止时满仓。',
  chip: '方向：偏空｜置信度：中'
}

function asker(overrides: Readonly<Record<string, string>> = {}, missing: readonly string[] = []) {
  return vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
    // 只看「这一问」那一段：前面几问的答案会一起带进来，整段匹配会把上一问当成这一问
    // （资金面第三问的括号里就出现过「钱在进还是在出」这种字样）。
    const asked = messages.map(message => message.content).join('\n').split('## 这一问：').pop() ?? ''
    const id = asked.includes('两条腿分开说') ? 'flow'
      : asked.includes('这是持续还是一次性的') ? 'persistence'
        : asked.includes('资金流和价格是否背离') ? 'divergence'
          : asked.includes('接下来盯什么') ? 'watch'
            : asked.includes('该怎么做') ? 'plan' : 'chip'
    if (missing.includes(id)) return { ok: false as const, errorCode: 'timeout' }
    return { ok: true as const, text: overrides[id] ?? ANSWERS[id] ?? '' }
  })
}

function run(invokeText: ReturnType<typeof asker>) {
  return runSessionOpenDialogueForRun({
    runId: 'mi-ar-capital', asOf: AS_OF, facts: [...FACTS], evidenceRefs: [],
    language: 'zh-CN', profile: capitalProfile, signal: undefined,
    now: () => AS_OF, invokeText
  })
}

describe('资金面五问：走未羊这档', () => {
  it('五问加芯片都问到，时间轴那一行是第一问首句，四段用资金面自己的标题', async () => {
    const ask = asker()
    const result = await run(ask)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(Object.keys(result.answers).sort()).toEqual(['chip', 'divergence', 'flow', 'persistence', 'plan', 'story', 'watch'])
    expect(ask).toHaveBeenCalledTimes(7)

    const record = dialogueRecordOf({ dialogue: result, profile: capitalProfile })
    // 时间轴那一行＝第一问首句（不含 ETF 那半句），芯片落偏空。
    expect(record.value.conclusion.summary).toBe('稳定币总供给 3000 亿美元，最近一个完整 UTC 日减少 18 亿美元。')
    expect(record.direction).toBe('bearish')
    // 四段属于资金面这一档，标题由记录里的 kind 决定。
    expect(record.value.sessionNarrative.kind).toBe('capital')
    expect(record.value.sessionNarrative.previous).toContain('稳定币总供给')
    expect(record.value.sessionNarrative.judgement).toContain('是持续的')
    expect(record.value.sessionNarrative.expectation).toContain('背离')

    // 时间轴那行正文用资金面的四个标题，不出现盘口的「过去 8 小时」。
    // 记录里的四段在契约上是 `Record<string, unknown>`（别的档形状不同），这里按已存的四段快照读回。
    // 契约上四段是 `Record<string, unknown>`（各档形状不同）：这里先按 unknown 过一手再读回，
    // 否则 `as` 会被 TS 判成「两边毫不相干」的误转。
    const body = sessionNarrativeBodyOf(record.value as unknown as Parameters<typeof sessionNarrativeBodyOf>[0])
    expect(body?.startsWith('钱在往哪走')).toBe(true)
    expect(body).toContain('是持续还是一次性')
    expect(body).toContain('背离与接下来')
    expect(body).toContain('建议：分批建仓')
    expect(body).not.toContain('过去 8 小时')
  })

  it('「钱在进还是出」拿不到就整条失败，不发布半截', async () => {
    const result = await run(asker({}, ['flow']))
    expect(result.kind).toBe('failed')
    if (result.kind !== 'failed') return
    expect(result.questionId).toBe('flow')
  })

  it('「接下来盯什么」拿不到只缺那一段，其余照发且写缺口句', async () => {
    const result = await run(asker({}, ['watch']))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const record = dialogueRecordOf({ dialogue: result, profile: capitalProfile })
    expect(record.value.sessionNarrative.expectation).toContain('这次没拿到')
    // 背离那半句仍在：一段由两问拼成，缺一问不吞掉另一问。
    expect(record.value.sessionNarrative.expectation).toContain('背离')
  })
})
