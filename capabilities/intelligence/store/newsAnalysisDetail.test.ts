import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { seedConclusionWorkLogRow } from '@platform/agent-hall/store/workLogTestSeed'

import type { SourceCatalogReader } from '@capabilities/data-sources'
import { emptyAnalysisModelVocabulary, type MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import {
  newsAnalysisCoreOf,
  newsAnalysisDetailOf as capabilityNewsAnalysisDetailOf,
  triggerReasonTextOf as capabilityTriggerReasonTextOf
} from './newsAnalysisDetail'
import type { NewsMaterials } from './newsMaterialStore'

const catalog = { get: () => undefined, list: () => [] } as unknown as SourceCatalogReader
const vocabulary: MarketAnalysisReadableNames = {
  ...emptyAnalysisModelVocabulary,
  metric: { 'change-1d-usd': '稳定币' }
}
const RULE_NAMES = {
  'zh-CN': { rule: { 'stablecoin-daily-arrival': '稳定币新数据日到货', 'strong-story': '强新闻' }, ruleUnnamed: '规则未记录' },
  'en-US': { rule: { 'stablecoin-daily-arrival': 'Stablecoin data-day arrival', 'strong-story': 'Strong news story' }, ruleUnnamed: 'Rule not recorded' }
} as const
const triggerReasonTextOf = (triggerKey: string, language: 'zh-CN' | 'en-US') =>
  capabilityTriggerReasonTextOf(triggerKey, language, RULE_NAMES)
const newsAnalysisDetailOf = (
  database: DatabaseSync,
  runId: string,
  options?: Omit<NonNullable<Parameters<typeof capabilityNewsAnalysisDetailOf>[2]>, 'catalog' | 'vocabulary' | 'triggerRuleNames'>
) => capabilityNewsAnalysisDetailOf(database, runId, { ...(options ?? {}), catalog, vocabulary, triggerRuleNames: RULE_NAMES })

/**
 * 殿抽屉「申猴 · 新闻分析」的投影（用户 2026-12-12）。
 *
 * 守三件能反向变红的事：
 * 1. 有解读 → 四块齐（结论 / 这条新闻是什么 / 读数 / 用量与触发），读数行的人话名、值、时点都从
 *    **这次运行自己的快照**来，不从模型写的句子里切；
 * 2. 没有解读（只有结论）→ 只出结论与对象，其余块缺席（不写「暂无」）；
 * 3. 触发原因永远是人话：任何形态都不含 `signal.` / `news.` / `reason_code` 原文。
 */

const T0 = '2026-12-13T00:00:00.000Z'
const ITEM = 'item-binance-square-news:1'

function seed(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec(`create table mi_analysis_runs (id text primary key, trigger_key text, snapshot_id text, model_id text, started_at text);
    create table mi_analysis_snapshots (id text primary key, facts_json text);
    create table mi_analysis_io (id text primary key, analysis_run_id text, call_index integer);`)
  return database
}

const facts = [
  { evidenceRefId: 'query:defillama-stablecoins:capital:stablecoins:change-1d-usd:t:1', subject: 'stablecoins', metric: 'change-1d-usd', value: -177892621, unit: 'usd', observedAt: '2026-12-12T01:07:34.291Z' },
  { evidenceRefId: 'query:binance-futures-positioning:funding:BTC:open-interest-change-24h-pct:t:2', subject: 'BTC', metric: 'open-interest-change-24h-pct', value: -1.28, unit: 'percent', observedAt: '2026-12-12T05:15:00.000Z' }
]

const fullInterpretation = {
  analysisKind: 'news', schemaVersion: 1, id: 'mi-as-1', runId: 'run-1', itemId: ITEM, createdAt: T0,
  what: { evidenceRefId: ITEM, actor: '', action: '据 ChainCatcher 报道，以太坊现货 ETF 单日净流出 300 万美元。', whyRelated: '影响 ETH 现货的申赎通道。', stance: 'bearish' },
  reading: {
    checks: [
      { evidenceRefId: facts[0]!.evidenceRefId, effect: 'supports', statement: '支持' },
      { evidenceRefId: facts[1]!.evidenceRefId, effect: 'contradicts', statement: '否证' }
    ], contradiction: true, verdict: 'supports'
  },
  outlook: { direction: 'bearish', mechanism: '偏空；FETH 连续赎回时授权参与者卖出底层 ETH。', watchFor: [], invalidation: { refKind: 'instant', at: T0 } },
  gaps: []
}

describe('newsAnalysisDetailOf：四块投影', () => {
  it('有解读：结论、对象、这条新闻是什么、读数（人话名+值+时点）、用量与触发都在', () => {
    const database = seed()
    database.prepare('insert into mi_analysis_runs values (?,?,?,?,?)').run('run-1', 'signal.capital.stablecoin-daily-arrival', 'snap-1', 'zodiac-monkey', T0)
    database.prepare('insert into mi_analysis_snapshots values (?,?)').run('snap-1', JSON.stringify(facts))
    seedConclusionWorkLogRow(database, { runId: 'run-1', summary: {
      newsInterpretation: fullInterpretation,
      conclusion: { direction: 'bearish', summary: '以太坊现货 ETF 单日净流出 300 万美元。', change: '', causalChain: '资金面 → 申赎 → 定价。', conditions: [] }
    }, revision: 1 })
    database.prepare('insert into mi_analysis_io values (?,?,?)').run('io-1', 'run-1', 1)
    database.prepare('insert into mi_analysis_io values (?,?,?)').run('io-2', 'run-1', 2)

    const detail = newsAnalysisDetailOf(database, 'run-1', {
      judgementOf: () => ({ titleZh: '以太坊现货 ETF 净流出 300 万美元', markets: ['BTC'], audience: '矿企', valueLine: '赎回继续，矿企的现金流会更紧。' }),
      tokens: { input: 1000, output: 100, cached: 400, calls: 2 }
    })

    // 结论行与殿行同一份拼法：影响哪些市场 · 谁最关心；方向与强度不在这句里。
    // 结论行只留「影响哪些市场」；受众另有一块，不重复（2026-12-13 用户点名）。
    // 来源按 Chief 2026-12-13 的顺序：判读原句（`what.whyRelated`）优先于判定读口的 markets。
    expect(detail?.verdict).toEqual({ line: '影响 ETH 现货的申赎通道。', sentence: '赎回继续，矿企的现金流会更紧。' })
    expect(detail?.audienceText).toBe('矿企')
    expect(detail?.object?.title).toBe('以太坊现货 ETF 净流出 300 万美元')
    expect(detail?.whatText).toContain('以太坊现货 ETF 单日净流出')
    expect(detail?.transmission).toContain('授权参与者')
    // 读数行：名/值/时点来自快照事实；值带单位；标签按 effect。
    expect(detail?.checks).toEqual([
      { effect: 'supports', label: expect.stringContaining('稳定币'), value: '-177,892,621 usd', observedAt: '2026-12-12T01:07:34.291Z' },
      { effect: 'contradicts', label: expect.stringContaining('BTC'), value: '-1.28%', observedAt: '2026-12-12T05:15:00.000Z' }
    ])
    expect(detail?.meta).toMatchObject({ calls: 2, tokens: { input: 1000, output: 100, cached: 400, calls: 2 }, triggerReason: '稳定币新数据日到货' })
    expect(detail?.meta?.triggerReason).not.toContain('signal.')
    database.close()
  })

  it('只有结论、没有解读：其它块缺席，不写「暂无」', () => {
    const database = seed()
    database.prepare('insert into mi_analysis_runs values (?,?,?,?,?)').run('run-2', 'manual.refresh', 'snap-2', 'zodiac-rabbit', T0)
    database.prepare('insert into mi_analysis_snapshots values (?,?)').run('snap-2', '[]')
    seedConclusionWorkLogRow(database, { runId: 'run-2', summary: {
      conclusion: { direction: 'range', summary: '市场在区间里震荡。', change: '', causalChain: '', conditions: [] },
      evidenceRefs: [ITEM]
    }, revision: 1 })

    const detail = newsAnalysisDetailOf(database, 'run-2', {
      judgementOf: () => ({ title: 'Some headline' })
    })

    // 摘要素材全缺：结论行整块缺席（不拼「暂无」、不拿标题顶）。
    expect(detail).not.toHaveProperty('verdict')
    expect(detail?.object?.title).toBe('Some headline')
    expect(detail).not.toHaveProperty('whatText')
    expect(detail).not.toHaveProperty('checks')
    expect(detail).not.toHaveProperty('transmission')
    // 没有 io、没有 tokens：数字缺席（不写 0），触发原因照给（那句是人话，不依赖用量）。
    expect(detail?.meta).toEqual({ model: 'zodiac-rabbit', triggerReason: '手动触发' })
    expect(detail?.meta).not.toHaveProperty('calls')
    database.close()
  })

  it('读不到这次运行 / 没有摘要：undefined，不造一页空内容', () => {
    const database = seed()
    expect(newsAnalysisDetailOf(database, 'run-missing')).toBeUndefined()
    database.prepare('insert into mi_analysis_runs values (?,?,?,?,?)').run('run-3', 'news.manual', 'snap-3', null, T0)
    expect(newsAnalysisDetailOf(database, 'run-3')).toBeUndefined()
    database.close()
  })
})

describe('newsAnalysisCoreOf：不碰数据库的纯投影（按条读取共用）', () => {
  it('给定摘要载荷与快照事实就拼出投影；why 不带受众（受众单独一处）', () => {
    const core = newsAnalysisCoreOf({
      payload: { newsInterpretation: fullInterpretation, evidenceRefs: [ITEM] },
      facts,
      language: 'zh-CN',
      vocabulary,
      judgementOf: () => ({ titleZh: '标题', audience: '矿企', eventKind: 'etf-flow', entities: ['ETH', 'FETH'], quotes: ['净流出扩大'] }),
      magnitudeOf: () => ({ s1: 4, score: 18, magnitude: 7, systemic: false, sensitivity: 'medium' }),
      materialsOf: () => ({
        text: { market: '素材表那句', event_kind: 'etf-flow', fact_text: '事实句' },
        lists: {}, numbers: { magnitude: 7, magnitude_score: 18 }, booleans: { systemic: false }, sensitivity: 'medium', failed: []
      })
    })
    expect(core.why).toEqual({ s1: 4, score: 18, magnitude: 7, systemic: false, sensitivity: 'medium' })
    expect(core.audience).toBe('矿企')
    expect(core.line).toBe('影响 ETH 现货的申赎通道。')
    expect(core.whatText).toContain('以太坊现货 ETF 单日净流出')
    expect(core.transmission).toContain('授权参与者')
    expect(core.checks).toHaveLength(2)
    expect(core.checks[0]).toMatchObject({ effect: 'supports', value: '-177,892,621 usd', observedAt: '2026-12-12T01:07:34.291Z' })
    expect(core.extracted).toEqual({ eventKind: 'ETF 资金流', entities: ['ETH', 'FETH'], quotes: ['净流出扩大'] })
    expect(core.scoringComposition).toBeDefined()
  })

  it('空载荷：可选字段全缺、checks 为空数组，不补空串或占位字', () => {
    const core = newsAnalysisCoreOf({ payload: {}, facts: [], language: 'zh-CN', vocabulary })
    expect(core.checks).toEqual([])
    for (const key of ['why', 'audience', 'line', 'whatText', 'transmission', 'economicImpactText', 'invalidationText', 'deepReview', 'extracted', 'scoringComposition'] as const) {
      expect(core[key]).toBeUndefined()
    }
  })
})

describe('triggerReasonTextOf：人话，永不回显内部 id', () => {
  it('四种形态各自读得通', () => {
    expect(triggerReasonTextOf('signal.capital.stablecoin-daily-arrival', 'zh-CN')).toBe('稳定币新数据日到货')
    expect(triggerReasonTextOf('signal.news-sentiment.strong-story', 'zh-CN')).toBe('强新闻')
    expect(triggerReasonTextOf('schedule.us.open', 'zh-CN')).toBe('定时任务触发')
    expect(triggerReasonTextOf('news.manual', 'zh-CN')).toBe('手动触发')
    expect(triggerReasonTextOf('macro.actual.first-confirm', 'zh-CN')).toBe('系统按计划触发')
  })

  it('中英各一份，且任何形态都不含触发键原文', () => {
    for (const key of ['signal.capital.stablecoin-daily-arrival', 'schedule.asia.open', 'news.manual', 'macro.actual.first-confirm']) {
      for (const language of ['zh-CN', 'en-US'] as const) {
        const text = triggerReasonTextOf(key, language)
        expect(text).not.toContain('signal.')
        expect(text).not.toContain('schedule.')
        expect(text).not.toContain(key)
      }
    }
    expect(triggerReasonTextOf('schedule.us.open', 'en-US')).toBe('Scheduled run')
  })
})

describe('同一事实说好几遍：只画一行', () => {
  it('两个事实被写成四条 checks：去重后两行，取第一次出现的那条判断', () => {
    const database = seed()
    database.prepare('insert into mi_analysis_runs values (?,?,?,?,?)').run('run-4', 'signal.news-sentiment.strong-story', 'snap-4', 'zodiac-monkey', T0)
    database.prepare('insert into mi_analysis_snapshots values (?,?)').run('snap-4', JSON.stringify(facts))
    seedConclusionWorkLogRow(database, { runId: 'run-4', summary: {
      newsInterpretation: {
        ...fullInterpretation,
        reading: {
          checks: [
            { evidenceRefId: facts[0]!.evidenceRefId, effect: 'contradicts', statement: '一' },
            { evidenceRefId: facts[0]!.evidenceRefId, effect: 'supports', statement: '二' },
            { evidenceRefId: facts[1]!.evidenceRefId, effect: 'supports', statement: '三' },
            { evidenceRefId: facts[1]!.evidenceRefId, effect: 'supports', statement: '四' }
          ], contradiction: true, verdict: 'supports'
        }
      }
    }, revision: 1 })

    const detail = newsAnalysisDetailOf(database, 'run-4')
    expect(detail?.checks).toHaveLength(2)
    expect(detail?.checks?.[0]?.effect).toBe('contradicts')
    database.close()
  })
})

describe('新增投影：量级三字段 / 作废句 / 已转深评（用户 2026-12-13）', () => {
  const run = (id: string) => {
    const database = seed()
    database.prepare('insert into mi_analysis_runs values (?,?,?,?,?)').run(id, 'signal.news-sentiment.strong-story', 'snap-x', 'deepseek-flash', T0)
    database.prepare('insert into mi_analysis_snapshots values (?,?)').run('snap-x', JSON.stringify(facts))
    return database
  }

  it('量级三字段来自 scoring_json 读口；缺席则整块不画、不回落 strength', () => {
    const database = run('run-g1')
    seedConclusionWorkLogRow(database, { runId: 'run-g1', summary: { newsInterpretation: fullInterpretation }, revision: 1 })
    const withGrade = newsAnalysisDetailOf(database, 'run-g1', {
      judgementOf: () => ({ titleZh: '标题', audience: '矿企' }),
      magnitudeOf: () => ({ score: 18, magnitude: 7,systemic: false, sensitivity: 'medium' })
    })
    expect(withGrade?.why).toEqual({ score: 18, magnitude: 7,systemic: false, sensitivity: 'medium', audience: '矿企' })
    expect(withGrade?.audienceText).toBe('矿企')
    const without = newsAnalysisDetailOf(database, 'run-g1', { judgementOf: () => ({ titleZh: '标题' }) })
    expect(without).not.toHaveProperty('why')
    expect(JSON.stringify(without)).not.toContain('strength')
    database.close()
  })

  it('作废句只认 invalidationText；缺席整块不画', () => {
    const database = run('run-g2')
    const withText = { ...fullInterpretation, outlook: { ...fullInterpretation.outlook, invalidationText: '若 Hylo 公布赔付排期，这个看法就不成立。' } }
    seedConclusionWorkLogRow(database, { runId: 'run-g2', summary: { newsInterpretation: withText }, revision: 1 })
    expect(newsAnalysisDetailOf(database, 'run-g2')?.invalidationText).toContain('这个看法就不成立')
    const without = { ...fullInterpretation, outlook: { ...fullInterpretation.outlook } }
    seedConclusionWorkLogRow(database, { runId: 'run-g2', summary: { newsInterpretation: without }, revision: 2 })
    expect(newsAnalysisDetailOf(database, 'run-g2')).not.toHaveProperty('invalidationText')
    database.close()
  })

  it('已转深评：转了才出现，理由缺席就不写 reason；没转整块不画', () => {
    const database = run('run-g3')
    const transferred = { ...fullInterpretation, deepReview: { transfer: true as const, reason: '低风险自评与损失不符' } }
    seedConclusionWorkLogRow(database, { runId: 'run-g3', summary: { newsInterpretation: transferred }, revision: 1 })
    expect(newsAnalysisDetailOf(database, 'run-g3')?.deepReview).toEqual({ transfer: true, reason: '低风险自评与损失不符' })
    const declined = { ...fullInterpretation, deepReview: { transfer: false as const } }
    seedConclusionWorkLogRow(database, { runId: 'run-g3', summary: { newsInterpretation: declined }, revision: 2 })
    expect(newsAnalysisDetailOf(database, 'run-g3')?.deepReview).toEqual({ transfer: false })
    database.close()
  })

  it('评分组成：素材解析值与三档判定进详情；没有评分素材就整块缺席', () => {
    const database = seed()
    database.prepare('insert into mi_analysis_runs values (?,?,?,?,?)').run('run-1', 'signal.news-sentiment.strong-story', 'snap-1', 'zodiac-monkey', T0)
    database.prepare('insert into mi_analysis_snapshots values (?,?)').run('snap-1', '[]')
    seedConclusionWorkLogRow(database, { runId: 'run-1', summary: {
      newsInterpretation: fullInterpretation,
      conclusion: { direction: 'bearish', summary: 'x', change: '', causalChain: '', conditions: [] }
    }, revision: 1 })
    const materials: NewsMaterials = {
      text: {
        title: 'Original title', title_zh: 'ETF 净流出', fact_text: '事实句', event_kind: 'etf-flow',
        audience: 'ETH 持有人', deep_read_reason: '资金面', reason_text: '偏空：不该上屏'
      },
      lists: { entity: ['FETH'] },
      // 闸门单位是清单总分（2026-12-15）：18 分 → 进列表达标、推送因 sensitivity=medium 不达标。
      numbers: { magnitude: 7, magnitude_score: 18 },
      booleans: { systemic: false, deep_read: true },
      sensitivity: 'medium',
      failed: []
    }
    const detail = newsAnalysisDetailOf(database, 'run-1', { materialsOf: () => materials })
    expect(detail?.scoringComposition?.rows.some(row => row.field === 'title' || row.field === 'reason_text')).toBe(false)
    expect(detail?.scoringComposition?.rows.find(row => row.field === 'event_kind')?.value).toBe('ETF 资金流')
    expect(detail?.scoringComposition?.gates).toEqual([
      { tier: 'list', met: true, magnitude: 7 },
      { tier: 'push', met: false, magnitude: 7 },
      { tier: 'deepReview', met: false, magnitude: 7 }
    ])
    // 没有注入素材读口：整块缺席，不补空对象。
    const without = newsAnalysisDetailOf(database, 'run-1', {})
    expect(without?.scoringComposition).toBeUndefined()
    database.close()
  })

})

describe('结论头「影响哪些市场」的来源（Chief 2026-12-13 派）', () => {
  const seedInterpreted = (id: string, whyRelated: string) => {
    const database = seed()
    database.prepare('insert into mi_analysis_runs values (?,?,?,?,?)').run(id, 'signal.news-sentiment.strong-story', 'snap-m', 'zodiac-monkey', T0)
    database.prepare('insert into mi_analysis_snapshots values (?,?)').run('snap-m', '[]')
    seedConclusionWorkLogRow(database, { runId: id, summary: {
      newsInterpretation: { ...fullInterpretation, what: { ...fullInterpretation.what, whyRelated } }
    }, revision: 1 })
    return database
  }

  it('判读原句优先：素材表与判定读口都有值也不用它们', () => {
    const database = seedInterpreted('run-m1', '影响落在 Solana 生态的 DeFi 和审计方的可信度上。')
    const materials: NewsMaterials = { text: { market: '素材表那句' }, lists: {}, numbers: {}, booleans: {}, failed: [] }
    const detail = newsAnalysisDetailOf(database, 'run-m1', {
      materialsOf: () => materials,
      judgementOf: () => ({ titleZh: '标题', markets: ['BTC'] })
    })
    expect(detail?.verdict?.line).toBe('影响落在 Solana 生态的 DeFi 和审计方的可信度上。')
    database.close()
  })

  it('判读原句缺：回落素材表 market 行', () => {
    const database = seedInterpreted('run-m2', '')
    const materials: NewsMaterials = { text: { market: '影响 ETH 现货的申赎通道。' }, lists: {}, numbers: {}, booleans: {}, failed: [] }
    const detail = newsAnalysisDetailOf(database, 'run-m2', {
      materialsOf: () => materials,
      judgementOf: () => ({ titleZh: '标题', markets: ['BTC'] })
    })
    expect(detail?.verdict?.line).toBe('影响 ETH 现货的申赎通道。')
    database.close()
  })

  it('前两处都缺：回落判定读口的 markets（老口径）', () => {
    const database = seedInterpreted('run-m3', '')
    const detail = newsAnalysisDetailOf(database, 'run-m3', {
      judgementOf: () => ({ titleZh: '标题', markets: ['BTC', '美股'] })
    })
    expect(detail?.verdict?.line).toBe('BTC、美股')
    database.close()
  })

  it('三处全缺：结论行整块缺席，不写「未知市场」', () => {
    const database = seedInterpreted('run-m4', '')
    const detail = newsAnalysisDetailOf(database, 'run-m4', { judgementOf: () => ({ titleZh: '标题' }) })
    expect(detail).not.toHaveProperty('verdict')
    expect(JSON.stringify(detail)).not.toContain('未知')
    database.close()
  })
})

describe('拆解块与触发依据（用户 2026-12-13，Chief 派）', () => {
  const runWithLedger = (id: string) => {
    const database = seed()
    database.exec('create table mi_analysis_trigger_ledger (id text primary key, analysis_run_id text, decision text, evidence_json text, created_at text)')
    database.prepare('insert into mi_analysis_runs values (?,?,?,?,?)').run(id, 'signal.news-sentiment.strong-story', 'snap-x', 'deepseek-flash', T0)
    database.prepare('insert into mi_analysis_snapshots values (?,?)').run('snap-x', JSON.stringify(facts))
    seedConclusionWorkLogRow(database, { runId: id, summary: { newsInterpretation: fullInterpretation }, revision: 1 })
    return database
  }

  it('拆解块：事件类翻人话、实体与引句按数组给；翻不过去的类只缺那一项', () => {
    const database = runWithLedger('run-x1')
    const detail = newsAnalysisDetailOf(database, 'run-x1', {
      judgementOf: () => ({ titleZh: '标题', eventKind: 'exploit', entities: ['Hylo', 'Accretion'], quotes: ['Our assessment was wrong'] })
    })
    expect(detail?.extracted).toEqual({ eventKind: '漏洞利用', entities: ['Hylo', 'Accretion'], quotes: ['Our assessment was wrong'] })
    const unknownKind = newsAnalysisDetailOf(database, 'run-x1', { judgementOf: () => ({ titleZh: '标题', eventKind: 'hearsay', entities: ['Hylo'] }) })
    expect(unknownKind?.extracted).toEqual({ entities: ['Hylo'] })
    expect(JSON.stringify(unknownKind)).not.toContain('hearsay')
    // 三样全缺 → 整块不画，不留空对象。
    expect(newsAnalysisDetailOf(database, 'run-x1', { judgementOf: () => ({ titleZh: '标题' }) })).not.toHaveProperty('extracted')
    database.close()
  })

  it('触发依据：账本那一行给出信号人话名、严重度、当时量级；没有账本就三项都不出现', () => {
    const database = runWithLedger('run-x2')
    const evidence = JSON.stringify({
      signalCount: 1,
      signals: [{
        moduleId: 'news-sentiment', ruleId: 'strong-story', asset: null, severity: 'high',
        observedAt: T0, window: { unit: 'buckets', amount: 1, bucketMs: 900_000, upperBoundMs: 900_000 },
        values: { magnitude: 7 }, dedupeKey: 'news:item-binance-square-news:1'
      }]
    })
    database.prepare('insert into mi_analysis_trigger_ledger values (?,?,?,?,?)').run('led-x2', 'run-x2', 'queued', evidence, T0)
    const withLedger = newsAnalysisDetailOf(database, 'run-x2')
    expect(withLedger?.meta).toMatchObject({ triggerSignal: '强新闻', triggerSeverity: '高', triggerMagnitude: 7, triggerReason: '强新闻' })

    const manual = runWithLedger('run-x3')
    const withoutLedger = newsAnalysisDetailOf(manual, 'run-x3')
    // 手工/定时发起没有账本行：三项都不写；触发原因那句仍在（它是从触发键读的，人话、永远有）。
    expect(withoutLedger?.meta).not.toHaveProperty('triggerSignal')
    expect(withoutLedger?.meta).not.toHaveProperty('triggerSeverity')
    expect(withoutLedger?.meta).not.toHaveProperty('triggerMagnitude')
    expect(withoutLedger?.meta?.triggerReason).toBe('强新闻')
    expect(JSON.stringify(withoutLedger)).not.toContain('signal.')
    manual.close()
    database.close()
  })
})
