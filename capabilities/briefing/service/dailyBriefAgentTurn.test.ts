import { describe, expect, it, vi } from 'vitest'

import { repairPromptFor } from '@capabilities/briefing'

import type { BriefingNextItem, DailyBriefingDocument, DailyBriefingLocale } from '@capabilities/briefing/browser'
import { DailyBriefTurnAbortedError, maximumRepairRounds, runDailyBriefAgentTurn } from '@capabilities/briefing'

const CJK = /[\u4e00-\u9fff]/

const document = (locale: DailyBriefingLocale): DailyBriefingDocument => ({
  schemaVersion: 6,
  policyVersion: 'daily-briefing.v17',
  edition: {
    date: '2026-10-30', locale, generatedAt: '2026-10-30T00:30:00.000Z',
    windowStart: '2026-10-29T00:30:00.000Z', windowEnd: '2026-10-30T00:30:00.000Z', timeZone: 'Asia/Shanghai'
  },
  status: {
    readings: [
      { id: 'fear-greed', state: 'available' }, { id: 'funding', state: 'available' },
      { id: 'capital', state: 'available' }, { id: 'calendar', state: 'available' }
    ],
    readingsAvailable: 4, readingsTotal: 4
  },
  lede: { source: 'template', text: 'Stablecoins keep contracting.', generatedAt: '2026-10-30T00:30:00.000Z' },
  news: {
    items: [{
      itemId: 'n1', title: 'Stablecoin supply keeps shrinking', sourceName: 'CoinDesk RSS',
      publishedAt: '2026-10-30T00:00:00.000Z', polarity: 'bearish', strength: 3, confidence: 80, symbols: ['BTC']
    }],
    macro: [{
      eventKey: 'US.CPI', title: 'cpi', scheduledAt: '2026-10-29T12:30:00.000Z',
      importance: 'high', actual: '3.4%', previous: '3.1%', consensus: '3.2%', surprise: { direction: 'beat', value: 0.2, unit: 'pp' }
    }],
    notes: {}
  },
  data: {
    market: [{
      id: 'btc', labelKey: 'dailyBriefing.row.btc', importance: { tier: 'must', source: 'rule', reasonCode: 'largest-move' },
      state: 'available', value: { number: -1.1, format: 'percent' }, change: null, window: '24h', observedAt: '2026-10-30T00:25:00.000Z'
    }],
    policyPath: { state: 'available', meetingDate: '2026-12-09', outcome: 'hike-25', probability: 76, observedAt: '2026-10-30T02:10:00.000Z' },
    leverage: { state: 'available', btc: { openInterestUsd: 1_200_000_000, change24hPct: -1.2 }, eth: { openInterestUsd: 800_000_000, change24hPct: 0.4 } },
    funds: [{
      id: 'stablecoin', group: 'funds', labelKey: 'dailyBriefing.row.stablecoin',
      importance: { tier: 'must', source: 'rule', reasonCode: 'reading' }, state: 'available',
      value: { number: 253_033_903_673.4, format: 'usd' }, change: null, window: '1d', observedAt: '2026-10-30T00:12:00.000Z'
    }],
    sentiment: {
      fearGreed: null,
      news: { state: 'available', counts: { bearish: 1, bullish: 0, mixed: 0, neutral: 0 }, itemCount: 1 }
    }
  },
  conclusion: {
    summaryId: 's1', publishedAt: '2026-10-30T00:00:00.000Z', direction: 'bearish', directions: [],
    summary: 'Stablecoin contraction pulls bids away.', conditions: ['Stablecoins keep contracting'],
    invalidations: [{ asset: 'BTC', horizonEnd: '2026-10-31T00:00:00.000Z', text: 'Stablecoins turn positive.' }],
    counterEvidence: [], topSignal: null, dataGaps: [], caveats: []
  },
  next: {
    focus: {
      eventKey: 'US.FOMC', title: 'FOMC decision', at: '2026-11-02T18:00:00.000Z',
      importance: 'high', category: 'central-bank-activity', countryCode: 'US', countryName: 'United States', consensus: '4.25%'
    },
    items: []
  },
  citations: [],
  provenance: { summaryId: 's1', readAt: '2026-10-30T00:30:00.000Z' }
})

const relevantNext = (): { fomc: BriefingNextItem; pmi: BriefingNextItem } => ({
  fomc: {
    eventKey: 'US.FOMC', title: 'FOMC decision', at: '2026-11-02T18:00:00.000Z',
    importance: 'high', category: 'central-bank-activity', countryCode: 'US', countryName: 'United States', consensus: '4.25%',
    relevance: { score: 100, role: 'rate-policy', reasonCode: 'policy-rate-path' }
  },
  pmi: {
    eventKey: 'CN.NBS_PMI', title: 'China NBS Manufacturing PMI', at: '2026-10-31T01:00:00.000Z',
    importance: 'high', category: 'economic-indicator', countryCode: 'CN', countryName: 'China',
    relevance: { score: 45, role: 'asia-risk', reasonCode: 'asia-growth-spillover' }
  }
})

const withNextCandidates = (): DailyBriefingDocument => {
  const base = document('en-US')
  const { fomc, pmi } = relevantNext()
  return { ...base, next: { focus: fomc, items: [], candidates: [fomc, pmi] } }
}

const withNoConsensusMacro = (): DailyBriefingDocument => {
  const base = withNextCandidates()
  const ppi = {
    eventKey: 'US.PPI', title: 'PPI', scheduledAt: '2026-10-29T13:30:00.000Z',
    importance: 'high' as const, actual: '0.4%', previous: '0.2%',
    surprise: { direction: 'consensus-unavailable' as const }
  }
  return { ...base, news: { ...base.news, macro: [...base.news.macro, ppi], macroCandidates: [...base.news.macro, ppi] } }
}

const withManyMacro = (): DailyBriefingDocument => {
  const base = withNextCandidates()
  const keys = ['US.CPI', 'US.PPI', 'US.PCE', 'US.GDP', 'US.RETAIL', 'US.CLAIMS']
  const macro = keys.map((eventKey, index) => ({
    eventKey, title: eventKey, scheduledAt: `2026-10-29T${String(10 + index).padStart(2, '0')}:30:00.000Z`,
    importance: 'high' as const, actual: `${index + 1}.0%`, previous: `${index}.0%`, consensus: `${index + 0.5}%`,
    surprise: { direction: 'beat' as const, value: 0.5, unit: 'pp' as const }
  }))
  return { ...base, news: { ...base.news, macro, macroCandidates: macro } }
}

const editorial = (focusKey: string, focusWhy: string) => ({
  lede: 'Stablecoin contraction keeps the read defensive.',
  ledePattern: 'structure',
  items: [
    { factId: 'news:n1', why: 'Stablecoin supply keeps shrinking and pulls bids away.' },
    { factId: 'macro:US.CPI', why: 'The CPI beat keeps the discount rate higher for longer.' }
  ],
  hidden: [],
  importance: [],
  nextFocus: {
    eventKey: focusKey,
    why: focusWhy,
    watch: [
      { condition: 'Higher than expected', implication: 'Yields rise and BTC/ETH lose bid support.' },
      { condition: 'Lower than expected', implication: 'Rate-cut odds improve and BTC/ETH catch a bid.' }
    ]
  }
})

function scriptedRunner(selection: unknown, written: unknown) {
  const starts: { displayText?: string; prompt?: string; context?: { label: string } }[] = []
  const continues: string[] = []
  let rounds = 0
  return {
    starts,
    continues,
    runner: {
      start: vi.fn(async (input: { displayText?: string; prompt?: string; context?: { label: string } }) => {
        starts.push(input)
        return { sessionId: 's1', created: true, assistantText: JSON.stringify(selection), toolInvocations: [] }
      }),
      continue: vi.fn(async (_sessionId: string, text: string) => {
        continues.push(text)
        rounds += 1
        return { assistantText: rounds === 1 ? JSON.stringify(written) : '{}', toolInvocations: [] }
      }),
      finish: vi.fn(async () => undefined)
    }
  }
}

function fakeRunner(selection: unknown = { stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: [], requests: [{ factId: 'macro:US.CPI', fields: ['actual', 'translation'] }] }) {
  const starts: { displayText?: string; prompt?: string; context?: { label: string } }[] = []
  const continues: string[] = []
  return {
    starts,
    continues,
    runner: {
      start: vi.fn(async (input: { displayText?: string; prompt?: string; context?: { label: string } }) => {
        starts.push(input)
        return {
          sessionId: 's1',
          created: true,
          assistantText: JSON.stringify(selection),
          toolInvocations: []
        }
      }),
      continue: vi.fn(async (_sessionId: string, text: string) => {
        continues.push(text)
        return { assistantText: '{}', toolInvocations: [] }
      }),
      finish: vi.fn(async () => undefined)
    }
  }
}

describe('daily brief agent turn copy', () => {
  it('does not open another agent round once the generation is aborted', async () => {
    const { continues, runner } = fakeRunner()
    const controller = new AbortController()
    const start = runner.start
    runner.start = vi.fn(async (input: { displayText?: string; context?: { label: string } }) => {
      const result = await start(input)
      controller.abort()
      return result
    })

    await expect(runDailyBriefAgentTurn({ runner, document: document('en-US'), locale: 'en-US', signal: controller.signal }))
      .rejects.toBeInstanceOf(DailyBriefTurnAbortedError)
    expect(continues).toHaveLength(0)
    expect(runner.finish).not.toHaveBeenCalled()
  })

  it('opens the writing session under the edition\'s own period, so two periods cannot overwrite one session', async () => {
    const started: Array<{ periodId?: string }> = []
    const runner = {
      start: vi.fn(async (input: { periodId?: string }) => {
        started.push(input)
        return {
          sessionId: 's1', created: true, toolInvocations: [],
          assistantText: JSON.stringify({ stage: 'select', news: ['news:n1'], macro: [], next: [], requests: [] })
        }
      }),
      continue: vi.fn(async () => ({ assistantText: '{}', toolInvocations: [] })),
      finish: vi.fn(async () => undefined)
    }
    const period = (periodId: string) => {
      const base = document('en-US')
      return { ...base, edition: { ...base.edition, periodId } } as typeof base
    }

    await runDailyBriefAgentTurn({ runner, document: period('period_a'), locale: 'en-US' })
    await runDailyBriefAgentTurn({ runner, document: period('period_b'), locale: 'en-US' })

    // The session key carries the period; a shared `default` key would have the second run write
    // over the first period's conversation.
    expect(started.map((input) => input.periodId)).toEqual(['period_a', 'period_b'])
  })

  it('hands the whole turn (fresh part + every continuation) to the runner\'s per-bot task lane', async () => {
    const order: string[] = []
    const { runner } = fakeRunner()
    const runInTaskLane = vi.fn(async (workKey: string, task: () => Promise<unknown>) => {
      order.push(`lane-enter:${workKey}`)
      try {
        return await task()
      } finally {
        order.push('lane-exit')
      }
    })
    const start = runner.start
    const continueTurn = runner.continue
    const finish = runner.finish
    const wrapped = {
      ...runner,
      start: vi.fn(async (input: Parameters<typeof start>[0]) => {
        order.push('start')
        return start(input)
      }),
      continue: vi.fn(async (...args: Parameters<typeof continueTurn>) => {
        order.push('continue')
        return continueTurn(...args)
      }),
      finish: vi.fn(async (...args: Parameters<typeof finish>) => {
        order.push('finish')
        return finish(...args)
      }),
      runInTaskLane
    }

    const runnerForTurn = wrapped as unknown as Parameters<typeof runDailyBriefAgentTurn>[0]['runner']
    await runDailyBriefAgentTurn({ runner: runnerForTurn, document: document('en-US'), locale: 'en-US' })

    expect(runInTaskLane).toHaveBeenCalledTimes(1)
    expect(runInTaskLane.mock.calls[0]?.[0]).toBe('briefing:2026-10-30:default:en-US')
    expect(order[0]).toBe('lane-enter:briefing:2026-10-30:default:en-US')
    expect(order.at(-1)).toBe('lane-exit')
    expect(order).toContain('start')
    expect(order).toContain('continue')
    expect(order).toContain('finish')
    expect(order.indexOf('finish')).toBeLessThan(order.length - 1)
  })

  it('writes the first task, the fact card and the field answers in English for en-US', async () => {
    const { starts, continues, runner } = fakeRunner()
    await runDailyBriefAgentTurn({ runner, document: document('en-US'), locale: 'en-US' })
    expect(starts[0]?.context?.label).toBe('Daily brief facts')
    expect(starts[0]?.displayText).toContain('Task 1/2')
    expect(starts[0]?.displayText).toContain('Macro candidates 1')
    expect(starts[0]?.displayText).not.toMatch(CJK)
    const field = continues.find((text) => text.startsWith('FIELD RESPONSE'))
    expect(field).toContain('actual=3.4%')
    expect(field).toContain('translation=not collected')
    expect(field).not.toMatch(CJK)
  })

  it('shows the data facts in the selection pass and carries a data include into the writing pass', async () => {
    const { starts, continues, runner } = fakeRunner({
      stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: [], data: ['data:leverage']
    })
    await runDailyBriefAgentTurn({ runner, document: document('en-US'), locale: 'en-US' })
    const selection = starts[0]?.prompt ?? ''
    expect(selection).toContain('data:leverage')
    expect(selection).toContain('"materiality"')
    const writing = continues.find((text) => text.includes('Write this exact JSON shape')) ?? ''
    expect(writing).toContain('"factId": "data:leverage"')
    expect(writing).toContain('"visibility": "shown"')
    expect(writing).toContain('hiddenData')
  })

  it('keeps the Chinese session copy for zh-CN', async () => {
    const { starts, continues, runner } = fakeRunner()
    await runDailyBriefAgentTurn({ runner, document: document('zh-CN'), locale: 'zh-CN' })
    expect(starts[0]?.context?.label).toBe('日报输入事实')
    expect(starts[0]?.displayText).toContain('任务 1/2')
    expect(starts[0]?.displayText).toContain('宏观候选 1')
    const field = continues.find((text) => text.startsWith('FIELD RESPONSE'))
    expect(field).toContain('actual=3.4%')
    expect(field).toContain('translation=未收录')
  })

  it('lets the editor move the focus to a lower-ranked event with a BTC/ETH transmission', async () => {
    const selection = {
      stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: [],
      focus: 'CN.NBS_PMI',
      focusWhy: 'China growth surprises transmit to BTC/ETH through Asia risk appetite and the dollar.'
    }
    const { continues, runner } = scriptedRunner(selection, editorial(
      'CN.NBS_PMI',
      'China growth surprises transmit to BTC/ETH through Asia risk appetite and the dollar.'
    ))

    const result = await runDailyBriefAgentTurn({ runner, document: withNextCandidates(), locale: 'en-US' })

    expect(result.state).toBe('accepted')
    if (result.state !== 'accepted') return
    expect(result.document.next.focus?.eventKey).toBe('CN.NBS_PMI')
    expect(result.document.next.focus?.why).toContain('BTC/ETH')
    const writing = continues.find((text) => text.includes('Write this exact JSON shape')) ?? ''
    expect(writing).toContain('"eventKey": "CN.NBS_PMI"')
    expect(writing).toContain('"focus": true')
  })

  it('names the edition language in the language repair, not just "this edition\'s language"', async () => {
    // `MI-2-R85` 口径：命中语言之后的那次修复重写，提示里要带**命中路径与本期语言**。
    // 只说「本期语言」时，刚用错语言的模型最容易把它读成「我刚写的那种」——这一条钉住它必须说出来。
    const selection = { stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: [] }
    const { continues, runner } = scriptedRunner(selection, editorial(
      'US.FOMC',
      '为什么这件事重要：它会改变利率预期'
    ))

    const result = await runDailyBriefAgentTurn({ runner, document: withNextCandidates(), locale: 'en-US' })

    const repair = continues[1] ?? ''
    expect(repair).toContain('LOCALE: en-US')
    expect(repair).toContain('English')
    expect(repair).toContain('next.focus.why')
    expect(result.state).toBe('failed')
  })

  it('falls back to the relevance leader when the chosen focus has no BTC/ETH transmission', async () => {
    const selection = {
      stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: [],
      focus: 'CN.NBS_PMI',
      focusWhy: 'It is the first event on the calendar.'
    }
    const { continues, runner } = scriptedRunner(selection, editorial(
      'US.FOMC',
      'The policy path sets the discount rate on BTC and ETH.'
    ))

    const result = await runDailyBriefAgentTurn({ runner, document: withNextCandidates(), locale: 'en-US' })

    expect(result.state).toBe('accepted')
    if (result.state !== 'accepted') return
    expect(result.document.next.focus?.eventKey).toBe('US.FOMC')
    expect(result.document.next.focus?.why).toContain('BTC and ETH')
    const writing = continues.find((text) => text.includes('Write this exact JSON shape')) ?? ''
    expect(writing).toContain('"eventKey": "US.FOMC"')
  })

  // 选材可以少列，但不许把一级事件筛没（Chief 2026-11-16）：模型只选了 PMI 时，CPI 仍要出现。
  it('keeps every high-grade candidate the editor did not select, and never a candidate without a grade', async () => {
    // R44：必须出现＝**候选里档为高的全部**。以前按身份认（FOMC / CPI / 非农），
    // 于是同族的未分级事件也会被抬回来——两个判据打架。现在只认档。
    const base = withNextCandidates()
    const cpi = {
      eventKey: 'US.CPI.NSA.YOY.2026-10', title: 'CPI year over year', at: '2026-11-03T13:30:00.000Z',
      importance: 'high' as const, category: 'economic-indicator' as const,
      relevance: { score: 94, role: 'inflation' as const, reasonCode: 'inflation-discount-rate' }
    }
    const ungradedLabor = {
      eventKey: 'US.NFP.2026-11', title: 'Nonfarm payrolls', at: '2026-11-06T12:30:00.000Z',
      category: 'economic-indicator' as const,
      relevance: { score: 90, role: 'labor' as const, reasonCode: 'labor-market' }
    }
    const document = { ...base, next: { ...base.next, candidates: [...(base.next.candidates ?? []), cpi, ungradedLabor] } }
    const selection = { stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: ['CN.NBS_PMI'] }
    const { runner } = scriptedRunner(selection, editorial(
      'US.FOMC',
      'The policy path sets the discount rate for BTC and ETH.'
    ))

    const result = await runDailyBriefAgentTurn({ runner, document, locale: 'en-US' })

    expect(result.state).toBe('accepted')
    if (result.state !== 'accepted') return
    const keys = result.document.next.items.map((item) => item.eventKey)
    expect(keys).toContain('US.CPI.NSA.YOY.2026-10')
    expect(keys).toContain('CN.NBS_PMI')
    // 同族但没档的那条不再被「必须出现」抬回来。
    expect(keys).not.toContain('US.NFP.2026-11')
    // 高影响排在前面；上限仍然遵守。
    expect(keys[0]).toBe('US.CPI.NSA.YOY.2026-10')
    expect(keys.length).toBeLessThanOrEqual(3)
  })

  it('ignores an unknown focus key instead of failing the edition', async () => {
    const selection = {
      stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: [],
      focus: 'XX.UNKNOWN',
      focusWhy: 'It changes the dollar and BTC/ETH liquidity.'
    }
    const { runner } = scriptedRunner(selection, editorial(
      'US.FOMC',
      'The policy path sets the discount rate on BTC and ETH.'
    ))

    const result = await runDailyBriefAgentTurn({ runner, document: withNextCandidates(), locale: 'en-US' })

    expect(result.state).toBe('accepted')
    if (result.state !== 'accepted') return
    expect(result.document.next.focus?.eventKey).toBe('US.FOMC')
  })

  it('shows a no-consensus event the editor selected and explained with actual vs previous', async () => {
    const selection = {
      stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI', 'macro:US.PPI'], next: [],
      focus: 'US.FOMC',
      focusWhy: 'The policy path sets the discount rate for BTC and ETH.'
    }
    const written = {
      ...editorial('US.FOMC', 'The policy path sets the discount rate for BTC and ETH.'),
      items: [
        { factId: 'news:n1', why: 'Stablecoin supply keeps shrinking and pulls bids away.' },
        { factId: 'macro:US.CPI', why: 'The CPI beat keeps the discount rate higher for longer.' },
        { factId: 'macro:US.PPI', why: 'PPI printed 0.4% against 0.2% previously, so pipeline pressure is still firm.' }
      ]
    }
    const { runner } = scriptedRunner(selection, written)

    const result = await runDailyBriefAgentTurn({ runner, document: withNoConsensusMacro(), locale: 'en-US' })

    expect(result.state).toBe('accepted')
    if (result.state !== 'accepted') return
    const ppi = result.document.news.macro.find((item) => item.eventKey === 'US.PPI')
    expect(ppi).toMatchObject({ importance: 'high', actual: '0.4%', previous: '0.2%', visibility: 'shown' })
    expect(ppi?.why).toContain('0.4%')
    expect(ppi?.consensus).toBeUndefined()
    expect(result.document.provenance.selectionAudit?.shown).toContain('macro:US.PPI')
  })

  it('leaves a no-consensus event hidden when the editor does not select it', async () => {
    const selection = {
      stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: [],
      hidden: [{ factId: 'macro:US.PPI', reason: 'Low crypto relevance: the move is already in the price.' }],
      focus: 'US.FOMC',
      focusWhy: 'The policy path sets the discount rate for BTC and ETH.'
    }
    const { runner } = scriptedRunner(selection, editorial('US.FOMC', 'The policy path sets the discount rate for BTC and ETH.'))

    const result = await runDailyBriefAgentTurn({ runner, document: withNoConsensusMacro(), locale: 'en-US' })

    expect(result.state).toBe('accepted')
    if (result.state !== 'accepted') return
    expect(result.document.news.macro.find((item) => item.eventKey === 'US.PPI')).toBeUndefined()
    expect(result.document.provenance.selectionAudit?.hidden).toContainEqual({
      factId: 'macro:US.PPI', reason: 'Low crypto relevance: the move is already in the price.'
    })
  })

  it('leaves a no-consensus event hidden when the editor hides it for low relevance', async () => {
    const selection = {
      stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI', 'macro:US.PPI'], next: [],
      focus: 'US.FOMC',
      focusWhy: 'The policy path sets the discount rate for BTC and ETH.'
    }
    const written = {
      ...editorial('US.FOMC', 'The policy path sets the discount rate for BTC and ETH.'),
      hidden: [{ factId: 'macro:US.PPI', reason: 'Low crypto relevance: the move is already in the price.' }]
    }
    const { runner } = scriptedRunner(selection, written)

    const result = await runDailyBriefAgentTurn({ runner, document: withNoConsensusMacro(), locale: 'en-US' })

    expect(result.state).toBe('accepted')
    if (result.state !== 'accepted') return
    expect(result.document.news.macro.find((item) => item.eventKey === 'US.PPI')).toMatchObject({
      visibility: 'hidden', visibilityReason: 'Low crypto relevance: the move is already in the price.'
    })
  })

  it('never hands the writing model an event whose actual is missing (A0.12)', async () => {
    // 用户 2026-11-05 那类窗口：有事件、还没拿到值。它照常显示（值那一格不渲染），但两份写作素材
    // ——事实卡与选材提示词——都不许出现它，否则模型会把"我们没拿到"写成一句判断。
    const base = withNextCandidates()
    const waiting = {
      eventKey: 'US.EIA', title: 'EIA crude stocks', scheduledAt: '2026-10-29T15:00:00.000Z',
      importance: 'high' as const, surprise: { direction: 'consensus-unavailable' as const }
    }
    const source = {
      ...base,
      news: { ...base.news, macro: [...base.news.macro, waiting], macroCandidates: [...base.news.macro, waiting] },
      notes: { macroHighImpactCount: 2 }
    }
    const selection = {
      stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: [],
      focus: 'US.FOMC',
      focusWhy: 'The policy path sets the discount rate for BTC and ETH.'
    }
    const { starts, continues, runner } = scriptedRunner(selection, editorial('US.FOMC', 'The policy path sets the discount rate for BTC and ETH.'))

    const result = await runDailyBriefAgentTurn({ runner, document: source, locale: 'en-US' })

    expect(starts[0]?.displayText).toContain('Macro candidates 1')
    expect(starts[0]?.displayText).not.toContain('EIA crude stocks')
    expect(JSON.stringify(starts[0]?.prompt)).not.toContain('EIA crude stocks')
    expect(continues.join('\n')).not.toContain('EIA crude stocks')
    // 版面不能因为"模型没写过它"就把它藏掉：没有值不等于没有这件事。
    expect(result.state).toBe('accepted')
    if (result.state !== 'accepted') return
    const waitingItem = result.document.news.macro.find((item) => item.eventKey === 'US.EIA')
    expect(waitingItem).toMatchObject({ visibility: 'shown' })
    expect(waitingItem?.why).toBeUndefined()
  })

  it('shows every macro release the editor selected, with no cap (2026-11-06)', async () => {
    const source = withManyMacro()
    const candidates = source.news.macroCandidates!
    // 用户 2026-11-06：AI 判定有用的全部显示，四条上限取消。
    const expected = candidates
    const selection = {
      stage: 'select', news: ['news:n1'], macro: candidates.map((item) => `macro:${item.eventKey}`), next: [],
      focus: 'US.FOMC',
      focusWhy: 'The policy path sets the discount rate for BTC and ETH.'
    }
    const written = {
      ...editorial('US.FOMC', 'The policy path sets the discount rate for BTC and ETH.'),
      items: [
        { factId: 'news:n1', why: 'Stablecoin supply keeps shrinking and pulls bids away.' },
        ...expected.map((item) => ({ factId: `macro:${item.eventKey}`, why: 'The release changes the discount-rate path for BTC.' }))
      ]
    }
    const { runner } = scriptedRunner(selection, written)

    const result = await runDailyBriefAgentTurn({ runner, document: source, locale: 'en-US' })

    expect(result.state).toBe('accepted')
    if (result.state !== 'accepted') return
    expect(result.document.news.macro.map((item) => item.eventKey)).toEqual(expected.map((item) => item.eventKey))
    // 没有"超出上限被藏起来"的条目：藏的理由里不再出现 cap。
    const hidden = result.document.provenance.selectionAudit?.hidden ?? []
    expect(hidden.some((entry) => /cap reached/.test(entry.reason))).toBe(false)
  })
})

describe('the repair budget', () => {
  it('rewrites three times and checks four, and every round carries a name', async () => {
    // A run that never produces a valid reply: the model says "{}" every time, so every check fails.
    const { runner } = fakeRunner()
    const stages: { id: string; state: string }[] = []
    const result = await runDailyBriefAgentTurn({
      runner: runner as never,
      document: document('zh-CN'),
      locale: 'zh-CN',
      onStage: (event: { stage: string; state: string }) => { stages.push({ id: event.stage, state: event.state }) }
    })

    expect(result.state).toBe('failed')
    // The number is one constant, and the run honours it: three repairs means four checks.
    expect(maximumRepairRounds).toBe(3)
    const repairs = stages.filter((stage) => stage.id.startsWith('repair-') && stage.state === 'begin').map((stage) => stage.id)
    expect(repairs).toEqual(['repair-1', 'repair-2', 'repair-3'])
    const checks = stages.filter((stage) => stage.id === 'validation' && stage.state === 'begin')
    expect(checks).toHaveLength(maximumRepairRounds + 1)
  })
})

describe('the citable set (Chief 2026-11-06)', () => {
  const selection = {
    stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: [],
    focus: 'US.FOMC',
    focusWhy: 'The policy path sets the discount rate on BTC and ETH.'
  }

  it('marks which ids the writing pass may cite, and needs no repair when it stays inside them', async () => {
    const { continues, runner } = scriptedRunner(selection, editorial('US.FOMC', selection.focusWhy))
    const stages: { id: string; state: string }[] = []
    const result = await runDailyBriefAgentTurn({
      runner, document: withNextCandidates(), locale: 'en-US',
      onStage: (event: { stage: string; state: string }) => { stages.push({ id: event.stage, state: event.state }) }
    })

    expect(result.state).toBe('accepted')
    // 写作素材里明说"哪些 id 可以被引用"，候选（隐藏的）不在其中。
    const writing = continues.find((text) => text.includes('Write this exact JSON shape')) ?? ''
    expect(writing).toContain('"citable"')
    expect(writing).toContain('"news:n1"')
    expect(writing).toContain('"macro:US.CPI"')
    // 一次过：一版正常产出不该多花一轮修复。
    expect(stages.filter((stage) => stage.id === 'validation' && stage.state === 'begin')).toHaveLength(1)
    expect(stages.filter((stage) => stage.id.startsWith('repair-'))).toHaveLength(0)
  })

  it('names the refused citation in the repair round, so the next try can drop it', async () => {
    const bad = {
      ...editorial('US.FOMC', selection.focusWhy),
      items: [
        { factId: 'news:n1', why: 'Stablecoin supply keeps shrinking and pulls bids away.' },
        { factId: 'macro:US.CPI', why: 'The CPI beat keeps the discount rate higher for longer.' },
        { factId: 'news:dropped-1', why: 'A headline the selection stage left out.' }
      ]
    }
    const { continues, runner } = scriptedRunner(selection, bad)
    await runDailyBriefAgentTurn({ runner, document: withNextCandidates(), locale: 'en-US' })

    const repair = continues.find((text) => text.includes('failed validation')) ?? ''
    expect(repair).toContain('news:dropped-1')
  })

  it('really runs one repair after an unparsable reply, and accepts the repaired answer', async () => {
    // 兜底必须真的跑起来：第一稿不是 JSON，重写一次给出合法 JSON，这一版就该成功。
    let rounds = 0
    const continues: string[] = []
    const stages: { id: string; state: string; failureCode?: string }[] = []
    const runner = {
      start: vi.fn(async () => ({ sessionId: 's1', created: true, assistantText: JSON.stringify({
        stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: []
      }), toolInvocations: [] })),
      continue: vi.fn(async (_sessionId: string, text: string) => {
        continues.push(text)
        rounds += 1
        return { assistantText: rounds === 1 ? 'I could not finish that.' : JSON.stringify(editorial('US.FOMC', 'The policy path sets the discount rate for BTC and ETH.')), toolInvocations: [] }
      }),
      finish: vi.fn(async () => undefined)
    }

    const result = await runDailyBriefAgentTurn({
      runner, document: withNextCandidates(), locale: 'en-US',
      onStage: (event: { stage: string; state: string; failureCode?: string }) => { stages.push({ id: event.stage, state: event.state, ...(event.failureCode ? { failureCode: event.failureCode } : {}) }) }
    })

    expect(result.state).toBe('accepted')
    expect(continues.filter((text) => text.includes('failed validation'))).toHaveLength(1)
    const repair = stages.filter((stage) => stage.id === 'repair-1')
    expect(repair.map((stage) => stage.state)).toEqual(['begin', 'success'])
  })

  it('refuses an English edition that stays Chinese after one repair, and names the section', async () => {
    // B6 / `04` §3.4.2：语言按**渲染出来的文档**判（不是模型那份 JSON），命中先重写一次；
    // 重写仍命中 → 整版拒发（`invalid-output-language`），**不删段、不翻译**。读者看到的是
    // 「语言与本期不一致 + 重写也没改过来」；日志里点名到段（`next.focus.why`），
    // 好让下一个人知道是哪个字段写错了语言，而不是只知道"整份不对"。
    const chinese = '资金面转弱，稳定币连续收缩，风险偏好回落。'
    const continues: string[] = []
    const finishes: string[] = []
    const runner = {
      start: vi.fn(async () => ({ sessionId: 's1', created: true, assistantText: JSON.stringify({
        stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: []
      }), toolInvocations: [] })),
      continue: vi.fn(async (_sessionId: string, text: string) => {
        continues.push(text)
        // 写作与重写都写成中文：这是「英文期里混进中文」的最坏情形。
        return { assistantText: JSON.stringify(editorial('US.FOMC', chinese)), toolInvocations: [] }
      }),
      finish: vi.fn(async (_sessionId: string, outcome: string) => { finishes.push(outcome) })
    }

    const result = await runDailyBriefAgentTurn({ runner, document: withNextCandidates(), locale: 'en-US' })

    expect(result.state).toBe('failed')
    if (result.state !== 'failed') throw new Error('an English edition written in Chinese must be refused')
    expect(result.failureCode).toBe('invalid-output-language')
    // 只重写一次，且重写要求说的是「本期语言」这条要求，不是句式规则。
    const languageRepairs = continues.filter((text) => text.includes('contains text that is not written in'))
    expect(languageRepairs).toHaveLength(1)
    expect(languageRepairs[0]).toContain('next.focus.why')
    // 拒发时点名到段：这是日志/排查能读到的那一层。
    expect(result.failureDetail).toBe('next.focus.why')
    expect(finishes).toEqual(['failed'])
  })

  it('records a stopped turn as cancelled, never as the model writing bad JSON', async () => {
    // 真机：应用在写作中途被关，运行时把回合停成「已停止。」。它不是一个坏答案，
    // 拿去解析只会得到 invalid-json，再去重写只会撞上已释放的运行时。
    const stages: { id: string; state: string; failureCode?: string }[] = []
    const continues: string[] = []
    const finish = vi.fn(async () => undefined)
    const runner = {
      start: vi.fn(async () => ({ sessionId: 's1', created: true, assistantText: JSON.stringify({
        stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: []
      }), toolInvocations: [] })),
      continue: vi.fn(async (_sessionId: string, text: string) => {
        continues.push(text)
        return { assistantText: '已停止。', toolInvocations: [], stopped: true }
      }),
      finish
    }

    const result = await runDailyBriefAgentTurn({
      runner, document: withNextCandidates(), locale: 'en-US',
      onStage: (event: { stage: string; state: string; failureCode?: string }) => { stages.push({ id: event.stage, state: event.state, ...(event.failureCode ? { failureCode: event.failureCode } : {}) }) }
    })

    expect(result).toMatchObject({ state: 'failed', failureCode: 'run-interrupted' })
    expect(stages.find((stage) => stage.id === 'writing' && stage.state === 'failed')?.failureCode).toBe('run-interrupted')
    expect(stages.some((stage) => stage.id === 'validation')).toBe(false)
    expect(continues.filter((text) => text.includes('failed validation'))).toHaveLength(0)
    expect(finish).toHaveBeenCalledWith('s1', 'abandoned')
  })

  it('never reads a disposed runtime out of the error text — that sentence is not a protocol', async () => {
    // 2026-11-07 改判：旧版逐字比对「Agent session runtime is disposed.」来认定"应用被关闭"，
    // 那是拿提示语当协议。现在中断只在 `paused + stopReason.kind === 'runtime-stop'` 上认
    // （见 `dailyBriefAgentRunner.test.ts` 的三支）；抛出来的错误按类型化名字归类。
    // 于是这里不再冒充"应用被关闭"，也不再冒充超时：保留这一轮真正的失败码 `invalid-json`。
    let rounds = 0
    const stages: { id: string; state: string; failureCode?: string }[] = []
    const runner = {
      start: vi.fn(async () => ({ sessionId: 's1', created: true, assistantText: JSON.stringify({
        stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: []
      }), toolInvocations: [] })),
      continue: vi.fn(async () => {
        rounds += 1
        if (rounds === 1) return { assistantText: 'not json at all', toolInvocations: [] }
        throw new Error('Agent session runtime is disposed.')
      }),
      finish: vi.fn(async () => undefined)
    }

    const result = await runDailyBriefAgentTurn({
      runner, document: withNextCandidates(), locale: 'en-US',
      onStage: (event: { stage: string; state: string; failureCode?: string }) => { stages.push({ id: event.stage, state: event.state, ...(event.failureCode ? { failureCode: event.failureCode } : {}) }) }
    })

    expect(result.state).toBe('failed')
    if (result.state !== 'failed') return
    expect(result.failureCode).toBe('invalid-json')
    expect(result.failureCode).not.toBe('run-interrupted')
    expect(result.failureCode).not.toBe('editorial-timeout')
    expect(result.failureDetail).toContain('Agent session runtime is disposed.')
    expect(stages.find((stage) => stage.id === 'repair-1' && stage.state === 'failed')?.failureCode).toBe('invalid-json')
  })

  it('keeps invalid-json when the repair fails for a reason that is not a cancellation', async () => {
    let rounds = 0
    const runner = {
      start: vi.fn(async () => ({ sessionId: 's1', created: true, assistantText: JSON.stringify({
        stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: []
      }), toolInvocations: [] })),
      continue: vi.fn(async () => {
        rounds += 1
        if (rounds === 1) return { assistantText: 'the model rambled instead of answering', toolInvocations: [] }
        throw new Error('provider returned 500')
      }),
      finish: vi.fn(async () => undefined)
    }

    const result = await runDailyBriefAgentTurn({ runner, document: withNextCandidates(), locale: 'en-US' })

    expect(result.state).toBe('failed')
    if (result.state !== 'failed') return
    expect(result.failureCode).toBe('invalid-json')
    // 失败明细里要有它到底长什么样的一小段，下一次不必靠猜。
    expect(result.failureDetail).toContain('unparsable: the model rambled')
    expect(result.failureDetail).toContain('provider returned 500')
  })

  it('does not call an unrelated "stopped" error an app close', async () => {
    // 架构师保留项：宽泛词（stopped/interrupted）会把上游网络错误说成「应用被关闭了」。
    // 只有运行时自己那句固定文案才算中断；其余一律落回这一轮真正的失败码。
    let rounds = 0
    const runner = {
      start: vi.fn(async () => ({ sessionId: 's1', created: true, assistantText: JSON.stringify({
        stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: []
      }), toolInvocations: [] })),
      continue: vi.fn(async () => {
        rounds += 1
        if (rounds === 1) return { assistantText: 'not json at all', toolInvocations: [] }
        throw new Error('upstream stream stopped by peer')
      }),
      finish: vi.fn(async () => undefined)
    }

    const result = await runDailyBriefAgentTurn({ runner, document: withNextCandidates(), locale: 'en-US' })

    expect(result.state).toBe('failed')
    if (result.state !== 'failed') return
    expect(result.failureCode).toBe('invalid-json')
    expect(result.failureCode).not.toBe('run-interrupted')
    expect(result.failureDetail).toContain('stopped by peer')
  })

  it('keeps the provider’s own failure code when the model errors mid-writing (v2.166)', async () => {
    // 架构师退回项：`error` 不是"应用被关"。三种终态分开后，provider 报错必须保留它自己的码，
    // 明细里也不许出现"应用被关闭"那种说法（那是另一件事）。
    const runner = {
      start: vi.fn(async () => ({ sessionId: 's1', created: true, toolInvocations: [], assistantText: JSON.stringify({
        stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: []
      }) })),
      continue: vi.fn(async () => ({ assistantText: '', toolInvocations: [], stopped: true, stoppedReason: 'failed' as const, failureCode: 'provider-error', failureDetail: 'provider-request-failed' })),
      finish: vi.fn(async () => undefined)
    }

    const result = await runDailyBriefAgentTurn({ runner, document: withNextCandidates(), locale: 'en-US' })

    expect(result.state).toBe('failed')
    if (result.state !== 'failed') return
    expect(result.failureCode).toBe('provider-error')
    expect(result.failureDetail).toContain('provider-request-failed')
    expect(result.failureDetail).not.toContain('stopped mid-turn')
    // 不是"没写完"那种中断：这一期按失败收，下一次不会再被当成应用退出。
    expect(runner.finish).toHaveBeenCalledWith('s1', 'failed')
  })

  it('still calls a runtime stopped on its own an interrupted run (v2.166)', async () => {
    // 另一半判据：应用正在关闭时仍然是 `run-interrupted`，不许因为上一处改动被一起吃成取消或失败。
    const runner = {
      start: vi.fn(async () => ({ sessionId: 's1', created: true, toolInvocations: [], assistantText: JSON.stringify({
        stage: 'select', news: ['news:n1'], macro: ['macro:US.CPI'], next: []
      }) })),
      continue: vi.fn(async () => ({ assistantText: '', toolInvocations: [], stopped: true, stoppedReason: 'run-interrupted' as const })),
      finish: vi.fn(async () => undefined)
    }

    const result = await runDailyBriefAgentTurn({ runner, document: withNextCandidates(), locale: 'en-US' })

    expect(result.state).toBe('failed')
    if (result.state !== 'failed') return
    expect(result.failureCode).toBe('run-interrupted')
    expect(result.failureDetail).toBe('runtime stopped mid-turn')
    expect(runner.finish).toHaveBeenCalledWith('s1', 'abandoned')
  })
})

describe('模型自己报错时不冒充「格式不合法」（用户 2026-12-01 真机：402 余额不足）', () => {
  /** 平台把 402 报成 `status: 'error'` + `agent.runtime.provider-account-balance-insufficient`。 */
  const quotaStopped = {
    stopped: true as const,
    stoppedReason: 'failed' as const,
    failureCode: 'model-quota-exhausted',
    failureDetail: 'provider-account-balance-insufficient'
  }
  const runner = (startResult: Record<string, unknown>) => ({
    start: vi.fn(async () => ({ sessionId: 's1', created: true, toolInvocations: [], ...startResult })),
    continue: vi.fn(async () => ({ assistantText: '{}', toolInvocations: [] })),
    finish: vi.fn(async () => undefined)
  })

  it('selection 阶段就是 provider 失败：按 reason 收口，且**不发纠正轮**（断言 continue 零调用）', async () => {
    const r = runner({ assistantText: '', ...quotaStopped })
    const result = await runDailyBriefAgentTurn({ runner: r as never, document: document('zh-CN'), locale: 'zh-CN' })
    expect(result).toMatchObject({ state: 'failed', failureCode: 'model-quota-exhausted' })
    expect(r.continue).toHaveBeenCalledTimes(0)
  })

  it('正常回话但 JSON 不合法：仍然是 invalid-shape，纠正轮照发一次', async () => {
    const r = runner({ assistantText: 'I could not finish that.' })
    // 纠正轮回的是合法 JSON，但缺 stage=select，于是整轮按 invalid-shape 收口——重点是纠正轮**发过**。
    r.continue = vi.fn(async () => ({ assistantText: '{"stage":"other"}', toolInvocations: [] }))
    const result = await runDailyBriefAgentTurn({ runner: r as never, document: document('zh-CN'), locale: 'zh-CN' })
    expect(result).toMatchObject({ state: 'failed', failureCode: 'invalid-shape', failureDetail: 'selection' })
    expect(r.continue).toHaveBeenCalledTimes(1)
  })
})
