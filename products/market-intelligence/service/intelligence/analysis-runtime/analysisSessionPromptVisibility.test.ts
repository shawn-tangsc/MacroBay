import { describe, expect, it, vi } from 'vitest'

import { MARKET_STATE_QUESTIONS } from '@capabilities/market-watch'
import { ANALYSIS_DIRECTION_TERMS } from '@capabilities/briefing/browser'
import { sessionOpenQuestionSet } from '@capabilities/market-open'
import { renderSessionSliceLines } from '@platform/ai/analysis-run/prompt/sessionDialogueSlices'
import { runSessionDialogue } from '@platform/ai/analysis-run/run/sessionDialogueRun'

type DialogueInput = Omit<Parameters<typeof runSessionDialogue>[0], 'questions' | 'directionTerms'>
  & Partial<Pick<Parameters<typeof runSessionDialogue>[0], 'questions' | 'directionTerms'>>
const runSessionOpenDialogue = (deps: DialogueInput): ReturnType<typeof runSessionDialogue> =>
  runSessionDialogue({
    ...deps,
    questions: deps.questions ?? sessionOpenQuestionSet,
    directionTerms: deps.directionTerms ?? ANALYSIS_DIRECTION_TERMS
  })

/**
 * 题面可见性守卫（用户 2026-12-13 真机截图 + 追问 token）。
 *
 * 分析引擎把它问模型的话**贴进读者自己的会话**，所以题面是读者面：里面不该有账本句柄、
 * 来源 id、全精度数字、写给模型的写法指令，也不该把上几问的读数每问重印一遍。
 *
 * 四条守卫都对准「使用处」——事后拼出来的那条 prompt 里还找不找得到它们，而不是源文件里有没有。
 */
const clock = (iso: string) => iso.slice(11, 16)
const fact = (subject: string, metric: string, value: number, unit: string, observedAt: string, sourceLabel: string, ref: string) =>
  ({ factId: `f-${ref}`, evidenceRefId: `ev-${ref}`, subject, metric, value, unit, observedAt, sourceLabel })

const METRIC_NAMES: Record<string, string> = {
  'price-return-15m': '15 分钟价格收益',
  'price-return-2h': '2 小时价格收益',
  'price-return-8h': '8 小时价格收益',
  'relative-return-2h': '2 小时相对收益（BTC 相对 ETH）'
}

const linesOf = (facts: ReturnType<typeof fact>[]) => renderSessionSliceLines({
  facts: facts as never,
  factHandleById: new Map(facts.map(item => [item.factId, item.evidenceRefId.replace('ev-', '')])),
  evidenceHandleById: new Map(facts.map(item => [item.evidenceRefId, item.evidenceRefId.replace('ev-', '')])),
  metricName: (metric: string) => METRIC_NAMES[metric] ?? null,
  clock
})

const moveFacts = [
  fact('BTC', 'price-return-15m', 0.08297538, 'percent', '2026-12-13T11:55:00.000Z', 'binance-futures-positioning', 'e40'),
  fact('BTC', 'price-return-2h', -1.17536742, 'percent', '2026-12-13T11:55:00.000Z', 'binance-futures-positioning', 'e42'),
  fact('ETH', 'price-return-15m', -0.07395296, 'percent', '2026-12-13T11:55:00.000Z', 'twelve-data-market', 'e45')
]
const natureFacts = [
  // 与第一问重叠的那条：第二问不该再出现在「已确认」段里。
  fact('BTC', 'price-return-2h', -1.17536742, 'percent', '2026-12-13T11:55:00.000Z', 'binance-futures-positioning', 'e42'),
  fact('BTC', 'price-return-8h', -0.51352837, 'percent', '2026-12-13T11:55:00.000Z', 'binance-futures-positioning', 'e44'),
  fact('btc-vs-eth', 'relative-return-2h', -0.28844643, 'percent', '2026-12-13T11:55:00.000Z', 'binance-futures-positioning', 'e51')
]

function prompts(slices: readonly { id: string; lines: readonly string[]; facts: readonly unknown[] }[]) {
  const captured = new Map<string, string>()
  return {
    captured,
    run: () => runSessionOpenDialogue({
      language: 'zh-CN',
      questions: { id: 'market-state', questions: MARKET_STATE_QUESTIONS },
      slices: slices.map(slice => ({ ...slice, family: undefined, missing: [] })) as never,
      snapshotNumbers: [0.08297538, -1.17536742],
      now: () => 0,
      invoke: vi.fn(async ({ questionId, messages }: { questionId: string; messages: readonly { content: string }[] }) => {
        captured.set(questionId, messages.map(message => message.content).join('\n'))
        return { ok: true as const, text: questionId === 'chip' ? '方向：偏空' : '这一问的一段话。' }
      })
    })
  }
}

const slicesOf = () => [
  { id: 'move', lines: linesOf(moveFacts), facts: moveFacts },
  { id: 'nature', lines: linesOf(natureFacts), facts: natureFacts }
]

describe('题面是读者面', () => {
  it('carries no ledger handle and no source id', async () => {
    const { captured, run } = prompts(slicesOf())
    await run()
    const all = [...captured.values()].join('\n')
    // 句柄是 `[e40]` 这种形状；来源 id 是源注册表里的内部名。
    expect(all).not.toMatch(/\[e\d+\]/u)
    expect(all).not.toContain('binance-futures-positioning')
    expect(all).not.toContain('twelve-data-market')
    // 而读数本身还在（不许为了干净把证据删掉）。
    expect(all).toContain('15 分钟价格收益')
  })

  it('shows numbers at display precision', async () => {
    const { captured, run } = prompts(slicesOf())
    await run()
    expect(captured.get('move')).toContain('0.08%')
    expect(captured.get('move')).not.toContain('0.08297538')
  })

  it('does not repeat a reading the next question already shows', async () => {
    const { captured, run } = prompts(slicesOf())
    await run()
    const naturePrompt = captured.get('nature')!
    // 那条 2 小时收益这一问自己的「可用读数」里就有，不许在「已确认」段里再出现一次。
    const occurrences = naturePrompt.split('-1.18%').length - 1
    expect(occurrences).toBe(1)
    // 第一问独有的那条（15 分钟 0.08%）仍是新增，照常带过来。
    expect(naturePrompt).toContain('0.08%')
  })

  it('says so plainly when there is nothing new instead of reprinting the list', async () => {
    const overlapping = [
      { id: 'move', lines: linesOf(moveFacts), facts: moveFacts },
      { id: 'nature', lines: linesOf(moveFacts), facts: moveFacts }
    ]
    const { captured, run } = prompts(overlapping)
    await run()
    const naturePrompt = captured.get('nature')!
    expect(naturePrompt).toContain('没有新增')
    // 整段清单不再出现：15 分钟那条只应出现在本问的「可用读数」里一次。
    expect(naturePrompt.split('0.08%').length - 1).toBe(1)
  })

  it('names no window that this run did not give', async () => {
    const { captured, run } = prompts(slicesOf())
    await run()
    const all = [...captured.values()].join('\n')
    // 这份数据只有 15 分钟 / 2 小时 / 8 小时：不许出现 24 小时（模板列了不存在的窗口）。
    expect(all).not.toContain('24 小时')
  })

  it('carries no writing instructions meant for the model', async () => {
    const { captured, run } = prompts(slicesOf())
    await run()
    const all = [...captured.values()].join('\n')
    for (const phrase of ['2–4 句', '第一个词不许是', '不要给时段安名字']) {
      expect(all, phrase).not.toContain(phrase)
    }
  })
})
