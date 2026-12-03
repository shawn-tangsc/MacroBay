import { describe, expect, it } from 'vitest'

import type { BriefingConclusionSynthesis, BriefingPriorConclusion, DailyBriefingDocument } from '../../../contracts/dailyBriefing'
import { applyDailyBriefingEditorial, validateDailyBriefingEditorial } from './dailyBriefingValidation'
import { briefingConclusionBasis, validateConclusionSynthesis } from './dailyBriefingConclusionValidation'
import { briefingEditionRowIds } from './dailyBriefingEditionSet'
import { directionChangeOf } from './dailyBriefingConclusionMerge'
import { validateEditorialForPeriod } from './dailyBriefingPeriodFactsValidation'
import { repairPromptFor } from './dailyBriefingPrompt'

const document = (): DailyBriefingDocument => ({
  schemaVersion: 1,
  policyVersion: 'daily-briefing.v1',
  edition: {
    date: '2026-10-30', locale: 'zh-CN', generatedAt: '2026-10-30T00:30:00.000Z',
    windowStart: '2026-10-29T00:30:00.000Z', windowEnd: '2026-10-30T00:30:00.000Z', timeZone: 'Asia/Shanghai'
  },
  status: {
    readings: [
      { id: 'fear-greed', state: 'available' }, { id: 'funding', state: 'available' },
      { id: 'capital', state: 'available' }, { id: 'calendar', state: 'available' }
    ],
    readingsAvailable: 4, readingsTotal: 4
  },
  lede: { source: 'template', text: '', generatedAt: '2026-10-30T00:30:00.000Z' },
  news: {
    items: [{
      itemId: 'n1', title: 'Risk appetite fades', sourceName: 'CoinDesk RSS',
      publishedAt: '2026-10-30T00:00:00.000Z', polarity: 'bearish', strength: 3, confidence: 80, symbols: ['BTC']
    }],
    macro: [{
      eventKey: 'US.CPI', title: 'cpi', scheduledAt: '2026-10-29T12:30:00.000Z',
      importance: 'high', actual: '3.4%', previous: '3.1%', consensus: '3.2%',
      surprise: { direction: 'beat', value: 0.2, unit: 'pp' }
    }],
    notes: {}
  },
  data: {
    market: [{
      id: 'btc', labelKey: 'dailyBriefing.row.btc',
      importance: { tier: 'must', source: 'rule', reasonCode: 'largest-move' },
      state: 'available', value: { number: -1.1, format: 'percent' }, change: null,
      window: '24h', observedAt: '2026-10-30T00:25:00.000Z'
    }],
    funds: [
      {
        id: 'etf-btc', group: 'funds', labelKey: 'dailyBriefing.row.etfBtc',
        importance: { tier: 'support', source: 'rule', reasonCode: 'context' },
        state: 'available', value: { number: -643_200_000, format: 'flow-usd' }, change: null,
        window: 'trading-day', observedAt: '2026-10-30T00:20:00.000Z'
      },
      {
        id: 'funding-btc', group: 'funds', labelKey: 'dailyBriefing.row.fundingBtc',
        importance: { tier: 'support', source: 'rule', reasonCode: 'context' },
        state: 'available', value: { number: 0.0036, format: 'percent' }, change: null,
        window: '24h', observedAt: '2026-10-30T00:20:00.000Z'
      }
    ],
    sentiment: {
      fearGreed: null,
      news: { state: 'available', counts: { bearish: 1, bullish: 0, mixed: 0, neutral: 0 }, itemCount: 1 }
    }
  },
  conclusion: {
    summaryId: 's1', publishedAt: '2026-10-30T00:00:00.000Z', direction: 'bearish', directions: [],
    summary: 'Stablecoin contraction pulls bids away.', conditions: [], invalidations: [],
    counterEvidence: [], topSignal: null, dataGaps: [], caveats: [], synthesis: 'fallback'
  },
  next: { items: [] },
  citations: [],
  provenance: { summaryId: 's1', readAt: '2026-10-30T00:30:00.000Z' }
})

const editorial = (conclusionSynthesis?: unknown) => ({
  lede: 'CPI 超预期与资金面收缩同向，BTC 承压。',
  ledePattern: 'tension',
  items: [
    { factId: 'news:n1', why: '风险偏好回落。' },
    { factId: 'macro:US.CPI', why: 'CPI 超预期压低降息预期。' }
  ],
  hidden: [],
  importance: [],
  ...(conclusionSynthesis !== undefined ? { conclusionSynthesis } : {})
})

const bearishPrior = (): BriefingPriorConclusion => ({
  id: 'analysis:mi-as-1', source: 'analysis', observedAt: '2026-10-29T08:00:00.000Z',
  asOf: '2026-10-29T08:00:00.000Z', direction: 'bearish', confidence: 'high',
  summary: 'Flows pull bids away.', rationale: 'Flows turned negative.', evidenceRefs: ['ev-1']
})

const bullishBriefPrior = (): BriefingPriorConclusion => ({
  id: 'daily-brief:2026-10-29:zh-CN', source: 'daily-brief', observedAt: '2026-10-29T20:00:00.000Z',
  asOf: '2026-10-29T20:00:00.000Z', direction: 'bullish', confidence: 'medium',
  summary: 'Liquidity expansion supports bids.', rationale: 'Price lags flows.', evidenceRefs: ['ev-9']
})

// 按契约的结论形状造：宽对象会让 `direction`/`confidence` 拓宽成 string，
// 「方向与冻结事实相反要拒」这条判据在类型上就站不住。
const synthesis = (overrides: Partial<BriefingConclusionSynthesis> = {}): BriefingConclusionSynthesis => ({
  direction: 'bearish',
  confidence: 'high',
  summary: '美国 CPI 同比 3.4%，高于预期 3.2%，通过压低降息预期导致实际利率上行，BTC 因此承压下跌 1.10%。未来两到三个交易日基准情形偏空：BTC 弱于 ETH，若 ETF 流出维持在 -6.43 亿美元附近，反弹空间有限。',
  outlook: '未来两到三个交易日基准情形偏空：BTC 弱于 ETH，ETF 流出 -6.43 亿美元尚未收窄，反弹空间受限。',
  conditions: ['ETF 流出维持在 -6.43 亿美元附近，且资金费率不转负。'],
  counterEvidence: ['若 ETF 转为净流入 6.43 亿美元且 BTC 收复 1.10% 跌幅，则偏空判断失效。'],
  watch: ['ETF 净流出 -6.43 亿美元是否收窄', 'BTC 资金费率 0.00% 是否转负', '美国 CPI 3.4% 后的降息预期'],
  regimeChange: '与上一交易日相比，BTC 由持平转为下跌 1.10%，CPI 超预期后反弹没有延续。',
  confirmed: ['CPI 3.4% 高于预期 3.2%，BTC 的反弹在数据公布后停止。'],
  refuted: ['CPI 回落后 BTC 会反弹的判断被 3.4% 的实际值推翻。'],
  coreTension: 'CPI 3.4% 高于预期 3.2%，但 BTC 只下跌 1.10%，卖盘没有加速。',
  whatWouldChange: '若 BTC 收复 1.10% 跌幅且 ETF 转为净流入 6.43 亿美元，则偏空判断失效。',
  evidenceRefs: ['data:btc', 'macro:US.CPI', 'data:etf-btc'],
  ...overrides
})

/**
 * 交易日事实要交代是哪一天（用户 2026-11-29 真机）：11-29 那一期把 11-27 的 ETF 净流出写成当下事实。
 *
 * 判据只看两件**事实**：这段正文引用了那条事实的数字、却没出现它属于的那个交易日 → 拒收。
 * 不查句式、不列词表（「今天」「当日」这些词本身不是错，错的是读者看不出来那是哪一天的数据）。
 *
 * 夹具照库里那一版**存的样子**造：ETF 行的 `observedAt` 是 `2026-11-27T00:00:00.000Z`
 * （日收盘读数按那一场存 UTC 零点日期戳），本期 `windowEnd` 是 `2026-11-29T00:30:00.000Z`
 * ——美东 11-28，所以 11-27 那一场必须被点名。
 */
const staleEtfDocument = (): DailyBriefingDocument => {
  const base = document()
  return {
    ...base,
    edition: {
      ...base.edition,
      date: '2026-11-29',
      generatedAt: '2026-11-29T00:30:00.000Z',
      windowStart: '2026-11-28T00:30:00.000Z',
      windowEnd: '2026-11-29T00:30:00.000Z'
    },
    data: {
      ...base.data,
      funds: [
        { ...base.data.funds[0]!, observedAt: '2026-11-27T00:00:00.000Z' },
        base.data.funds[1]!
      ]
    }
  }
}

/** 修复后模型该写出来的样子：引用 -6.43 亿的每个字段都带上了 11-27。 */
const datedSynthesis = (overrides: Partial<BriefingConclusionSynthesis> = {}): BriefingConclusionSynthesis => synthesis({
  summary: '美国 CPI 同比 3.4%，高于预期 3.2%，通过压低降息预期导致实际利率上行，BTC 因此承压下跌 1.10%。上一交易日（11-27）ETF 净流出 -6.43 亿美元，反弹空间因此有限，偏空。',
  outlook: '未来两到三个交易日基准情形偏空：BTC 弱于 ETH，11-27 那个交易日的 ETF 流出 -6.43 亿美元尚未收窄。',
  conditions: ['11-27 交易日的 ETF 流出维持在 -6.43 亿美元附近，且资金费率不转负。'],
  counterEvidence: ['若 ETF 从 11-27 的净流出 -6.43 亿美元转为净流入 6.43 亿美元且 BTC 收复 1.10% 跌幅，则偏空判断失效。'],
  watch: ['BTC 现货 ETF 单日流出（11-27 为 -6.43 亿美元）是否收窄或转正', 'BTC 资金费率 0.00% 是否转负', '美国 CPI 3.4% 后的降息预期'],
  whatWouldChange: '若 BTC 收复 1.10% 跌幅，且 ETF 不再是 11-27 那样的 -6.43 亿美元流出，则偏空判断失效。',
  ...overrides
})

describe('日期写成数字的一部分：带上（MM-DD）后仍能过数字出处校验', () => {
  it('「-6.43 亿美元（11-27）」整串是合法写法——数字出处与日期判据同时成立', () => {
    // 提示词现在把那一场印在展示串里，模型会原样抄；日期里的 12/01 这类 token 必须仍在白名单内，
    // 否则修好日期又撞 unknown-number。
    const validation = validateConclusionSynthesis(datedSynthesis(), staleEtfDocument(), [bearishPrior()])
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    expect(validation.value.summary).toContain('（11-27）')
  })
})

describe('交易日事实必须交代是哪一天', () => {
  it('周末那期：正文引用了 11-27 的 ETF 净流出、却当成当下事实 → 拒收', () => {
    const validation = validateConclusionSynthesis(synthesis(), staleEtfDocument(), [bearishPrior()])
    expect(validation).toMatchObject({ ok: false, failureCode: 'missing-trading-day-date' })
    if (validation.ok) return
    // 细节要能指路：哪条事实、哪一天，修复轮照着改。
    expect(validation.detail).toContain('data:etf-btc')
    expect(validation.detail).toContain('11-27')
  })

  it('三处都写出那一天 → 通过', () => {
    const validation = validateConclusionSynthesis(datedSynthesis(), staleEtfDocument(), [bearishPrior()])
    expect(validation.ok).toBe(true)
  })

  it('只把结论改对、观察点里还是那个数 → 仍然拒收，并点名观察点（只改一处等于没改）', () => {
    const onlySummaryDated = datedSynthesis({
      watch: ['BTC 现货 ETF 单日流出 -6.43 亿美元是否收窄或转正', 'BTC 资金费率 0.00% 是否转负', '美国 CPI 3.4% 后的降息预期']
    })
    const validation = validateConclusionSynthesis(onlySummaryDated, staleEtfDocument(), [bearishPrior()])
    expect(validation).toMatchObject({ ok: false, failureCode: 'missing-trading-day-date' })
    if (validation.ok) return
    expect(validation.detail).toContain('watch')
    expect(validation.detail).toContain('11-27')
  })

  it('就是本期那天的数（交易日、ETF 当天）→ 不加那句也通过，不啰嗦', () => {
    const validation = validateConclusionSynthesis(synthesis(), document(), [bearishPrior()])
    expect(validation.ok).toBe(true)
  })
})

describe('六块必须写完，正文不设字数上限（用户 2026-11-30 定）', () => {
  it('长结论不再被拒：截断比写长更糟', () => {
    // 同一句话引同一批 FACTS 数字，拼到 600 字以上——以前被「summary 至多 600 字」打回。
    const longSummary = `${synthesis().summary} ${'ETF 流出 -6.43 亿美元，因为资金面转紧导致卖压持续；'.repeat(25)}`
    expect(longSummary.length).toBeGreaterThan(600)
    const validation = validateConclusionSynthesis(synthesis({ summary: longSummary }), document(), [bearishPrior()])
    expect(validation.ok).toBe(true)
  })

  it.each([
    ['summary', { summary: '' }],
    ['outlook', { outlook: '' }],
    ['conditions', { conditions: [] as string[] }],
    ['counterEvidence', { counterEvidence: [] as string[] }],
    ['watch', { watch: [] as string[] }],
    ['whatWouldChange', { whatWouldChange: '' }]
  ] as const)('六块齐全才算完成：缺 %s → 拒收', (_block, patch) => {
    const validation = validateConclusionSynthesis(synthesis(patch as Partial<BriefingConclusionSynthesis>), document(), [bearishPrior()])
    expect(validation.ok).toBe(false)
  })
})

describe('daily briefing conclusion synthesis', () => {
  const factDirection = (direction: 'bullish' | 'bearish' | 'undecided', rowIds = briefingEditionRowIds(document())) => ({ direction, rowIds })

  it('rejects a written direction opposite to the frozen facts instead of publishing it', () => {
    // The fixture the acceptance asks for: data layer says up, the writing says down.
    const validation = validateEditorialForPeriod(document(), editorial(synthesis()), 'zh-CN', [], [bearishPrior()], factDirection('bullish'))
    expect(validation).toMatchObject({ ok: false, failureCode: 'direction-conflict' })
  })

  it('accepts a written direction that matches the facts', () => {
    const validation = validateEditorialForPeriod(document(), editorial(synthesis()), 'zh-CN', [], [bearishPrior()], factDirection('bearish'))
    expect(validation.ok).toBe(true)
  })

  it('rejects an edition that dropped a row the run froze', () => {
    // The other fixture: the run froze three rows, the version would publish two.
    const shorter = briefingEditionRowIds(document()).slice(1)
    const validation = validateEditorialForPeriod(document(), editorial(synthesis()), 'zh-CN', [], [bearishPrior()], factDirection('bearish', shorter))
    expect(validation).toMatchObject({ ok: false, failureCode: 'row-set-mismatch' })
    if (!validation.ok) expect(validation.detail).toBeUndefined()
  })

  it('drops the model\'s own "direction changed" sentence when the structured comparison says it did not', () => {
    /* 2026-11-28 那版：头部「由偏空转为偏空」、结论「方向由区间转为偏空」——同一件事两处各说一遍。
       方向变化只准由 `comparison` 说；模型写的那句在没变时一律不收。 */
    const unchanged: DailyBriefingDocument = {
      ...document(),
      comparison: { previousDate: '2026-10-29', directionChanged: false, previousDirection: 'bearish' }
    }
    const validation = validateDailyBriefingEditorial(
      editorial(synthesis({ regimeChange: '方向由区间转为偏空' })), unchanged, 'zh-CN', [], [bearishPrior()]
    )
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    const applied = applyDailyBriefingEditorial(unchanged, validation.value, { promptVersion: 'v2', model: 'm', source: 'default' }, [bearishPrior()])
    // 空标记 → 界面不显示「判断有变」，也不可能印出「由偏空转为偏空」。
    expect(applied.conclusion?.synthesisDetail?.regimeChange).toBe('')
  })

  it('never prints the model\'s own direction-change wording, even when the direction did change', () => {
    const changed: DailyBriefingDocument = {
      ...document(),
      comparison: { previousDate: '2026-10-29', directionChanged: true, previousDirection: 'range' }
    }
    const validation = validateDailyBriefingEditorial(
      editorial(synthesis({ regimeChange: 'ETF 流出加速，方向由震荡转为偏空' })), changed, 'zh-CN', [], [bearishPrior()]
    )
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    const applied = applyDailyBriefingEditorial(changed, validation.value, { promptVersion: 'v2', model: 'm', source: 'default' }, [bearishPrior()])
    /* 变了也不收它的措辞：页头已经有「由 X 转为 Y」，同一件事只由结构化那一处说。 */
    expect(applied.conclusion?.synthesisDetail?.regimeChange).toBe('')
    expect(applied.comparison?.directionChanged).toBe(true)
  })

  it('A→A 不许出现：合成之后按最终方向重算，构建期那张 comparison 说了不算', () => {
    // 2026-11-28 的真实现象：构建期 comparison 拿分析那份方向比（range → bearish，说「变了」），
    // 编辑随后把方向换成合成给的 bearish，于是页头印出「由偏空转为偏空」。
    const stale: DailyBriefingDocument = {
      ...document(),
      comparison: { previousDate: '2026-11-29', directionChanged: true, previousDirection: 'bearish' }
    }
    const validation = validateDailyBriefingEditorial(editorial(synthesis()), stale, 'zh-CN', [], [bearishPrior()])
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    const applied = applyDailyBriefingEditorial(stale, validation.value, { promptVersion: 'v2', model: 'm', source: 'default' }, [bearishPrior()])
    // 上一版偏空、这一版也是偏空 → 没变。
    expect(applied.conclusion?.direction).toBe('bearish')
    expect(applied.comparison?.directionChanged).toBe(false)
    expect(applied.comparison?.previousDirection).toBe('bearish')
  })

  it('方向真的变了才说变；任一侧没有方向也不算变', () => {
    expect(directionChangeOf('bearish', 'bearish').directionChanged).toBe(false)
    expect(directionChangeOf('range', 'bearish').directionChanged).toBe(true)
    expect(directionChangeOf(undefined, 'bearish').directionChanged).toBe(false)
    expect(directionChangeOf('bearish', undefined).directionChanged).toBe(false)
  })

  it('keeps the single fact-layer conclusion as a marked fallback when there are no priors', () => {
    const validation = validateDailyBriefingEditorial(editorial(synthesis()), document(), 'zh-CN', [], [])
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    const applied = applyDailyBriefingEditorial(document(), validation.value, { promptVersion: 'v2', model: 'm', source: 'default' })
    expect(applied.conclusion).toMatchObject({
      summary: 'Stablecoin contraction pulls bids away.',
      direction: 'bearish',
      synthesis: 'fallback'
    })
    expect(applied.conclusion?.synthesisDetail).toBeUndefined()
  })

  it('accepts one prior and records it as the synthesis source', () => {
    const validation = validateDailyBriefingEditorial(editorial(synthesis()), document(), 'zh-CN', [], [bearishPrior()])
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    const applied = applyDailyBriefingEditorial(document(), validation.value, { promptVersion: 'v2', model: 'm', source: 'default' }, [bearishPrior()])
    expect(applied.conclusion?.synthesis).toBe('agent')
    expect(applied.conclusion?.synthesizedFrom).toEqual(['analysis:mi-as-1'])
    expect(applied.conclusion?.direction).toBe('bearish')
    expect(applied.conclusion?.summary).toBe(synthesis().summary)
    expect(applied.conclusion?.synthesisDetail).toMatchObject({
      confidence: 'high', evidenceRefs: ['data:btc', 'macro:US.CPI', 'data:etf-btc']
    })
  })

  it('keeps one time point: the earlier analysis snapshot fields never reach the synthesized conclusion', () => {
    // 旧分析快照的这些话与本期窗口并排时，读者会当成同一件事（产品 2026-11-16 口径：一篇一个时点）。
    // 合成版的读者可见结论里，它们一律不出现；那份分析记录本身仍在（靠 summaryId / synthesizedFrom 指回）。
    const base = document()
    const withStaleAnalysis: DailyBriefingDocument = {
      ...base,
      conclusion: {
        ...base.conclusion!,
      evidenceStrength: '24 小时价格收益 +1.25%、+3.22%，ETF 与稳定币同向。',
      change: '旧快照：ETF 净流出扩大。',
      topSignal: { horizon: 'short', direction: 'bearish', confidence: 'high', rationale: '旧快照的最强信号。', citations: [] },
      directions: [{ horizon: 'short', direction: 'bearish', confidence: 'high' }],
      dataGaps: ['旧快照缺 CPI 预期值。'],
        caveats: ['旧快照：官方未公布发布时间。']
      }
    }
    const validation = validateDailyBriefingEditorial(editorial(synthesis()), withStaleAnalysis, 'zh-CN', [], [bearishPrior()])
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    const applied = applyDailyBriefingEditorial(withStaleAnalysis, validation.value, { promptVersion: 'v2', model: 'm', source: 'default' }, [bearishPrior()])
    expect(applied.conclusion?.synthesis).toBe('agent')
    expect(applied.conclusion?.evidenceStrength).toBeUndefined()
    expect(applied.conclusion?.change).toBeUndefined()
    expect(applied.conclusion?.topSignal).toBeNull()
    expect(applied.conclusion?.directions).toEqual([])
    expect(applied.conclusion?.dataGaps).toEqual([])
    expect(applied.conclusion?.caveats).toEqual([])
    // 本期合成自己的内容还在。
    expect(applied.conclusion?.summary).toBe(synthesis().summary)
    expect(applied.conclusion?.synthesizedFrom).toEqual(['analysis:mi-as-1'])
  })

  it('exposes the overturn sentence as the document-level refutation, not as an invalidation list', () => {
    // 产品 2026-11-16：合成只给一句话、没有 asset/horizonEnd，所以它是一条文档级「推翻条件」，
    // 不复用按资产/期限列的 `invalidations`；两个名字含义不同，不能混。
    const validation = validateDailyBriefingEditorial(editorial(synthesis()), document(), 'zh-CN', [], [bearishPrior()])
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    const applied = applyDailyBriefingEditorial(document(), validation.value, { promptVersion: 'v2', model: 'm', source: 'default' }, [bearishPrior()])
    expect(applied.conclusion?.refutation).toBe(synthesis().whatWouldChange)
    expect(applied.conclusion?.invalidations).toEqual([])
  })

  it('synthesizes multiple priors and lists every one', () => {
    const priors = [bearishPrior(), bullishBriefPrior()]
    const validation = validateDailyBriefingEditorial(editorial(synthesis()), document(), 'zh-CN', [], priors)
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    const applied = applyDailyBriefingEditorial(document(), validation.value, { promptVersion: 'v2', model: 'm', source: 'default' }, priors)
    expect(applied.conclusion?.synthesizedFrom).toEqual([
      'analysis:mi-as-1', 'daily-brief:2026-10-29:zh-CN'
    ])
  })

  it('rejects a verbatim copy of any prior conclusion', () => {
    const result = validateDailyBriefingEditorial(
      editorial(synthesis({ summary: 'Flows pull bids away.' })), document(), 'zh-CN', [], [bearishPrior()]
    )
    expect(result).toMatchObject({ ok: false, failureCode: 'copied-conclusion' })
  })

  it('rejects copying the fact-layer analysis conclusion', () => {
    const result = validateDailyBriefingEditorial(
      editorial(synthesis({ summary: 'Stablecoin contraction pulls bids away.' })),
      document(), 'zh-CN', [], [bullishBriefPrior()]
    )
    expect(result).toMatchObject({ ok: false, failureCode: 'copied-conclusion' })
  })

  it('requires at least one citation from the frozen document', () => {
    const missing = validateDailyBriefingEditorial(
      editorial(synthesis({ evidenceRefs: [] })), document(), 'zh-CN', [], [bearishPrior()]
    )
    expect(missing).toMatchObject({ ok: false, failureCode: 'missing-conclusion-evidence' })
    const unknown = validateDailyBriefingEditorial(
      editorial(synthesis({ evidenceRefs: ['prior:analysis:mi-as-1'] })), document(), 'zh-CN', [], [bearishPrior()]
    )
    expect(unknown).toMatchObject({ ok: false, failureCode: 'invalid-conclusion-synthesis' })
    // The refusal has to say which id it refused, or the repair round repeats the same answer.
    expect(unknown.ok ? '' : unknown.detail ?? '').toContain('prior:analysis:mi-as-1')
  })

  it('refuses an equality claim that only the two-decimal display supports', () => {
    // The reported defect: BTC +0.5043% and ETH +0.4992% both printed +0.50%, and the reply published
    // "ETH matches BTC". The raw numbers differ, so the comparison has to name the stronger asset.
    const base = document()
    const btcRow = base.data.market[0]!
    const ethRow = {
      ...btcRow,
      id: 'eth' as const,
      labelKey: 'dailyBriefing.row.eth',
      value: { number: -1.0992, format: 'percent' as const }
    }
    const doc: DailyBriefingDocument = { ...base, data: { ...base.data, market: [{ ...btcRow, value: { number: -1.1, format: 'percent' as const } }, ethRow] } }
    const claim = validateConclusionSynthesis(
      synthesis({ summary: 'ETH 与 BTC 相同，均为 -1.10%，因此没有相对强弱可谈，资金面主导方向。' }),
      doc, [bearishPrior()]
    )
    expect(claim).toMatchObject({ ok: false, failureCode: 'asset-equality-claim' })
    expect(claim.ok ? '' : claim.detail ?? '').toContain('-1.0992')

    // Same rule, other side: when the raw values really are identical the comparison is allowed.
    const equalDoc: DailyBriefingDocument = { ...base, data: { ...base.data, market: [{ ...btcRow, value: { number: -1.1, format: 'percent' as const } }, { ...ethRow, value: { number: -1.1, format: 'percent' as const } }] } }
    const allowed = validateConclusionSynthesis(
      synthesis({ summary: 'ETH 与 BTC 相同，均为 -1.10%，资金面主导方向，因此两者的相对强弱没有可交易差异。' }),
      equalDoc, [bearishPrior()]
    )
    expect(allowed.ok ? '' : allowed.failureCode).not.toBe('asset-equality-claim')
  })

  // MI-2-R16: a refusal that names no defect is what turned one rejection into three identical
  // attempts. Both directions are asserted: a missing field names the field, a bad value names it too.
  // The model reads the repair sentence, not our logs: whatever the refusal says has to reach it.
  it('carries the refusal reason into the sentence the model reads next', () => {
    const repair = repairPromptFor('invalid-conclusion-synthesis', 'missing: outlook')
    expect(repair).toContain('invalid-conclusion-synthesis')
    expect(repair).toContain('missing: outlook')
  })

  it('names the field a reply left out, so the repair round can add it', () => {
    const missingOutlook: Record<string, unknown> = { ...synthesis() }
    delete missingOutlook.outlook
    const result = validateDailyBriefingEditorial(
      editorial(missingOutlook), document(), 'zh-CN', [], [bearishPrior()]
    )
    expect(result).toMatchObject({ ok: false, failureCode: 'invalid-conclusion-synthesis' })
    expect(result.ok ? '' : result.detail ?? '').toContain('outlook')
  })

  it('names the field whose value is out of range', () => {
    const result = validateDailyBriefingEditorial(
      editorial(synthesis({ confidence: 'certain' as never })), document(), 'zh-CN', [], [bearishPrior()]
    )
    expect(result).toMatchObject({ ok: false, failureCode: 'invalid-conclusion-synthesis' })
    expect(result.ok ? '' : result.detail ?? '').toContain('confidence')
    expect(result.ok ? '' : result.detail ?? '').toContain('certain')
  })

  it('names the citation cap instead of refusing silently when a reply cites too many facts', () => {
    // The reported defect: two nights in a row a reply cited 9 and 10 facts against a cap of 8, was
    // rejected with a bare code, cited the same facts again, and the run failed after its repairs.
    const tooMany = ['data:btc', 'data:eth', 'data:etf-btc', 'data:etf-eth', 'data:us10y', 'data:gold', 'data:funding-btc', 'data:stablecoin', 'data:index']
    const result = validateDailyBriefingEditorial(
      editorial(synthesis({ evidenceRefs: tooMany })), document(), 'zh-CN', [], [bearishPrior()]
    )
    expect(result).toMatchObject({ ok: false, failureCode: 'invalid-conclusion-synthesis' })
    expect(result.ok ? '' : result.detail ?? '').toContain('at most 8')
    expect(result.ok ? '' : result.detail ?? '').toContain('9')
  })

  it('forces a conflicting window to state the divergence instead of averaging it', () => {
    const priors = [bearishPrior(), bullishBriefPrior()]
    const averaged = synthesis({
      direction: 'range',
      summary: 'CPI 3.4% 高于预期 3.2%，通过利率渠道压制 BTC，BTC 下跌 1.10%。未来两到三个交易日基准情形震荡：BTC 弱于 ETH。',
      outlook: '未来两到三个交易日基准情形震荡：BTC 弱于 ETH，区间内波动。',
      regimeChange: '信号交织，方向没有延续。',
      coreTension: '两股力量大致抵消。',
      whatWouldChange: '若 CPI 回到 3.2% 且 BTC 收复 1.10% 跌幅，则判断改变。',
      confirmed: [],
      refuted: []
    })
    expect(validateDailyBriefingEditorial(editorial(averaged), document(), 'zh-CN', [], priors))
      .toMatchObject({ ok: false, failureCode: 'missing-conclusion-divergence' })
    expect(validateDailyBriefingEditorial(editorial(synthesis()), document(), 'zh-CN', [], priors).ok).toBe(true)
  })

  it('publishes the forecast premises and falsifiers, never the old analysis conditions', () => {
    const stale = document()
    const withStaleBasis: DailyBriefingDocument = {
      ...stale,
      conclusion: {
        ...stale.conclusion!,
        conditions: ['旧分析：稳定币收缩'],
        counterEvidence: [{ statement: '旧反证：ETF 流入', citations: [1] }],
        invalidations: [{ asset: 'BTC', horizonEnd: '2026-10-31', text: '旧失效条件' }]
      }
    }
    const validation = validateDailyBriefingEditorial(editorial(synthesis()), withStaleBasis, 'zh-CN', [], [bearishPrior()])
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    const applied = applyDailyBriefingEditorial(withStaleBasis, validation.value, { promptVersion: 'v2', model: 'm', source: 'default' }, [bearishPrior()])
    expect(applied.conclusion?.conditions).toEqual(synthesis().conditions)
    expect(applied.conclusion?.counterEvidence.map((claim) => claim.statement)).toEqual(synthesis().counterEvidence)
    expect(applied.conclusion?.invalidations).toEqual([])
  })

  it('renders no basis blocks for a synthesis whose outlook states no base case', () => {
    // The basis belongs to a forecast. Without a stated base case there is nothing for the premises
    // and falsifiers to support, so the mapping returns empty blocks — and the validator rejects the
    // synthesis before it can reach a reader.
    const noForecast = synthesis({ outlook: '资金面还需要再观察。' })
    expect(validateConclusionSynthesis(noForecast, document(), [bearishPrior()]))
      .toMatchObject({ ok: false, failureCode: 'missing-outlook' })
    expect(briefingConclusionBasis(noForecast)).toMatchObject({
      conditions: [], counterEvidence: [], invalidations: []
    })
  })

  it('does not attach a fallback translation to the synthesized summary', () => {
    const result = validateDailyBriefingEditorial(
      { ...editorial(synthesis()), conclusionTranslation: 'Stablecoin contraction pulls bids away.' },
      document(), 'zh-CN', [], [bearishPrior()]
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const applied = applyDailyBriefingEditorial(document(), result.value, { promptVersion: 'v2', model: 'm', source: 'default' }, [bearishPrior()])
    expect(applied.conclusion?.summary).toBe(synthesis().summary)
    expect(applied.conclusion?.translation).toBeUndefined()
  })

  it('requires a synthesis whenever at least one prior conclusion exists', () => {
    expect(validateDailyBriefingEditorial(editorial(), document(), 'zh-CN', [], [bearishPrior()]))
      .toMatchObject({ ok: false, failureCode: 'missing-conclusion-synthesis' })
  })
})
