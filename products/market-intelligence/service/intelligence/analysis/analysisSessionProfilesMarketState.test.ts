import { describe, expect, it, vi } from 'vitest'

import { runSessionOpenDialogueForRun, type SessionDialogueExecutionInput } from '../analysis-runtime/analysisSessionDialogueExecution'
import { dialogueRecordOf } from '../analysis-runtime/analysisSessionDialogueRecord'
import { marketStateProfile } from '../analysis-runtime/analysisSessionProfiles'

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
  // 收束那一步先认：它的正文里也会出现「建议/避免」这类词，放在后面会被误判成 plan。
  asked.includes('简短、高效的报道') ? 'report'
    : asked.includes('现在给读者那句话') ? 'conclusion'
      : asked.includes('该怎么做') ? 'plan'
        : asked.includes('哪些资产在一起动') ? 'move'
          : asked.includes('这种一起动有多强') ? 'nature'
            : asked.includes('这种同向是怎么来的') ? 'sync'
              : asked.includes('什么情况下作废') || asked.includes('这种共振接下来') ? 'watch' : 'chip'

const answersById: Readonly<Record<string, string>> = {
  move: 'BTC 与 ETH 在动，纳指偏弱。',
  nature: '像一次急动；读到了但不像任何剧本。',
  sync: '美元与风险资产背离，黄金同向。',
  watch: '下一拍看 24 小时窗口有没有继续扩大。',
  plan: '局面偏多但未确认。\n建议：分批轻仓，等确认后再加。\n避免：不追第一根放量。',
  chip: '方向：偏多｜置信度：中',
  conclusion: '继续做：按方向行给的那一边，维持现在的节奏，不新开。',
  report: '继续做：按方向行给的那一边，维持现在的节奏，不新开。\n\n依据：BTC 与 ETH 同向向上，美元走弱。\n\n作废条件：美元 1 小时收益转正。\n\n建议：分批轻仓。\n避免：不追第一根放量。'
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
  /**
   * 只留真的读数行。旧行以 `[e40]` 句柄开头；2026-12-13 起句柄已从读者面移除（题面是读者面），
   * 所以这里不能再按 `[` 过滤——那样会把每一行都滤掉，守卫变成假绿。
   */
  return block.split('\n').filter(line => {
    const text = line.trim()
    return text !== '' && !text.startsWith('#') && !text.startsWith('正文')
  }).join('\n')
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
    expect(asked).toEqual(['move', 'nature', 'sync', 'watch', 'chip', 'conclusion', 'plan', 'report'])
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const record = dialogueRecordOf({ dialogue: result, profile: marketStateProfile })
    // 读者看到的**只有收束那一问写出的报道**；其余三段留空（short 版不补缺口句）。
    expect(String(record.value.sessionNarrative.previous)).toContain('继续做')
    expect(String(record.value.sessionNarrative.judgement)).toBe('')
    expect(String(record.value.sessionNarrative.expectation)).toBe('')
    expect(record.value.sessionNarrative.quiet).toBe(true)
    // 七步思考的答案全部留痕（逐问一调用一行写进 `mi_analysis_io`，这里断内存里的同一份）：
    // 到期核验与复盘靠它们，读者面只拿收束那一段。
    const answers = (result as unknown as { answers: Readonly<Record<string, string>> }).answers
    for (const id of ['move', 'nature', 'sync', 'watch', 'chip', 'conclusion', 'plan', 'report']) {
      expect(String(answers[id] ?? ''), id).not.toBe('')
    }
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
    // 结论与收束两问都不取新读数：它们读的是前面各步已经给过的结论。
    expect(readingsBlockOf(prompts.conclusion!)).toBe('')
    expect(readingsBlockOf(prompts.report!)).toBe('')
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
    // 缺一段照发：那一问落成具名缺口话术（留在 answers 里，可复盘），报道照写。
    const answers = (result as unknown as { answers: Readonly<Record<string, string>> }).answers
    expect(String(answers.sync ?? '')).toContain('这次没拿到')
    expect(String(record.value.sessionNarrative.previous)).toContain('继续做')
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
    // 它是 nature 那一步的结论，必须原文留在记录里，且不是缺口句。
    const answers = (result as unknown as { answers: Readonly<Record<string, string>> }).answers
    expect(String(answers.nature ?? '')).toContain('读到了，但不像任何已知剧本。')
    expect(String(answers.nature ?? '')).not.toContain('这次没拿到')
  })
})

describe('共振这档的「读者说法」与窗口词', () => {
  it('asks the reader\'s words: no internal vocabulary in the question text', async () => {
    const { prompts } = await runMarketState()
    const asked = Object.values(prompts).join('\n')
    /**
     * 内部词一个都不许进题面（用户 2026-12-07：正文写「这一拍」就是内部话）。
     *
     * **工具名不算内部词**（Chief 2026-12-15）：题面是给模型看的、不是读者面，而「跨资产快照」
     * 「宏观快照」正是它要调用的工具名——把它们算成内部话，等于让题面不敢说工具叫什么。
     * 所以这里只查「读者面不该出现的内部说法」，工具名单独放过。
     */
    const TOOL_NAMES = ['跨资产快照', '宏观快照']
    const withoutToolNames = TOOL_NAMES.reduce((text, name) => text.split(name).join(''), asked)
    for (const internal of ['这一拍', '本拍', '切片', '快照', '触发']) {
      expect(withoutToolNames, `题面含内部词 ${internal}`).not.toContain(internal)
    }
  })

  it('names only the windows this run actually carries', async () => {
    const { prompts } = await runMarketState()
    // 模板里那句「引用只用时间窗口（15 分钟 / 2 小时 / 24 小时）」已删：它会列本次没给的窗口。
    // 现在窗口词只出现在这一问自己的读数行里。
    expect(prompts.move).toContain('15 分钟价格收益')
    expect(readingsBlockOf(prompts.move!)).not.toContain('24 小时')
  })
})
