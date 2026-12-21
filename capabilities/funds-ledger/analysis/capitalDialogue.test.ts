import { describe, expect, it, vi } from 'vitest'

import {
  runSessionDialogueForProfile,
  type SessionDialogueEngineFact
} from '@platform/ai/analysis-run/run/sessionDialogueEngine'

import { capitalProfile, capitalNarrativeSectionLabels } from './capitalProfile'

/**
 * 资金面（未羊）多轮问答（原产品 analysis-runtime/analysisSessionCapitalDialogue 迁回本包）。
 *
 * 经平台 `runSessionDialogueForProfile` 跑资金面档：问面/白名单/四段归属归本包，对话引擎归平台。
 * 守四件读者能看到的事：七问都问且只问自己的读数；四段用资金面自己的标题；「钱在进还是出」
 * 拿不到整条失败；「接下来盯什么」拿不到只缺那一段。
 */
const AS_OF = '2026-12-06T12:00:00.000Z'
const DIRECTIONS = ['偏多', '偏空', '震荡', '暂不判断', '信号冲突'] as const

const fact = (metric: string, value: number, unit: string, subject: string, observedAt = AS_OF): SessionDialogueEngineFact => ({
  metric, value, unit, observedAt, asOf: AS_OF, subject, sourceLabel: '资金面',
  factId: `f-${metric}-${subject}`, evidenceRefId: `e-${metric}-${subject}`
})

const FACTS: readonly SessionDialogueEngineFact[] = [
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
  watch: '接下来只看稳定币总供给与 ETF 净流方向。',
  plan: '局面是钱在离开。\n建议：分批建仓，不追第一天的大额流出。\n避免：不要在流出未止时满仓。',
  chip: '方向：偏空｜置信度：中'
}

function asker(overrides: Readonly<Record<string, string>> = {}, missing: readonly string[] = []) {
  return vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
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
  return runSessionDialogueForProfile({
    runId: 'mi-ar-capital', asOf: AS_OF, facts: [...FACTS], evidenceRefs: [],
    language: 'zh-CN', profile: capitalProfile, signal: undefined,
    directionTerms: DIRECTIONS,
    metricName: metric => metric,
    now: () => AS_OF,
    timeoutMs: 30_000,
    invokeText
  })
}

describe('资金面五问：走未羊这档', () => {
  it('七问都问到，四段用资金面自己的标题，方向芯片读得出偏空', async () => {
    const ask = asker()
    const result = await run(ask)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(Object.keys(result.answers).sort()).toEqual(['chip', 'divergence', 'flow', 'persistence', 'plan', 'story', 'watch'])
    expect(ask).toHaveBeenCalledTimes(7)
    expect(result.profileId).toBe('capital')
    const answers = result.answers
    const section = (key: 'previous' | 'judgement' | 'expectation' | 'plan'): string =>
      (capitalProfile.narrative.sections.find(entry => entry.key === key)?.from ?? [])
        .map(id => answers[id] ?? '')
        .join('\n')
    // 四段按本档 `narrative.sections` 取答案（不靠引擎对通用 id 的默认映射）。
    expect(section('previous')).toContain('稳定币总供给 3000 亿美元')
    expect(section('judgement')).toContain('是持续的')
    expect(section('expectation')).toContain('背离')
    expect(section('plan')).toContain('建议：分批建仓')
    expect(answers.chip).toContain('偏空')
    expect(result.narrative.direction).toBe('偏空')
    // 四段标题属于资金面这一档，不是盘口那套「过去 8 小时」。
    expect(capitalNarrativeSectionLabels['zh-CN'].previous).toBe('钱在往哪走')
    expect(capitalNarrativeSectionLabels['zh-CN'].judgement).toBe('是持续还是一次性')
    expect(capitalNarrativeSectionLabels['zh-CN'].expectation).toBe('背离与接下来')
    expect(capitalNarrativeSectionLabels['zh-CN'].plan).toBe('怎么做')
    expect(JSON.stringify(capitalNarrativeSectionLabels)).not.toContain('过去 8 小时')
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
    expect(result.answers.watch).toContain('这次没拿到')
    // 背离那半句仍在：一段由两问拼成，缺一问不吞掉另一问。
    expect(result.answers.divergence).toContain('背离')
  })
})
