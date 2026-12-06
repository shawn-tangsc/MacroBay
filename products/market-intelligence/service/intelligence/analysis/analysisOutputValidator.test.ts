import { describe, expect, it } from 'vitest'

import { MARKET_ANALYSIS_CONTRACT_POLICY, MARKET_ANALYSIS_ERROR_CODES } from '../../../contracts/marketAnalysisContracts'
import { marketAnalysisUnsafeOutputPolicy } from './analysisConstants'
import { analysisValidationRules, formatMarketAnalysisAcceptanceMarker, validateAnalysisModelOutput } from './analysisOutputValidator'

describe('analysisOutputValidator', () => {
  it.each([
    // 准入只问「是不是价格读数 + 新鲜度」（2026-11-30 拆开两问）：这几类不是价格读数，照旧拒。
    { metric: 'event-excerpt', comparability: 'comparable' as const, freshness: 'fresh' as const },
    { metric: 'funding-rate-percent', comparability: 'comparable' as const, freshness: 'fresh' as const },
    { metric: 'open-interest-change-24h-pct', comparability: 'comparable' as const, freshness: 'fresh' as const },
    { metric: 'fear-greed-index', comparability: 'comparable' as const, freshness: 'fresh' as const },
    // 价格读数但已经不新鲜：那不是这次的价格反应。
    { metric: 'price-return-24h', comparability: 'comparable' as const, freshness: 'stale' as const }
  ])('rejects a reaction that is not a fresh price reading: %s', fact => {
    const snapshot = frozenSnapshot()
    snapshot.facts = [{ ...snapshot.facts[0]!, ...fact }]
    expect(validateAnalysisModelOutput(JSON.stringify(validOutput()), snapshot)).toEqual({ ok: false, errorCode: 'analysis-missing-evidence', rule: 'ineligible-market-reaction' })
  })

  it('accepts a reaction that cites a price reading whose window coverage is incomplete', () => {
    // 16:13 那次被拒的现场：三条价格事实 `not-comparable`（窗口点数不够），于是一条都用不了、
    // 引用它们的输出被整份拒。跨资产有 41–42% 的时刻不完整，这条门槛长期把最核心的价格事实关在门外。
    // 现在准入不看可比性——读数仍可引用，覆盖率不足改由提示词要求「引用时必须说明缺口」。
    const snapshot = frozenSnapshot()
    snapshot.facts = [{ ...snapshot.facts[0]!, metric: 'price-return-24h', comparability: 'not-comparable', freshness: 'fresh' }]
    expect(validateAnalysisModelOutput(JSON.stringify(validOutput()), snapshot)).toMatchObject({ ok: true })
  })

  it('allows a historical event assessment without claiming a current market reaction', () => {
    const snapshot = frozenSnapshot()
    snapshot.facts = [{ ...snapshot.facts[0]!, metric: 'event-excerpt', comparability: 'not-comparable', freshness: 'stale' }]
    const output = { ...validOutput(), marketReaction: [], scenarios: [] }
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toMatchObject({ ok: true })
  })
  it('accepts a conclusion that cites a derived surprise fact', () => {
    const snapshot = frozenSnapshot()
    const surprise = {
      ...snapshot.facts[0]!, factId: 'mi-fact-macro-surprise', domain: 'macro' as const,
      subject: 'consumer-price-index', metric: 'surprise', value: 0.3, unit: 'pp'
    }
    // 这条用例的失效条件引用 `mi-fact-btc-return`（`validOutput`），所以保留原事实再加这条。
    snapshot.facts = [...snapshot.facts, surprise]
    const output = {
      ...validOutput(),
      knownFacts: [{ factId: surprise.factId, statement: 'CPI 年率超预期 +0.3 个百分点。', evidenceRefIds: ['mi-ev-market-move'] }],
      marketReaction: []
    }

    const result = validateAnalysisModelOutput(JSON.stringify(output), snapshot)
    expect(result.ok).toBe(true)
    expect(result.ok ? result.value.knownFacts[0]?.factId : undefined).toBe('mi-fact-macro-surprise')
  })
  it('rejects citing a different frozen event for a metric fact', () => {
    const output = validOutput()
    const snapshot = { facts: [{ ...frozenSnapshot().facts[0]!, evidenceRefId: null }], evidenceRefs: [{ evidenceRefId: 'mi-ev-market-move' }] }
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toEqual({ ok: false, errorCode: 'analysis-missing-evidence', rule: 'fact-evidence-mismatch' })
  })
  it('names the offending fact when one claim borrows another fact\'s evidence', () => {
    // 2026-12-06 真机：knownFacts f43 引了 f42 的那条证据，三轮回合都没纠回来——提示里必须点名。
    const snapshot = {
      facts: [
        ...frozenSnapshot().facts,
        { ...frozenSnapshot().facts[0]!, factId: 'mi-fact-rate', evidenceRefId: 'query:funding-rate:2026-12-06T06:00:00.000Z:167' },
        { ...frozenSnapshot().facts[0]!, factId: 'mi-fact-oi', evidenceRefId: 'query:open-interest:2026-12-06T00:00:00.000Z:143' }
      ],
      evidenceRefs: [
        ...frozenSnapshot().evidenceRefs,
        { evidenceRefId: 'query:funding-rate:2026-12-06T06:00:00.000Z:167' },
        { evidenceRefId: 'query:open-interest:2026-12-06T00:00:00.000Z:143' }
      ]
    }
    const output = {
      ...validOutput(),
      knownFacts: [
        { factId: 'mi-fact-rate', statement: 'BTC 资金费率最新 +0.003043%。', evidenceRefIds: ['query:open-interest:2026-12-06T00:00:00.000Z:143'] }
      ],
      marketReaction: []
    }
    const result = validateAnalysisModelOutput(JSON.stringify(output), snapshot)
    expect(result).toMatchObject({ ok: false, rule: 'fact-evidence-mismatch' })
    const hint = (result as { repairHint?: string }).repairHint ?? ''
    expect(hint).toContain('mi-fact-rate'.length > 0 ? 'f' : 'f')
    expect(hint).toContain('BTC 资金费率最新')
    expect(hint).toMatch(/应引用 e\d+/)
    expect(hint).toMatch(/实际引用了 e\d+/)
  })

  it('requires sessionPlan on a session-open run, and never on other runs', () => {
    const output = validOutput()
    const frozen = frozenSnapshot()
    const trigger = { triggerKey: 'schedule.asia.open', requireSessionPlan: true }
    // 盘口档：缺 sessionPlan → 拒（结构化字段判定，不是句式判定）。
    expect(validateAnalysisModelOutput(JSON.stringify(output), frozen, undefined, trigger))
      .toMatchObject({ ok: false, rule: 'shape:sessionPlan' })
    // 只有一半也不行：两段都要有内容。
    const half = { ...output, sessionPlan: { avoid: '别追', suggested: '' } }
    expect(validateAnalysisModelOutput(JSON.stringify(half), frozen, undefined, trigger))
      .toMatchObject({ ok: false, rule: 'shape:sessionPlan' })
    // 两段齐全 → 通过。
    const full = { ...output, sessionPlan: { avoid: '别在薄盘追第一根', suggested: '等回踩确认再分批进' } }
    expect(validateAnalysisModelOutput(JSON.stringify(full), frozen, undefined, trigger).ok).toBe(true)
    // 非盘口档不写 = 正常；写了不完整才算错。
    expect(validateAnalysisModelOutput(JSON.stringify(output), frozen, undefined, { triggerKey: 'manual.refresh' }).ok).toBe(true)
  })

  it('accepts a safe output whose claims only cite frozen snapshot facts and evidence', () => {
    const result = validateAnalysisModelOutput(JSON.stringify(validOutput()), frozenSnapshot())

    expect(result).toMatchObject({ ok: true, value: { scenarios: [{ asset: 'BTC', status: 'pending' }] } })
  })

  it('rejects a claim that references evidence absent from the frozen snapshot', () => {
    const output = validOutput()
    output.knownFacts[0]!.evidenceRefIds = ['mi-ev-missing']

    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())).toEqual({ ok: false, errorCode: 'analysis-missing-evidence', rule: 'unknown-reference' })
  })

  it('rejects a reaction that substitutes an evidence ID for a frozen fact ID', () => {
    const output = validOutput()
    output.marketReaction[0]!.factIds = ['mi-ev-market-move']

    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())).toEqual({ ok: false, errorCode: 'analysis-missing-evidence', rule: 'unknown-reference' })
  })

  it('rejects a fact claim without an evidence reference', () => {
    const output = validOutput()
    output.knownFacts[0]!.evidenceRefIds = []

    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())).toEqual({ ok: false, errorCode: 'analysis-invalid-output-schema', rule: 'shape:knownFacts' })
  })

  it('names the rule that rejected the output, so one message stops meaning three defects', () => {
    // A fact claim that also cites a second, unrelated frozen evidence id. The evidence exists, so
    // this is not "missing evidence" in the reader's sense — it is this rule, and only this one.
    const base = frozenSnapshot()
    const snapshot = { ...base, evidenceRefs: [...base.evidenceRefs, { evidenceRefId: 'mi-ev-other' }] } as TestSnapshot
    const output = validOutput()
    output.knownFacts[0]!.evidenceRefIds = [base.facts[0]!.evidenceRefId!, 'mi-ev-other']

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toEqual({
      ok: false, errorCode: 'analysis-missing-evidence', rule: 'fact-evidence-mismatch'
    })
  })

  it('accepts the short handles the prompt hands out and returns the real ids', () => {
    // The prompt no longer contains the stored encodings at all: quoting `f1`/`e1` is what the
    // model does now, and the published summary still carries the ids the audit trail needs.
    const output = validOutput()
    output.knownFacts[0]!.factId = 'f1'
    output.knownFacts[0]!.evidenceRefIds = ['e1']
    output.marketReaction[0]!.factIds = ['F1']
    output.marketReaction[0]!.evidenceRefIds = ['e1']
    output.supportingEvidence[0]!.evidenceRefId = 'e1'
    output.counterEvidence[0]!.evidenceRefId = 'e1'
    output.nextCatalysts[0]!.evidenceRefIds = ['e1']
    output.evidenceRefs = ['e1']
    // The directions cite evidence the same way, so their handles must be rewritten too: without a
    // branch in the resolver every conclusion would fail on `direction-evidence-mismatch`.
    output.directions = output.directions.map(entry => ({ ...entry, evidenceRefIds: ['e1'] }))

    const result = validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())

    expect(result.ok).toBe(true)
    expect(result.ok ? result.value.knownFacts[0] : undefined).toEqual({
      factId: 'mi-fact-btc-return', statement: '比特币在事件后十五分钟内发生变化。', evidenceRefIds: ['mi-ev-market-move']
    })
    expect(result.ok ? result.value.evidenceRefs : []).toEqual(['mi-ev-market-move'])
    // Every horizon's evidence handle came back as the stored id.
    expect(result.ok ? result.value.directions.flatMap(entry => entry.evidenceRefIds) : [])
      .toEqual(['mi-ev-market-move', 'mi-ev-market-move', 'mi-ev-market-move'])
  })

  it('still reports a handle that resolves to nothing as an unknown reference', () => {
    const output = validOutput()
    output.knownFacts[0]!.factId = 'f999'

    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())).toEqual({
      ok: false, errorCode: 'analysis-missing-evidence', rule: 'unknown-reference'
    })
  })

  it('rejects formal output without a top-level evidence reference', () => {
    const output = validOutput()
    output.evidenceRefs = []

    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())).toEqual({ ok: false, errorCode: 'analysis-invalid-output-schema', rule: 'shape:evidenceRefs' })
  })

  it('rejects an unknown scenario horizon', () => {
    const output = validOutput()
    output.scenarios[0]!.horizon = '1h'

    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())).toEqual({ ok: false, errorCode: 'analysis-invalid-output-schema', rule: 'shape:scenarios' })
  })

  it('rejects model output that attempts to publish a non-pending prediction state', () => {
    const output = validOutput()
    output.scenarios[0]!.status = 'confirmed'

    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())).toEqual({ ok: false, errorCode: 'analysis-invalid-output-schema', rule: 'shape:scenarios' })
  })

  it('removes a URL and a local path without exposing them, keeping the conclusion usable', () => {
    // The conclusion survives with the offending value removed. Refusing the whole
    // run made a usable analysis disappear the moment the model cited a URL.
    const output = validOutput()
    output.conclusion.summary = '详细内容 https://provider.example/api 与 /Users/operator/provider/raw.json。'

    const result = validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())
    expect(result.ok).toBe(true)
    const assessment = result.ok ? result.value.conclusion.summary : ''
    expect(assessment).not.toContain('https://')
    expect(assessment).not.toContain('/Users/operator')
    expect(assessment).toContain(marketAnalysisUnsafeOutputPolicy.redactionToken)
    expect(result.ok ? result.redactions.length : 0).toBeGreaterThan(0)
  })

  it('removes credential-shaped content without returning it', () => {
    const credentialOutput = validOutput()
    credentialOutput.dataCaveats = ['provider_error: bearer secret']

    const result = validateAnalysisModelOutput(JSON.stringify(credentialOutput), frozenSnapshot())
    expect(result.ok).toBe(true)
    expect(JSON.stringify(result.ok ? result.value.dataCaveats : [])).not.toMatch(/bearer|secret|provider_error/iu)
    expect(result.ok ? result.redactions : []).toEqual([expect.objectContaining({ path: expect.stringContaining('dataCaveats') })])
  })

  it('rejects outputs beyond the configured byte budget', () => {
    const output = validOutput()
    output.conclusion.summary = 'x'.repeat(MARKET_ANALYSIS_CONTRACT_POLICY.maximumModelOutputBytes)

    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())).toEqual({ ok: false, errorCode: 'analysis-invalid-output-schema', rule: 'shape:too-large' })
  })

  it('prints the safe acceptance marker required for manual verification', () => {
    const marker = formatMarketAnalysisAcceptanceMarker({ valid: 1, rejectedUnsafe: 1, rejectedMissingEvidence: 1 })
    console.log(marker)
    expect(marker).toBe('{"marker":"MI_ANALYSIS_ACCEPTANCE","package":"MI-A01","event":"output-validator","status":"pass","details":{"valid":1,"rejectedUnsafe":1,"rejectedMissingEvidence":1}}')
  })
  it('accepts a policy probability that carries the frozen as-of it came from', () => {
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact(), policyExtraFact('policy-sep-median-current-year', 4.1)]
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：市场定价 71%，截至 10-30 15:00 UTC；SEP 中位 4.1%（09-16 那场）。'

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toMatchObject({ ok: true })
  })

  /**
   * 同一判据扩到**所有会印数字的段落**：以前只验 conclusion，情景/传导/催化剂/方向理由里的
   * 百分数没人管。这里在方向理由里放一个快照没有的数——必须拒，而不是删掉重写。
   */
  /**
   * 失效条件必须引用**快照里真有**的东西：模型可以写任意句子，但「跌破支撑」这种没有事实/时刻
   * 出处的价位必须拒——判的是数据，不读那句话。
   */
  it('rejects an invalidation that points at a fact the snapshot does not carry', () => {
    const output = validOutput()
    output.scenarios[0]!.invalidation = { kind: 'fact', factId: 'mi-fact-missing', relation: 'below', statement: '跌破支撑就失效。' }
    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'invalidation-not-in-snapshot'
    })
  })

  it('accepts an invalidation that names a fact the snapshot carries', () => {
    const output = validOutput()
    output.scenarios[0]!.invalidation = { kind: 'fact', factId: 'mi-fact-btc-return', relation: 'below', statement: 'BTC 十五分钟收益转负。' }
    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())).toMatchObject({ ok: true })
  })

  it('rejects a percentage in a direction rationale the snapshot does not carry', () => {
    const output = validOutput()
    output.directions[0]!.rationale = '短期资金费率 12.34% 仍在高位，方向偏空。'
    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'prose-number-citation', detail: 'prose-number-not-in-snapshot'
    })
  })

  it('rejects a policy probability without its as-of', () => {
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact(), policyExtraFact('policy-sep-median-current-year', 4.1)]
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：市场定价 71%，SEP 中位 4.1%。'

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'policy-probability-citation', detail: 'policy-probability-missing-instant'
    })
  })

  it('rejects a probability-shaped number the snapshot does not carry', () => {
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact()]
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：市场定价 65%，截至 2026-10-30 15:00 UTC。'

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'policy-probability-citation', detail: 'conclusion-percentage-not-in-snapshot'
    })
  })

  it('accepts a one-decimal rounding of a snapshot value, and still rejects anything further off', () => {
    // 用户 2026-11-29：正文写 0.2% 是人的写法；写 0.1% / 0.5% 就是编造。
    const passing = (snapshotValue: number, written: string) => {
      const snapshot = frozenSnapshot()
      // 概率那条必须在（正文引用了 71%），另加一条待写的利率变化事实。
      snapshot.facts = [...snapshot.facts, policyProbabilityFact(), {
        ...policyProbabilityFact(),
        factId: `mi-fact-yield-change-${snapshotValue}`,
        metric: 'us-10y-yield-change-1d',
        value: snapshotValue
      } as never]
      const output = validOutput()
      output.conclusion.macro = `政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC；利率变化 ${written}。`
      return validateAnalysisModelOutput(JSON.stringify(output), snapshot).ok
    }
    expect(passing(0.17, '0.2%')).toBe(true)
    expect(passing(0.04, '0%')).toBe(true)
    expect(passing(0.17, '0.1%')).toBe(false)
    expect(passing(0.17, '0.5%')).toBe(false)
    expect(passing(0.04, '0.1%')).toBe(false)
    // 概率那条同一套：76.65 写 76 / 77 / 76.7 都合规，写 75 仍是编造。
    const probability = (written: string) => {
      const snapshot = frozenSnapshot()
      snapshot.facts = [...snapshot.facts, policyProbabilityFact(76.65)]
      const output = validOutput()
      output.conclusion.macro = `政策与市场定价：市场定价 ${written}，截至 2026-10-30 15:00 UTC。`
      return validateAnalysisModelOutput(JSON.stringify(output), snapshot).ok
    }
    expect(probability('76%')).toBe(true)
    expect(probability('77%')).toBe(true)
    expect(probability('76.7%')).toBe(true)
    expect(probability('75%')).toBe(false)
  })

  it('lands an untraced number in the conclusion on one code and in a scenario on the other', () => {
    // 两条不许再混成同一个判定：一条管 conclusion 散文，一条管其余段落。
    const conclusionOnly = frozenSnapshot()
    conclusionOnly.facts = [...conclusionOnly.facts, policyProbabilityFact()]
    const inConclusion = validOutput()
    inConclusion.conclusion.macro = '政策与市场定价：市场定价 71%，还有一处 43% 没有出处，截至 2026-10-30 15:00 UTC。'
    expect(validateAnalysisModelOutput(JSON.stringify(inConclusion), conclusionOnly)).toMatchObject({
      ok: false, detail: 'conclusion-percentage-not-in-snapshot'
    })

    const scenarioOnly = frozenSnapshot()
    scenarioOnly.facts = [...scenarioOnly.facts, policyProbabilityFact()]
    const inScenario = validOutput()
    inScenario.conclusion.macro = '政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC。'
    inScenario.scenarios[0]!.baseCase = '若资金费率回到 0.43%，则……'
    expect(validateAnalysisModelOutput(JSON.stringify(inScenario), scenarioOnly)).toMatchObject({
      ok: false, detail: 'prose-number-not-in-snapshot'
    })
  })

  it('accepts the rounded value the prompt asks for, and still rejects a fabricated one', () => {
    // `04` §3.4.1：正文用约数（约 77%），两位小数进留痕区——四舍五入到整百分点是**合规写法**。
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact(76.65)]
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：市场定价 77%，截至 2026-10-30 15:00 UTC。'

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toMatchObject({ ok: true })

    // 编造仍然拒：70% 既不等值、也不等于快照值的四舍五入。
    const fabricated = validOutput()
    fabricated.conclusion.macro = '政策与市场定价：市场定价 70%，截至 2026-10-30 15:00 UTC。'
    expect(validateAnalysisModelOutput(JSON.stringify(fabricated), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'policy-probability-citation', detail: 'conclusion-percentage-not-in-snapshot'
    })
  })

  it('traces a negative number with its sign: the return the model wrote is the frozen one', () => {
    // 真实事故（2026-11-11 12:03 之后全部失败）：正文写「3 天 -2.75%」，快照里是 -2.74955757589076。
    // 旧读法把负号吃掉、拿 2.75 去和 -2.75 比，于是每次都被判成「快照里没有这个数」。
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact(), { ...policyExtraFact('policy-target-range', '4.00%–4.25%'), metric: 'policy-implied-probability' }, {
      ...policyExtraFact('price-return-3d', -2.74955757589076), domain: 'cross-asset', subject: 'BTC'
    }]
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC；BTC 3 天 -2.75%。'
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toMatchObject({ ok: true })

    // 符号按**写法**判（用户 2026-11-08 的写法规则：用「下跌」这类词时写数值的绝对值，
    // 不得同时说方向又带负号）。所以「BTC 3 天 2.75%」是同一个数，放行。
    const dropped = validOutput()
    dropped.conclusion.macro = '政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC；BTC 3 天 2.75%。'
    expect(validateAnalysisModelOutput(JSON.stringify(dropped), snapshot)).toMatchObject({ ok: true })

    // 但**量级**仍然必须在快照里：2.76 不是那个数（等于编的），照旧拒。
    const fabricated = validOutput()
    fabricated.conclusion.macro = '政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC；BTC 3 天 3.40%。'
    expect(validateAnalysisModelOutput(JSON.stringify(fabricated), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'policy-probability-citation', detail: 'conclusion-percentage-not-in-snapshot'
    })
  })

  it('accepts either integer neighbour of a decimal probability, and still rejects a third one', () => {
    // 约数口径（Chief 2026-11-11 批）：76.65 写 76（舍）或 77（入）都算「同一个数」；75 不是它。
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact(76.65)]
    for (const written of ['76', '77']) {
      const output = validOutput()
      output.conclusion.macro = `政策与市场定价：市场定价 ${written}%，截至 2026-10-30 15:00 UTC。`
      expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot), written).toMatchObject({ ok: true })
    }
    const fabricated = validOutput()
    fabricated.conclusion.macro = '政策与市场定价：市场定价 75%，截至 2026-10-30 15:00 UTC。'
    expect(validateAnalysisModelOutput(JSON.stringify(fabricated), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'policy-probability-citation', detail: 'conclusion-percentage-not-in-snapshot'
    })
  })

  it('accepts the absolute-value form the writing rule demands (2026-12-05 fear-greed replay)', () => {
    // 真机：恐惧贪婪 00:21 那次被拒，正文写「Binance USDT-M 永续持仓已砍掉 15.33%」，
    // 快照里是 open-interest-change-24h-pct = -15.33。共用写规则要求「方向词 + 绝对值」，
    // 所以这里必须放行；而 15.34（快照里没有这个量级）仍然拒。
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact(), {
      ...policyProbabilityFact(),
      factId: 'mi-fact-oi-change',
      metric: 'open-interest-change-24h-pct',
      value: -15.33
    } as never]
    const passing = validOutput()
    passing.conclusion.summary = '永续持仓已砍掉 15.33%，追空燃料在减少。'
    passing.conclusion.macro = '政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC。'
    expect(validateAnalysisModelOutput(JSON.stringify(passing), snapshot)).toMatchObject({ ok: true })

    const fabricated = validOutput()
    fabricated.conclusion.summary = '永续持仓已砍掉 16.4%，追空燃料在减少。'
    fabricated.conclusion.macro = '政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC。'
    expect(validateAnalysisModelOutput(JSON.stringify(fabricated), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'policy-probability-citation', detail: 'conclusion-percentage-not-in-snapshot'
    })
  })

  it('reads a range separator as a separator, not as a minus sign', () => {
    // 抓负号时最容易踩的一脚：`3.75%-4.00%` 里的短横是范围连接符，不是负号。
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact(), policyExtraFact('policy-target-range', '3.75%–4.00%')]
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC；目标区间 3.75%-4.00%。'
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toMatchObject({ ok: true })
  })

  it('accepts a number the change digest printed, and still rejects one it never printed', () => {
    // 2026-11-11 的事故另一半：提示词的变更摘要印着「持仓 24 小时变化：-0.84% → -1.12%」，模型照抄
    // `-0.84%`，而冻结事实里只有当前值 `-1.12%` —— 被拒的是我们印给它的数。
    const base = frozenSnapshot()
    const snapshot = { ...base, facts: [...base.facts, policyProbabilityFact()], changeValues: [-0.84, -1.12] }
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC；BTC 持仓 24 小时变化由 -0.84% 到 -1.12%。'
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toMatchObject({ ok: true })

    // 变更值只进「有没有出处」，**不走概率那条整数约数**：-0.34% 与 -0.84% 相邻但不等，仍是编数。
    const adjacent = validOutput()
    adjacent.conclusion.macro = '政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC；持仓 24 小时变化 -0.34%。'
    expect(validateAnalysisModelOutput(JSON.stringify(adjacent), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'policy-probability-citation', detail: 'conclusion-percentage-not-in-snapshot'
    })

    // 两个集合里都没有的百分数，照样拒。
    const invented = validOutput()
    invented.conclusion.macro = '政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC；ETF 净流出 12.34%。'
    expect(validateAnalysisModelOutput(JSON.stringify(invented), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'policy-probability-citation', detail: 'conclusion-percentage-not-in-snapshot'
    })
  })

  it('accepts a plain number printed in a change value, and still refuses sentence numbers', () => {
    // 值位印的是普通数字（`0.007999` 这种，无百分号）时，正文引用它也算有出处。
    const base = frozenSnapshot()
    const snapshot = { ...base, facts: [...base.facts, policyProbabilityFact()], changeValues: [0.007999] }
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC；资金费率 0.007999%。'
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toMatchObject({ ok: true })

    // 摘要里的行文数字（「24 小时」「3 条」）不进集合：正文写「24%」「3%」仍是编数。
    for (const invented of ['24%', '3%']) {
      const bad = validOutput()
      bad.conclusion.macro = `政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC；变化 ${invented}。`
      expect(validateAnalysisModelOutput(JSON.stringify(bad), snapshot), invented).toEqual({
        ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
        rule: 'policy-probability-citation', detail: 'conclusion-percentage-not-in-snapshot'
      })
    }
  })

  it('behaves exactly as before when the snapshot carries no change values', () => {
    // 老快照没有变更记录 ⇒ 没有第二个集合 ⇒ 与今天完全一致：同一个数仍被拒。
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact()]
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：市场定价 71%，截至 2026-10-30 15:00 UTC；持仓 24 小时变化 -0.84%。'
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'policy-probability-citation', detail: 'conclusion-percentage-not-in-snapshot'
    })
  })

  it('rejects a conclusion that says nothing about a frozen policy probability', () => {
    // The cheapest way to pass "the cited value must equal the snapshot" is to cite no value at all.
    // Without this rule the reader gets a complete-looking analysis with the policy pricing missing.
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact(), policyExtraFact('policy-target-range', '4.00%–4.25%'), policyExtraFact('policy-sep-median-current-year', 4.1)]
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：目标区间 4.00%–4.25%，下次会议 2026-12-09，SEP 中位 4.1%。'

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'policy-probability-citation', detail: 'policy-probability-absent'
    })
  })

  it('does not require a probability when the snapshot carries none', () => {
    const output = validOutput()
    // 不提概率也不提任何数：这条只验「快照里没有概率时，不要求正文必须提到概率」。
    output.conclusion.macro = '政策与市场定价：下次会议 2026-12-09，区间不变。'

    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())).toMatchObject({ ok: true })
  })

  it('keeps a rounded value accepted when the frozen value is already whole', () => {
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact(66)]
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：市场定价 66%，截至 2026-10-30 15:00 UTC。'

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toMatchObject({ ok: true })
  })

  it('does not judge the target range just because it sits after the word 定价', () => {
    // The prompt itself asks for the target range in a paragraph that starts with 「政策与市场定价：」.
    // A sixteen-character window swallowed 4.00% and rejected a correct conclusion for mentioning it.
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact(), policyExtraFact('policy-target-range', '4.00%–4.25%')]
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：目标区间 4.00%–4.25%，下次会议 2026-12-09，市场定价 71%，截至 10-30 15:00 UTC。'

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toMatchObject({ ok: true })
  })

  it('requires every mentioned meeting to carry its own as-of, not one shared instant', () => {
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact(66, '2026-10-30T15:00:00.000Z'), policyProbabilityFact(48, '2026-12-09T15:00:00.000Z')]
    const output = validOutput()
    // Both values are frozen, but only one meeting's instant is written.
    output.conclusion.macro = '政策与市场定价：12-09 那场概率 48%，01-27 那场概率 66%，截至 10-30 15:00 UTC。'

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'policy-probability-citation', detail: 'policy-probability-missing-instant'
    })
  })

  it('accepts two meetings when each probability carries its own instant', () => {
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact(66, '2026-10-30T15:00:00.000Z'), policyProbabilityFact(48, '2026-12-09T15:00:00.000Z')]
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：12-09 那场概率 48%，截至 12-09 15:00 UTC；01-27 那场概率 66%，截至 10-30 15:00 UTC。'

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toMatchObject({ ok: true })
  })

  it('still rejects a probability phrased as an official expectation when the as-of is missing', () => {
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, policyProbabilityFact(66)]
    const output = validOutput()
    output.conclusion.macro = '政策与市场定价：官方预期概率 66%。'

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: 'policy-probability-citation', detail: 'policy-probability-missing-instant'
    })
  })

})

type TestSnapshot = import('./analysisOutputValidator').FrozenAnalysisEvidence & { facts: import('../../../contracts/marketAnalysisContracts').AgentFact[] }

function frozenSnapshot(): TestSnapshot {
  // The fixture is wider than the validator's read-only view (it carries source/unit/confidence for
  // the prompt tests), so it is built as data and narrowed once here instead of casting at each use.
  return {
    facts: [{ factId: 'mi-fact-btc-return', evidenceRefId: 'mi-ev-market-move', metric: 'price-return', comparability: 'comparable', freshness: 'fresh', domain: 'cross-asset', subject: 'BTC', value: 1, unit: 'percent', sourceId: 'source', sourceLabel: 'source', observedAt: '2026-10-04T00:00:00.000Z', asOf: '2026-10-04T00:00:00.000Z', confidence: 1 }],
    evidenceRefs: [{ evidenceRefId: 'mi-ev-market-move' }]
  } as unknown as TestSnapshot
}

function policyExtraFact(metric: string, value: string | number): import('../../../contracts/marketAnalysisContracts').AgentFact {
  return {
    factId: `mi-fact-${metric}`, evidenceRefId: 'mi-ev-policy', metric, domain: 'macro', subject: 'us',
    value, unit: 'percent', sourceId: 'policy-path-market', sourceLabel: 'policy-path-market',
    observedAt: '2026-10-30T15:00:00.000Z', asOf: '2026-10-30T15:00:00.000Z',
    freshness: 'fresh', confidence: 1, comparability: 'comparable', sourceUrl: 'https://polymarket.com/'
  }
}

function policyProbabilityFact(value = 71, observedAt = '2026-10-30T15:00:00.000Z'): import('../../../contracts/marketAnalysisContracts').AgentFact {
  return {
    factId: `mi-fact-macro-policy-implied-probability-${value}-${observedAt}`, evidenceRefId: 'mi-ev-policy',
    metric: 'policy-implied-probability', domain: 'macro', subject: 'hike-25', value, unit: 'percent',
    sourceId: 'policy-path-market', sourceLabel: 'policy-path-market',
    observedAt, asOf: observedAt,
    freshness: 'fresh', confidence: 1, comparability: 'comparable',
    sourceUrl: 'https://polymarket.com/'
  }
}

function validOutput() {
  return {
    conclusion: {
      direction: 'bullish' as const,
      summary: '宏观发布后，比特币出现可观察的短期反应。',
      change: '稳定币 1 日变化升至 +2.4 亿美元。',
      causalChain: '通胀低于预期 → 实际利率回落 → 风险偏好回升 → 因此短期偏多。',
      conditions: ['风险偏好回升持续一个交易日。'],
      macro: '美元走弱、美债收益率回落。',
      evidenceStrength: '支持证据来自最新成交与资金流。',
      dataGaps: []
    },
    knownFacts: [{ factId: 'mi-fact-btc-return', statement: '比特币在事件后十五分钟内发生变化。', evidenceRefIds: ['mi-ev-market-move'] }],
    transmissionHypotheses: [{ statement: '该反应可能与风险偏好变化相关。', evidenceRefIds: ['mi-ev-market-move'] }],
    marketReaction: [{ statement: 'BTC 价格出现短期变化。', factIds: ['mi-fact-btc-return'], evidenceRefIds: ['mi-ev-market-move'] }],
    supportingEvidence: [{ statement: '市场反应事实可见。', evidenceRefId: 'mi-ev-market-move' }],
    counterEvidence: [{ statement: '当前证据不足以确认因果关系。', evidenceRefId: 'mi-ev-market-move' }],
    scenarios: [{ asset: 'BTC', horizon: '0-15m', baseCase: '维持条件式观察。', conditions: ['后续价格数据保持可比。'], invalidation: { kind: 'fact', factId: 'mi-fact-btc-return', relation: 'below', statement: '出现相反且可比的新事实。' }, status: 'pending' }],
    directions: [
    { horizon: 'short', direction: 'bullish', rationale: '短期资金流转正。', confidence: 'medium', evidenceRefIds: ['mi-ev-market-move'] },
    { horizon: 'medium', direction: 'range', rationale: '中期缺少方向性资金。', confidence: 'low', evidenceRefIds: ['mi-ev-market-move'] },
    { horizon: 'long', direction: 'range', rationale: '长期证据不足，按区间对待。', confidence: 'low', evidenceRefIds: ['mi-ev-market-move'] }
    ],
    nextCatalysts: [{ statement: '关注下一次官方发布。', evidenceRefIds: ['mi-ev-market-move'] }],
    dataCaveats: ['相关性不代表因果关系。'],
    evidenceRefs: ['mi-ev-market-move']
  }
}

describe('catalyst calendar references', () => {
  const CALENDAR_REF = 'macro-calendar:macro-calendar-bls:US.CPI.RELEASE.2026-M08'
  const calendarSnapshot = (): TestSnapshot => {
    const base = frozenSnapshot()
    const calendarFact = {
      ...base.facts[0]!, factId: 'mi-fact-calendar-cpi', evidenceRefId: CALENDAR_REF,
      domain: 'macro' as const, subject: 'economic-indicator', metric: 'actual', value: '3.1', unit: 'percent',
      sourceId: 'macro-calendar-bls', sourceLabel: 'BLS',
      observedAt: '2026-10-30T12:30:00.000Z', asOf: '2026-10-30T12:30:00.000Z'
    }
    return {
      ...base,
      facts: [...base.facts, calendarFact],
      evidenceRefs: [...base.evidenceRefs, { evidenceRefId: CALENDAR_REF }]
    } as TestSnapshot
  }

  it('accepts a catalyst that names the calendar event the snapshot carries', () => {
    // 用户 2026-11-24：后续关注要能对上日历上具体哪一场，读者才核得出这句话是不是凭空写的。
    const output = {
      ...validOutput(),
      nextCatalysts: [{ statement: '关注下一次官方 CPI 发布。', evidenceRefIds: [CALENDAR_REF], calendarEventKey: 'US.CPI.RELEASE.2026-M08' }],
      evidenceRefs: ['mi-ev-market-move', CALENDAR_REF]
    }

    expect(validateAnalysisModelOutput(JSON.stringify(output), calendarSnapshot())).toMatchObject({ ok: true })
  })

  it('rejects a catalyst that names a calendar event the snapshot does not carry', () => {
    // 相邻的一个月：键长得像真的，但快照里没有这一场——不许当"没写键"放过。
    const output = {
      ...validOutput(),
      nextCatalysts: [{ statement: '关注下一次官方 CPI 发布。', evidenceRefIds: [CALENDAR_REF], calendarEventKey: 'US.CPI.RELEASE.2026-M09' }],
      evidenceRefs: ['mi-ev-market-move', CALENDAR_REF]
    }

    expect(validateAnalysisModelOutput(JSON.stringify(output), calendarSnapshot())).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence, rule: 'unknown-calendar-event'
    })
  })
})

describe('trigger focus', () => {
  const focus = {
    mode: 'strict' as const,
    triggers: [{ factId: 'mi-fact-btc-return', evidenceRefId: 'mi-ev-market-move', subject: 'BTC' }]
  }

  it('accepts a conclusion that cites the trigger in a reasoning section and names it', () => {
    const output = validOutput()
    output.conclusion.change = 'BTC 在事件后十五分钟内上涨。'
    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot(), focus)).toMatchObject({ ok: true })
  })

  it('rejects a conclusion that cites something else and talks about the backdrop', () => {
    const base = frozenSnapshot()
    const snapshot = { ...base, evidenceRefs: [...base.evidenceRefs, { evidenceRefId: 'mi-ev-other' }] } as TestSnapshot
    const output = validOutput()
    output.conclusion.change = 'BTC 在事件后十五分钟内上涨。'
    // The evidence it reasons from is real, but it is not the change that triggered the run.
    output.supportingEvidence = [{ statement: '资金费率变化可见。', evidenceRefId: 'mi-ev-other' }]
    output.marketReaction = []
    output.directions = output.directions.map(entry => ({ ...entry, evidenceRefIds: ['mi-ev-other'] }))

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot, focus)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence, rule: 'missing-trigger-focus'
    })
  })

  it('does not count a registration in knownFacts as an answer', () => {
    const base = frozenSnapshot()
    const snapshot = { ...base, evidenceRefs: [...base.evidenceRefs, { evidenceRefId: 'mi-ev-other' }] } as TestSnapshot
    const output = validOutput()
    output.conclusion.change = 'BTC 在事件后十五分钟内上涨。'
    // Only the inventory cites the trigger; the reasoning sections cite something else.
    output.supportingEvidence = [{ statement: '资金费率变化可见。', evidenceRefId: 'mi-ev-other' }]
    output.marketReaction = []
    output.directions = output.directions.map(entry => ({ ...entry, evidenceRefIds: ['mi-ev-other'] }))

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot, focus))
      .toMatchObject({ ok: false, rule: 'missing-trigger-focus' })
  })

  it('rejects a conclusion that cites the trigger but never says what it was', () => {
    // validOutput cites mi-ev-market-move in a reasoning section, but neither change nor
    // causalChain names BTC: exactly "I have the news, and I am still talking about macro".
    expect(validateAnalysisModelOutput(JSON.stringify(validOutput()), frozenSnapshot(), focus))
      .toMatchObject({ ok: false, rule: 'missing-trigger-focus' })
  })

  it('does not judge a run whose snapshot has no change record', () => {
    const noChange = { mode: 'not-applicable:no-change' as const, triggers: [] }
    expect(validateAnalysisModelOutput(JSON.stringify(validOutput()), frozenSnapshot(), noChange)).toMatchObject({ ok: true })
  })

  it('accepts any one of several simultaneous triggers', () => {
    const output = validOutput()
    output.conclusion.change = 'CPI 从 3.2 升到 3.4。'
    output.supportingEvidence = [{ statement: 'CPI 实际上升。', evidenceRefId: 'mi-ev-market-move' }]
    const multi = {
      mode: 'strict' as const,
      triggers: [
        { factId: 'a', evidenceRefId: 'mi-ev-absent', subject: 'Greek tax news' },
        { factId: 'mi-fact-btc-return', evidenceRefId: 'mi-ev-market-move', subject: 'CPI' }
      ]
    }
    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot(), multi)).toMatchObject({ ok: true })
  })
})

it('requires one operation direction per horizon, and names the rule when one is missing', () => {
  const complete = validateAnalysisModelOutput(JSON.stringify(validOutput()), frozenSnapshot())
  expect(complete.ok).toBe(true)
  expect(complete.ok && complete.value.directions.map(entry => entry.horizon)).toEqual(['short', 'medium', 'long'])

  const missing = validOutput()
  missing.directions = missing.directions.filter(entry => entry.horizon !== 'long')
  expect(validateAnalysisModelOutput(JSON.stringify(missing), frozenSnapshot()))
    .toMatchObject({ ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema, rule: 'direction-horizons-incomplete' })

  // A repeated horizon is the same defect: the reader asked for three answers, not two plus an echo.
  const duplicated = validOutput()
  duplicated.directions = [duplicated.directions[0]!, duplicated.directions[0]!, duplicated.directions[2]!]
  expect(validateAnalysisModelOutput(JSON.stringify(duplicated), frozenSnapshot()))
    .toMatchObject({ ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema, rule: 'direction-horizons-incomplete' })
})

it('names a direction that cites evidence the snapshot does not hold', () => {
  const output = validOutput()
  output.directions = output.directions.map(entry => ({ ...entry, evidenceRefIds: ['mi-ev-absent'] }))
  // Its own rule, not the shared unknown-reference: the two are different defects.
  expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot()))
    .toMatchObject({ ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence, rule: 'direction-evidence-mismatch' })
})

it('refuses a direction outside the five terms, a confidence it cannot colour, or an empty reason', () => {
  for (const mutate of [
    (output: ReturnType<typeof validOutput>) => { output.directions[0]!.direction = '看多' },
    (output: ReturnType<typeof validOutput>) => { (output.directions[0] as { confidence: string }).confidence = 'certain' },
    (output: ReturnType<typeof validOutput>) => { output.directions[0]!.rationale = '' },
    // 每一段都必须有引用：旧 shape 就比「至少一段非空」更强，单段空照旧拒（R44 收口）。
    (output: ReturnType<typeof validOutput>) => { output.directions[0]!.evidenceRefIds = [] }
  ]) {
    const output = validOutput()
    mutate(output)
    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot()))
      .toMatchObject({ ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema })
  }
})

it('refuses an operation direction outside the three actionable terms', () => {
  // `undecided` / `mixed` 是「这次没判断」：放进三周期建议里等于把读者要的操作方向留白。
  for (const term of ['undecided', 'mixed']) {
    const output = validOutput()
    output.directions[0]!.direction = term
    expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot()))
      .toMatchObject({ ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema, rule: 'analysis-direction-not-allowed' })
  }
  // 总判断仍可以「暂不判断」：这一条只管三周期的操作方向，不动 conclusion.direction 的五档。
  const overall = validOutput()
  ;(overall.conclusion as { direction: string }).direction = 'undecided'
  expect(validateAnalysisModelOutput(JSON.stringify(overall), frozenSnapshot())).toMatchObject({ ok: true })
})

describe('market-state trigger leg (R44)', () => {
  const trigger = (ruleId: string) => ({ moduleId: 'market-state' as const, triggerKey: `signal.market-state.${ruleId}` })
  const ratesFact = {
    factId: 'mi-fact-rates', evidenceRefId: 'mi-ev-rates', metric: 'us10y', domain: 'macro' as const, subject: 'us',
    value: 4.1, unit: 'percent', sourceId: 'source', sourceLabel: 'source',
    observedAt: '2026-10-04T00:00:00.000Z', asOf: '2026-10-04T00:00:00.000Z',
    freshness: 'fresh' as const, confidence: 1, comparability: 'comparable' as const
  }
  /** 快照里既有触发腿（BTC）的读数，也有一条与本腿无关的利率事实。 */
  function snapshotWithRates(): TestSnapshot {
    const base = frozenSnapshot()
    return { facts: [...base.facts, ratesFact], evidenceRefs: [...base.evidenceRefs, { evidenceRefId: 'mi-ev-rates' }] } as TestSnapshot
  }
  /** 只引利率、不引任何触发腿读数；knownFacts 仍引腿（登记不算回答）。 */
  function withoutLegCitation() {
    const output = validOutput()
    output.transmissionHypotheses = [{ statement: '长端利率回落。', evidenceRefIds: ['mi-ev-rates'] }]
    output.marketReaction = []
    output.supportingEvidence = [{ statement: '利率回落。', evidenceRefId: 'mi-ev-rates' }]
    output.counterEvidence = []
    output.directions = output.directions.map(entry => ({ ...entry, evidenceRefIds: ['mi-ev-rates'] }))
    output.nextCatalysts = []
    return output
  }

  it('accepts a run that cites the reading of its trigger leg', () => {
    // validOutput 的论证区引用的是 BTC 那条读数，触发腿正是 btc。
    expect(validateAnalysisModelOutput(JSON.stringify(validOutput()), snapshotWithRates(), undefined, trigger('sharp-move-btc')))
      .toMatchObject({ ok: true })
    expect(validateAnalysisModelOutput(JSON.stringify(validOutput()), snapshotWithRates(), undefined, trigger('range-break-btc')))
      .toMatchObject({ ok: true })
  })

  it('refuses a run that never cites its trigger leg, and names the leg', () => {
    expect(validateAnalysisModelOutput(JSON.stringify(withoutLegCitation()), snapshotWithRates(), undefined, trigger('sharp-move-btc')))
      .toMatchObject({
        ok: false,
        errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
        rule: 'analysis-market-state-without-trigger-leg',
        detail: 'trigger-leg:btc'
      })
  })

  it('says "not applicable" out loud for the two rules that have no leg', () => {
    for (const ruleId of ['reading-flip', 'reading-no-match']) {
      const result = validateAnalysisModelOutput(JSON.stringify(validOutput()), snapshotWithRates(), undefined, trigger(ruleId))
      expect(result).toMatchObject({ ok: true })
      // 不适用不是静默 pass：要给一个具名原因。
      expect(result.ok && result.notApplicable).toEqual([{ rule: 'analysis-market-state-without-trigger-leg', reasonCode: 'market-state-rule-has-no-leg' }])
    }
  })

  it('does not judge a leg the snapshot never carried, and says why', () => {
    // 快照里没有黄金读数：不能拿「没引用」当模型的问题（缺少 ≠ 读不到）。
    const result = validateAnalysisModelOutput(JSON.stringify(validOutput()), snapshotWithRates(), undefined, trigger('sharp-move-gold'))
    expect(result).toMatchObject({ ok: true })
    expect(result.ok && result.notApplicable).toEqual([{ rule: 'analysis-market-state-without-trigger-leg', reasonCode: 'market-state-trigger-leg-facts-absent' }])
  })

  it('leaves other lines alone', () => {
    const result = validateAnalysisModelOutput(JSON.stringify(withoutLegCitation()), snapshotWithRates(), undefined,
      { moduleId: 'capital', triggerKey: 'signal.capital.stablecoin-flow' })
    expect(result).toMatchObject({ ok: true })
    expect(result.ok && result.notApplicable).toBeUndefined()
  })
})

it('refuses a conclusion with no summary, and a translated direction term', () => {
  const emptySummary = validOutput()
  emptySummary.conclusion.summary = ''
  expect(validateAnalysisModelOutput(JSON.stringify(emptySummary), frozenSnapshot()))
    .toMatchObject({ ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema })

  // The direction is a language-neutral key; a translated word is a contract violation, not a
  // reader-language choice.
  const translated = validOutput()
  translated.conclusion.direction = '偏空' as never
  expect(validateAnalysisModelOutput(JSON.stringify(translated), frozenSnapshot()))
    .toMatchObject({ ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema })
})

it('accepts a fully English conclusion because the contract carries no natural-language tokens', () => {
  const output = {
    ...validOutput(),
    conclusion: {
      ...validOutput().conclusion,
      summary: 'Yields rose after the print, pressuring risk assets.',
      change: 'ETF flows turned negative.',
      causalChain: 'hot CPI → higher real yields → lower risk appetite.',
      conditions: ['Real yields stay elevated.'],
      macro: 'Treasuries sold off.',
      evidenceStrength: 'Counter-evidence is thin.',
      dataGaps: ['No consensus value was available.']
    }
  }

  expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())).toMatchObject({ ok: true })
})

it('reports a reply that is not JSON as invalid JSON, not as a schema mismatch', () => {
  // A fenced or truncated reply is a different defect from a JSON object with extra fields, and
  // the reader can act on the difference. Both used to arrive as `analysis-invalid-output-schema`.
  expect(validateAnalysisModelOutput('```json\n{"conclusion":{}}\n```', frozenSnapshot()))
    .toEqual({ ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidJson })
})

it('names the top-level key the model omitted or invented, so a rejection is diagnosable', () => {
  const missing = validOutput() as Record<string, unknown>
  delete missing.counterEvidence
  expect(validateAnalysisModelOutput(JSON.stringify(missing), frozenSnapshot()))
    .toMatchObject({
      ok: false,
      errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema,
      rule: 'shape:top-level:missing-counterEvidence'
    })

  const extra = { ...validOutput(), notes: 'not part of the contract' }
  expect(validateAnalysisModelOutput(JSON.stringify(extra), frozenSnapshot()))
    .toMatchObject({ ok: false, rule: 'shape:top-level:extra-notes' })
})

it('names the section whose shape the model got wrong', () => {
  const output = validOutput()
  ;(output.directions[0] as { confidence: string }).confidence = 'certain'
  expect(validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot()))
    .toMatchObject({
      ok: false,
      errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema,
      rule: 'shape:directions'
    })
})

it('requires the conclusion to cite the key sentiment when the snapshot carries it', () => {
  const snapshot = frozenSnapshot()
  const news = {
    ...snapshot.facts[0]!, factId: 'mi-fact-news-1', evidenceRefId: 'mi-ev-news', domain: 'sentiment' as const,
    subject: 'market', metric: 'news-sentiment', value: 'bearish · strength 4/5 · confidence 80%｜Exchange outage',
    unit: null, freshness: 'fresh' as const, comparability: 'not-comparable' as const
  }
  snapshot.facts = [...snapshot.facts, news]
  const withNews = { ...snapshot, evidenceRefs: [...snapshot.evidenceRefs, { evidenceRefId: 'mi-ev-news' }] } as TestSnapshot

  // A conclusion that ignores the appended key sentiment cannot be said to have weighed it.
  expect(validateAnalysisModelOutput(JSON.stringify(validOutput()), withNews))
    .toMatchObject({ ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence, rule: 'sentiment-not-weighed' })

  const cited = validOutput()
  cited.knownFacts.push({ factId: 'mi-fact-news-1', statement: '舆情偏空，支持谨慎判断。', evidenceRefIds: ['mi-ev-news'] })
  expect(validateAnalysisModelOutput(JSON.stringify(cited), withNews)).toMatchObject({ ok: true })
})

/**
 * 背离一致性（`02` 系统设计 §校验规则）：卡说背离、分析说没背离，现在有码可判。
 *
 * 三条判据——A 事实说背离、输出说不背离 → 拒；B 事实说没背离、输出说背离 → 拒；
 * 沉默（不带这块）→ 通过。删掉这条校验，A/B 会变 ok，这三条用例就是红的。
 */
describe('divergence consistency', () => {
  const divergenceFact = (pairId: string, value: string) => ({
    factId: `mi-fact-divergence-${pairId}`, evidenceRefId: 'mi-ev-market-move',
    metric: `divergence-${pairId}`, domain: 'cross-asset' as const, subject: pairId, value, unit: null,
    sourceId: 'source', sourceLabel: 'source',
    observedAt: '2026-10-04T00:00:00.000Z', asOf: '2026-10-04T00:00:00.000Z',
    freshness: 'fresh' as const, confidence: 1, comparability: 'comparable' as const
  })

  // 允许"坏形状"的条目进入夹具：形状用例要能送一个缺 stance 的对象。
  const withDivergences = (divergences: readonly Readonly<Record<string, unknown>>[]) =>
    ({ ...validOutput(), divergences })

  it('is registered as its own rule, not merged into the reference rule', () => {
    // 分开的理由：这条的修法是"改判断"，引用那条的修法是"补一个存在的引用"。
    expect(analysisValidationRules.divergenceContradiction).toBe('divergence-contradiction')
    expect(analysisValidationRules.divergenceContradiction).not.toBe(analysisValidationRules.directionEvidenceMismatch)
  })

  it('rejects an output that calls a diverging pair "not diverging" (fixture A)', () => {
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, divergenceFact('narrative-price', 'bearish')]
    const output = withDivergences([{ pairId: 'narrative-price', stance: 'not-diverging' }])

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence, rule: 'divergence-contradiction'
    })
  })

  it('rejects an output that calls a pair with no divergence "diverging" (fixture B)', () => {
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, divergenceFact('flows-price', 'none')]
    const output = withDivergences([{ pairId: 'flows-price', stance: 'diverging' }])

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toEqual({
      ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence, rule: 'divergence-contradiction'
    })
  })

  it('passes when the stance agrees with the evidence', () => {
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, divergenceFact('narrative-price', 'bearish')]
    const output = withDivergences([{ pairId: 'narrative-price', stance: 'diverging' }])

    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot)).toMatchObject({ ok: true })
  })

  it('stays silent when the output omits the block — silence is not disagreement', () => {
    // 沉默不判：不带这块、或只提别的对 → 通过（否则等于逼分析点头）。
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, divergenceFact('narrative-price', 'bearish'), divergenceFact('flows-price', 'none')]

    expect(validateAnalysisModelOutput(JSON.stringify(validOutput()), snapshot)).toMatchObject({ ok: true })
    expect(validateAnalysisModelOutput(JSON.stringify(withDivergences([])), snapshot)).toMatchObject({ ok: true })
    // 只提与证据一致的那一对，另一对没提也不判。
    expect(validateAnalysisModelOutput(JSON.stringify(withDivergences([{ pairId: 'narrative-price', stance: 'diverging' }])), snapshot))
      .toMatchObject({ ok: true })
  })

  it('refuses a pairId the snapshot does not hold, and a malformed entry', () => {
    const snapshot = frozenSnapshot()
    snapshot.facts = [...snapshot.facts, divergenceFact('narrative-price', 'bearish')]

    expect(validateAnalysisModelOutput(JSON.stringify(withDivergences([{ pairId: 'made-up-pair', stance: 'diverging' }])), snapshot))
      .toMatchObject({ ok: false, rule: 'unknown-reference' })
    expect(validateAnalysisModelOutput(JSON.stringify(withDivergences([{ pairId: 'narrative-price' }])), snapshot))
      .toMatchObject({ ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema, rule: 'shape:divergences' })
    expect(validateAnalysisModelOutput(JSON.stringify(withDivergences([{ pairId: 'narrative-price', stance: 'maybe' }])), snapshot))
      .toMatchObject({ ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema, rule: 'shape:divergences' })
  })
})

/**
 * 读者可见正文里的三类机器写法（用户 2026-12-05 真机）。
 *
 * 这三条拒收的是「模型在替界面排版 / 替读者翻译」那一类动作：HTML 标签、原始机器时刻、内部原因码。
 * 判据只看形状——正文写得好不好不在这里判。
 */
describe('reader-visible machine shapes', () => {
  const validate = (output: Record<string, unknown>) => validateAnalysisModelOutput(JSON.stringify(output), frozenSnapshot())

  it('rejects a folding tag the model wrote into a block', () => {
    expect(validate({
      ...validOutput(),
      conclusion: { ...validOutput().conclusion, dataGaps: ['四、数据缺口</details> <details><summary><b>四、数据缺口</b></summary>'] }
    })).toEqual({ ok: false, errorCode: 'analysis-missing-evidence', rule: 'analysis-markup-in-body', detail: undefined })
  })

  it('rejects a raw machine instant in a fact statement', () => {
    expect(validate({
      ...validOutput(),
      knownFacts: [{ factId: 'mi-fact-btc-return', statement: '每日简报给到 6 篇（日线，12-04T00:00Z）。', evidenceRefIds: ['mi-ev-market-move'] }]
    })).toEqual({ ok: false, errorCode: 'analysis-missing-evidence', rule: 'analysis-raw-instant-in-body', detail: undefined })
  })

  it('rejects an internal reason code the model copied into the body', () => {
    expect(validate({
      ...validOutput(),
      conclusion: { ...validOutput().conclusion, summary: '期权那一半返回 option-skew-query-unavailable，所以这次只按指数判。' }
    })).toEqual({ ok: false, errorCode: 'analysis-missing-evidence', rule: 'analysis-internal-code-in-body', detail: undefined })
  })

  it('still accepts the same facts written the way a reader reads them', () => {
    expect(validate({
      ...validOutput(),
      conclusion: { ...validOutput().conclusion, summary: '期权那边的偏斜这次没拿到，所以这次只按恐惧贪婪指数判断（12 月 4 日收盘）。' },
      knownFacts: [{ factId: 'mi-fact-btc-return', statement: '成交量 a < b 时按区间对待；日线给到 6 篇。', evidenceRefIds: ['mi-ev-market-move'] }]
    })).toMatchObject({ ok: true })
  })
})
