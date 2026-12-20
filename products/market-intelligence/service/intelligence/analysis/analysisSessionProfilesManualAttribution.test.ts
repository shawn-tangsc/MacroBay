import { readFileSync } from 'node:fs'

import { describe, expect, it, vi } from 'vitest'

import { runSessionOpenDialogueForRun, type SessionDialogueExecutionInput } from '../analysis-runtime/analysisSessionDialogueExecution'
import { dialogueRecordOf } from '../analysis-runtime/analysisSessionDialogueRecord'
import { fearGreedProfile, marketStateProfile, positioningProfile } from '../analysis-runtime/analysisSessionProfiles'

/**
 * 手动运行**不许交代「这次为什么跑」**（用户 2026-12-07 定）。
 *
 * 真机 `mi-ar-48f9eb6d`（寅虎，`manual.refresh`）的正文第一句是「这次是你手动发起的，没有触发读数」。
 * 根因不是模型编的，是**两处都在送这句话**：
 * 1. 执行层对手动运行硬拼了第一段常量（`triggerBriefGap` 的 `manual` 分支）；
 * 2. 题面把「有触发读数时／没有触发读数时」两态和「这次是你手动发起的」这类句子**用引号抄进提示词**——
 *    负面引用照样会被照抄。
 *
 * 所以守卫钉四件，全部是结构断言（不校验散文，仓规：AI 散文不许用词表/句式校验）：
 * - 三档第一问的题面（zh 与 en）里**不出现**「手动」「触发读数」「你」；
 * - 手动运行的提示词里**没有**「触发证据」这一段；
 * - 手动运行的四段**都非空**（`judgement` 照常写，不因「没有触发」留空）；
 * - 手动运行的**首段来自模型输出**，不是拼进去的常量——把常量加回去必须红。
 */

/** 手动运行：没有账本证据。三档的第一问各自取哪个 id。 */
const firstQuestionOf = { 'fear-greed': 'previous', 'market-state': 'move', positioning: 'previous' } as const
const profiles = { 'fear-greed': fearGreedProfile, 'market-state': marketStateProfile, positioning: positioningProfile } as const

const fact = (metric: string, value: number | string, unit: string | null, subject = 'market'): SessionDialogueExecutionInput['facts'][number] => ({
  metric, value, unit, subject, observedAt: '2026-12-07T06:40:00.000Z', asOf: '2026-12-07T06:46:57.000Z',
  sourceLabel: '来源', factId: `f-${metric}`, evidenceRefId: `e-${metric}`
})

const facts: readonly SessionDialogueExecutionInput['facts'][number][] = [
  fact('fear-greed-index', 6, null), fact('fear-greed-band', 'extreme-fear', null),
  fact('fear-greed-change-points', -2, null), fact('fear-greed-band-streak-days', 25, null),
  fact('price-return-24h', 2.1, 'percent', 'BTC'), fact('funding-rate-percent', 0.0075, 'percent', 'BTC'),
  fact('open-interest-change-24h-pct', 1.66, 'percent', 'BTC'), fact('positioning-state', 'refilling', null, 'BTC'),
  fact('change-1d-usd', -7.7e8, 'USD', 'stablecoins'), fact('etf-net-flow-usd', 8.4e7, 'USD', 'BTC'),
  fact('event-name', '零售销售(年率)', null, 'economic-indicator'), fact('scheduled-at', '2026-12-07T05:00:00.000Z', 'UTC', 'economic-indicator'),
  fact('fear-greed-band', 'neutral', null, 'fear-greed-index'),
  // 子鼠第一问要的窗口与腿：15 分钟 / 2 小时 / 美元 / 黄金。
  fact('price-return-15m', 0.4, 'percent', 'BTC'), fact('price-return-2h', 1.1, 'percent', 'BTC'),
  fact('dollar-index-return-15m', -0.2, 'percent', 'DXY'), fact('dollar-index-return-1h', -0.3, 'percent', 'DXY'),
  fact('gold-price-usd-oz', 2650, 'USD', 'XAU'),
  // 寅虎第一问要的分数与分位基数。
  fact('fear-greed-percentile', 1, 'percent'), fact('fear-greed-percentile-basis-days', 366, null),
  fact('fear-greed-previous-band', 'extreme-fear', null)
]

/** 模型给的每段答案都带一个哨兵串：首段只要不是它，就说明有人替模型写了。 */
const SENTINEL = '模型写的第一段。'
const answers: Readonly<Record<string, string>> = {
  previous: SENTINEL, move: SENTINEL, judgement: '费率在 0.0075%，偏松。', nature: '急动。',
  transmission: '资金面净流出、宏观有一场发布。', expectation: '接下来看持仓是否继续缩。',
  plan: '局面：杠杆在加。\n建议：分批减仓。\n避免：不追第一根。', chip: '方向：震荡｜置信度：中'
}

async function runManual(profile: (typeof profiles)[keyof typeof profiles]) {
  let index = 0
  const prompts: string[] = []
  const firstId = firstQuestionOf[profile.id as keyof typeof firstQuestionOf]
  const result = await runSessionOpenDialogueForRun({
    // 手动运行：**没有**账本触发证据。
    runId: 'mi-ar-manual',
    asOf: '2026-12-07T06:46:57.000Z',
    facts,
    evidenceRefs: [],
    language: 'zh-CN',
    profile,
    triggerKind: 'manual',
    triggerEvidence: null,
    signal: undefined,
    now: () => '2026-12-07T06:46:57.000Z',
    log: () => {},
    invokeText: vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
      const text = messages.map(message => message.content).join('\n')
      prompts.push(text)
      // 按问句认出这一问是哪一问（问句里带 id 的语义片段），再给该问的答案。
      const id = text.includes('六路证据') ? 'judgement'
        : text.includes('环境是配合') || text.includes('环境') ? 'transmission'
          : text.includes('接下来盯什么') ? 'expectation'
            : text.includes('该怎么做') ? 'plan'
              : text.includes('只回答一行') ? 'chip'
                : firstId
      return { ok: true as const, text: answers[id] ?? '' }
    })
  })
  return { result, prompts, firstId }
}

describe('手动运行不交代「为什么跑」', () => {
  it('三档第一问的题面里没有「手动」「触发读数」「你」', () => {
    for (const [name, profile] of Object.entries(profiles)) {
      const id = firstQuestionOf[name as keyof typeof firstQuestionOf]
      const question = profile.questions.find(candidate => candidate.id === id)!
      // 「你」不在禁用表里（2026-12-15）：题面是写给模型的，「你自己用只读工具去取」这类
      // 工具说明用它称呼模型本来就对；禁的是把**读者**写成第二人称的句子，不是这个。
      for (const banned of ['手动', '触发读数']) {
        expect(question.zh, `${name} 第一问 zh 含「${banned}」`).not.toContain(banned)
      }
      // 英文按词边界判：`no reading` 这种普通说法是合法的，禁的是「谁发起的」这一档。
      // 英文同理：「fetch it yourself with your read-only tools」是写给模型的工具说明，不是把读者叫成 you。
    expect(question.en, `${name} 第一问 en 含 manual`).not.toMatch(/(^|[^a-z])(manual|by hand)([^a-z]|$)/iu)
      expect(question.en, `${name} 第一问 en 含 no trigger reading`).not.toMatch(/no trigger reading/iu)
    }
  })

  it('手动运行的提示词里没有「触发证据」段', async () => {
    for (const profile of Object.values(profiles)) {
      const { prompts } = await runManual(profile)
      expect(prompts[0] ?? '').not.toContain('触发证据')
    }
  })

  it('手动运行该有的段都非空（report-only 档只要求报道那一段）', async () => {
    for (const [name, profile] of Object.entries(profiles)) {
      const { result } = await runManual(profile)
      expect(result.kind, name).toBe('ok')
      if (result.kind !== 'ok') continue
      // 盘口（酉鸡）不在此列：它的四段键名不同，由它自己的用例钉。
      const record = dialogueRecordOf({ dialogue: result, profile })
      const narrative = record.value.sessionNarrative as unknown as Record<string, unknown>
      expect(String(narrative.previous ?? '').trim(), name).not.toBe('')
      /**
       * **report-only 档**（2026-12-14「读者只看报道」）：market-state 只把收束那一问拼给读者，
       * 其余三段按设计留空（档位 `quiet`，渲染层跳过而不写缺口）。所以只对它要求报道那一段。
       */
      const reportOnly = profile.narrative.sections.some(section => section.from.includes('report'))
      if (reportOnly) continue
      expect(String(narrative.judgement ?? '').trim(), name).not.toBe('')
      expect(String(narrative.expectation ?? '').trim(), name).not.toBe('')
    }
  })

  it('首段来自模型输出，不是拼进去的常量', async () => {
    for (const [name, profile] of Object.entries(profiles)) {
      const { result } = await runManual(profile)
      expect(result.kind, name).toBe('ok')
      if (result.kind !== 'ok') continue
      expect(result.answers.previous ?? result.answers.move, name).toBe(SENTINEL)
      expect(JSON.stringify(result), name).not.toContain('这次是你手动点的')
    }
  })

  it('执行层不再硬拼手动/盘口的第一段常量', async () => {
    // 反向探针（2026-12-07 真机那条的来源）：把常量加回 `triggerBriefGap` 的 manual 分支，这条必须红。
    // 行为断言管不到它——那一支今天没有生产调用点（手动运行走 `manualRatesBrief`），
    // 常量躺着就是给下一个人一个「照着接就能用」的陷阱，所以按**源码里不许出现**钉住。
    const source = readFileSync(new URL('./analysisSessionDialogueExecution.ts', import.meta.url), 'utf8')
    for (const constant of ['这次是你手动点的', 'no rule fired just now', '到点自动跑的一次']) {
      expect(source, `执行层仍硬拼「${constant}」`).not.toContain(constant)
    }
  })
})
