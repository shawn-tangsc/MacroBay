import { describe, expect, it, vi } from 'vitest'

import {
  runSessionDialogueForProfile,
  type SessionDialogueEngineFact
} from '@platform/ai/analysis-run/run/sessionDialogueEngine'

import { fearGreedBandLabels } from '../contracts'
import { fearGreedProfile } from './fearGreedProfile'
import { fearGreedSelfReview } from './selfReview'

/**
 * 用户 2026-12-24 定：每次智能体任务开始前先开一段干净 part；同一任务内的多问链共用这一段。
 *
 * 恐惧贪婪的一单 = 一次分析运行（runId）：六问 + 收尾自审都在这一单里。平台按 taskId 记账换段，
 * 只有整条链都带**同一个 taskId（= runId）**，运行开始前换的那一次 part 才会被六问与自审共用，
 * 而不是每问各换一次、把前文洗掉。这条用例把「一单一条链」钉在恐惧贪婪档上。
 */

const RUN_ID = 'mi-ar-fear-greed-task-boundary'
const AS_OF = '2026-12-07T00:00:00.000Z'

type FactIn = SessionDialogueEngineFact

const fact = (metric: string, value: string | number, unit: string | null = null, subject = 'market'): FactIn => ({
  metric, value, unit, observedAt: AS_OF, asOf: AS_OF, subject,
  sourceLabel: '快照', factId: `f-${metric}`, evidenceRefId: `e-${metric}`
})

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

describe('恐惧贪婪一单 = 一条链：六问与自审共用一个 taskId', () => {
  it('六问 + 收尾自审的每次调用都带同一个 taskId（= runId），换段一次覆盖整条链', async () => {
    const taskIds: string[] = []
    const invokeText = vi.fn(async (request: { taskId: string; messages: readonly { content: string }[] }) => {
      taskIds.push(request.taskId)
      const content = request.messages.map(message => message.content).join('\n')
      if (content.includes('审自己写的这四段')) return { ok: true as const, text: '{"verdict":"pass","issues":[]}' }
      const index = taskIds.length - 1
      const questionId = fearGreedProfile.questions[index]?.id ?? 'unknown'
      return { ok: true as const, text: ANSWERS[questionId] ?? '' }
    })
    const result = await runSessionDialogueForProfile({
      runId: RUN_ID,
      asOf: AS_OF,
      facts: [...FACTS],
      evidenceRefs: [],
      language: 'zh-CN',
      profile: fearGreedProfile,
      signal: undefined,
      now: () => AS_OF,
      timeoutMs: 30_000,
      directionTerms: ['偏多', '偏空', '震荡', '暂不判断', '信号冲突'],
      metricName: metric => metric,
      valueName: (metric, value) => (metric === 'fear-greed-band' || metric === 'fear-greed-previous-band')
        && typeof value === 'string'
        ? fearGreedBandLabels[value as keyof typeof fearGreedBandLabels]
        : undefined,
      selfReview: fearGreedSelfReview,
      invokeText
    })

    expect(result.kind).toBe('ok')
    // 六问 + 收尾自审各一次调用。
    expect(taskIds).toHaveLength(fearGreedProfile.questions.length + 1)
    expect(new Set(taskIds)).toEqual(new Set([RUN_ID]))
  })
})
