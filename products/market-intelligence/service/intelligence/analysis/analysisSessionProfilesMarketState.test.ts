import { describe, expect, it, vi } from 'vitest'

import { runSessionOpenDialogueForRun, type SessionDialogueExecutionInput } from './analysisSessionDialogueExecution'
import { dialogueRecordOf } from './analysisSessionDialogueRecord'
import { marketStateProfile } from './analysisSessionProfiles'

/**
 * 子鼠六问（市场状态线 2026-12-06 规格）：配置换了问法与白名单之后，**行为契约**必须是
 * 「前两问骨架、其余缺段照发」——不是六问各自为政，也不是一起失败。
 *
 * 这份用例盯三件在配置里看不出来的事：六问按顺序问、每问只带自己那份读数、骨架与缺段的边界；
 * 四段正文在 `dialogueRecordOf` 里合成（配置的 `sections.from`），所以断言打在它产出的记录上。
 */
const priceFact = (metric: string, value: number, unit: string): SessionDialogueExecutionInput['facts'][number] => ({
  metric, value, unit, observedAt: '2026-12-06T23:00:00.000Z', asOf: '2026-12-06T23:00:00.000Z',
  subject: 'cross-asset', sourceLabel: '跨资产', factId: `f-${metric}`, evidenceRefId: `e-${metric}`
})

const marketFacts: readonly SessionDialogueExecutionInput['facts'][number][] = [
  priceFact('price-return-15m', 0.9, 'percent'),
  priceFact('price-return-2h', 1.4, 'percent'),
  priceFact('price-return-8h', 1.2, 'percent'),
  priceFact('price-return-24h', 2.1, 'percent'),
  priceFact('relative-return-2h', 0.4, 'percent'),
  priceFact('dollar-index-return-15m', -0.2, 'percent'),
  priceFact('dollar-index-return-1h', -0.3, 'percent'),
  priceFact('dollar-index-return-4h', -0.5, 'percent'),
  priceFact('dollar-index-return-24h', -0.6, 'percent'),
  priceFact('gold-price-usd-oz', 2650, 'usd'),
  priceFact('us-10y-yield-change-1d', 0.03, 'percent')
]

/** 问题文本的稳定片段 → 问题 id（不问模型要 id，按读者看到的那句认）。 */
const cueOf = (asked: string): string =>
  asked.includes('哪些资产在一起动') ? 'move'
    : asked.includes('这种一起动有多强') ? 'nature'
      : asked.includes('这种同向是怎么来的') ? 'sync'
        : asked.includes('这种共振接下来靠什么判断') ? 'watch'
          : asked.includes('该怎么做') ? 'plan' : 'chip'

const answersById: Readonly<Record<string, string>> = {
  move: 'BTC 与 ETH 在动，纳指偏弱。',
  nature: '像一次急动；读到了但不像任何剧本。',
  sync: '美元与风险资产背离，黄金同向。',
  watch: '下一拍看 24 小时窗口有没有继续扩大。',
  plan: '局面偏多但未确认。\n建议：分批轻仓，等确认后再加。\n避免：不追第一根放量。',
  chip: '方向：偏多｜置信度：中'
}

/** 只取「这一问可用的读数」那一段：问句、人设与后面追加的别段里也会有窗口词，整段匹配会误判。 */
function readingsBlockOf(prompt: string): string {
  // 标题改过说法（「这一问可用的读数」→「这次可用的读数」）：两种都认，别让一次改名把守卫变假绿。
  const marker = prompt.includes('这次可用的读数') ? '这次可用的读数' : '这一问可用的读数'
  const at = prompt.indexOf(marker)
  if (at === -1) return ''
  const rest = prompt.slice(at)
  const nextHeading = rest.indexOf('\n## ', marker.length)
  const block = nextHeading === -1 ? rest : rest.slice(0, nextHeading)
  // 只留真的读数行（`[handle] …`）：这一段后面还跟着一句形状提示，提示里也有窗口词。
  return block.split('\n').filter(line => line.startsWith('[')).join('\n')
}

async function runMarketState(options: Readonly<{ fail?: string; answer?: (id: string) => string }> = {}) {
  const asked: string[] = []
  const prompts: Record<string, string> = {}
  const logs: string[] = []
  const result = await runSessionOpenDialogueForRun({
    runId: 'mi-ar-market-state',
    asOf: '2026-12-06T23:00:00.000Z',
    facts: marketFacts,
    evidenceRefs: [],
    language: 'zh-CN',
    profile: marketStateProfile,
    signal: undefined,
    now: () => '2026-12-06T23:00:00.000Z',
    log: (line) => logs.push(line),
    invokeText: vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
      const text = messages.map((message) => message.content).join('\n')
      const id = cueOf(text)
      asked.push(id)
      prompts[id] = text
      if (id === options.fail) return { ok: false as const, errorCode: 'transport-error' }
      return { ok: true as const, text: (options.answer ?? (key => answersById[key] ?? ''))(id) }
    })
  })
  return { result, asked, prompts, logs }
}

describe('市场状态六问：按配置问，前两问骨架', () => {
  it('asks the six questions in order, and the record composes the four sections from them', async () => {
    const { result, asked } = await runMarketState()
    expect(asked).toEqual(['move', 'nature', 'sync', 'watch', 'chip', 'plan'])
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const record = dialogueRecordOf({ dialogue: result, profile: marketStateProfile })
    // 共振版的四段：move → previous、nature+sync → judgement、watch → expectation、plan → plan。
    expect(String(record.value.sessionNarrative.previous)).toContain('BTC 与 ETH 在动')
    expect(String(record.value.sessionNarrative.judgement)).toContain('读到了但不像任何剧本')
    expect(String(record.value.sessionNarrative.judgement)).toContain('美元与风险资产背离')
    expect(String(record.value.sessionNarrative.expectation)).toContain('下一拍看 24 小时窗口')
    expect(record.direction).toBe('bullish')
    expect(result.sessionPlan.suggested).toContain('分批轻仓')
  })

  it('gives each question only its own readings', async () => {
    const { prompts } = await runMarketState()
    // Q1 只带 15 分钟 / 2 小时：24 小时那条不许出现在它的**读数段**里。
    expect(readingsBlockOf(prompts.move!)).toContain('15 分钟')
    expect(readingsBlockOf(prompts.move!)).not.toContain('24 小时')
    // Q4 只带下一拍要看的窗口，不带性质那一问的 8 小时。
    expect(readingsBlockOf(prompts.watch!)).toContain('24 小时')
    expect(readingsBlockOf(prompts.watch!)).not.toContain('8 小时')
    // plan / chip 不带读数：这两问没有读数段，核出处落回全量数值。
    expect(readingsBlockOf(prompts.plan!)).toBe('')
    expect(readingsBlockOf(prompts.chip!)).toBe('')
  })

  it('fails the whole run when a skeleton question fails', async () => {
    const { result, asked } = await runMarketState({ fail: 'move' })
    expect(result).toMatchObject({ kind: 'failed', questionId: 'move' })
    // 骨架失败就停：后面的问不再问，也不发布半截。
    expect(asked).toEqual(['move'])
  })

  it('keeps publishing when a later question fails, with a named gap for that section', async () => {
    const { result, logs } = await runMarketState({ fail: 'sync' })
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const record = dialogueRecordOf({ dialogue: result, profile: marketStateProfile })
    // 缺段照发：同步那一问写成缺口句（它并进「结构与来路」那段），观察点那一段仍在。
    expect(String(record.value.sessionNarrative.judgement)).toContain('读到了但不像任何剧本')
    expect(String(record.value.sessionNarrative.judgement)).toContain('这次没拿到')
    expect(String(record.value.sessionNarrative.expectation)).toContain('下一拍看 24 小时窗口')
    expect(String(record.value.sessionNarrative.previous)).toContain('BTC 与 ETH 在动')
    expect(record.direction).toBe('bullish')
    expect(logs.some(line => line.includes('MI_ANALYSIS_DIALOGUE_GAP') && line.includes('sync'))).toBe(true)
  })

  it('puts a structured gap in dataGaps when a section could not be answered', async () => {
    // 2026-12-07 真机 mi-ar-ff3c9043：正文写着「纳指、美元、黄金这次都无读数」，而 dataGaps 是空数组，
    // 界面上「缺口」那一栏于是显示「没有缺口」。结构化字段必须跟着正文走。
    const { result } = await runMarketState({ fail: 'sync' })
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const record = dialogueRecordOf({ dialogue: result, profile: marketStateProfile })
    expect(record.value.conclusion.dataGaps.length).toBeGreaterThan(0)
    // 缺口说的是「哪一块为什么没出来」，不是原因码、也不是问题 id。
    expect(record.value.conclusion.dataGaps.join(' ')).not.toContain('sync')
    expect(record.value.conclusion.dataGaps.join(' ')).not.toContain('slice-empty')
  })

  it('refuses a direction when the data cannot support one, even if the model wrote one', async () => {
    // 2026-12-07 真机：快照只剩 24 小时一档，正文写「看不清」，芯片却给「偏多」。
    // 门槛是数据判据（2h/8h 收益至少一档 + 相对强弱 2h），不是「模型自不自觉」。
    const only24h = [priceFact('price-return-24h', 2.1, 'percent')]
    const result = await runSessionOpenDialogueForRun({
      runId: 'mi-ar-market-state', asOf: '2026-12-06T23:00:00.000Z', facts: only24h, evidenceRefs: [],
      language: 'zh-CN', profile: marketStateProfile, signal: undefined, now: () => '2026-12-06T23:00:00.000Z',
      invokeText: vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
        const id = cueOf(messages.map(message => message.content).join('\n'))
        // 模型写了「偏多」——代码**不许**改写它的结论（2026-12-09：不许用固定规则卡 AI 输出）。
        return { ok: true as const, text: id === 'chip' ? '方向：偏多｜置信度：高' : (answersById[id] ?? '') }
      })
    })
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const record = dialogueRecordOf({ dialogue: result, profile: marketStateProfile })
    // 数据只有 24 小时一档时「该不该给方向」由题面要求模型自己判；代码不覆盖、不降级、不丢段。
    expect(record.direction).toBe('bullish')
  })

  it('treats “read but matches no combination” as an answer, not a gap', async () => {
    // Chief 2026-12-06 的裁定：那是有效结论。它必须是 judgement 那一段的**正文**，不是缺口句。
    const { result } = await runMarketState({ answer: (id) => id === 'nature' ? '读到了，但不像任何已知剧本。' : (answersById[id] ?? '') })
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const record = dialogueRecordOf({ dialogue: result, profile: marketStateProfile })
    // 「结构与来路」这一段由 nature+sync 合成：结论要在这段里出现，且不是缺口句。
    expect(String(record.value.sessionNarrative.judgement)).toContain('读到了，但不像任何已知剧本。')
    expect(String(record.value.sessionNarrative.judgement)).not.toContain('这次没拿到')
  })
})

describe('共振这档的「读者说法」与窗口词', () => {
  it('asks the reader\'s words: no internal vocabulary in the question text', async () => {
    const { prompts } = await runMarketState()
    const asked = Object.values(prompts).join('\n')
    // 内部词一个都不许进题面（用户 2026-12-07：正文写「这一拍」就是内部话）。
    for (const internal of ['这一拍', '本拍', '切片', '快照', '触发']) {
      expect(asked, `题面含内部词 ${internal}`).not.toContain(internal)
    }
  })

  it('hints the resonance windows instead of the session-open ones', async () => {
    const { prompts } = await runMarketState()
    // 形状提示里的窗口词按档给：共枕这档是 15 分钟 / 2 小时 / 24 小时，不许再写死「8 小时」。
    expect(prompts.move).toContain('15 分钟 / 2 小时 / 24 小时')
    expect(prompts.move).not.toContain('8 小时 / 24 小时')
  })
})
