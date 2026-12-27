import { afterEach, describe, expect, it } from 'vitest'

import {
  analysisRunRefsOfSeriesRef,
  packInternalAnalysisSeriesOf,
  parseAnalysisSeriesRef,
  resolveInternalAnalysisFamilyOf,
  setInternalAnalysisSeriesRepository,
  type InternalAnalysisRunMeta,
  type InternalAnalysisRepositoryLike
} from './internalAnalysisFamily'

const NOW = Date.parse('2026-12-27T04:00:00.000Z')
const HOUR = 3_600_000

afterEach(() => { setInternalAnalysisSeriesRepository(undefined) })

const runOf = (id: string, overrides: Partial<InternalAnalysisRunMeta> = {}): InternalAnalysisRunMeta => ({ id, ...overrides })

function repoOf(runs: readonly InternalAnalysisRunMeta[], summaries: Readonly<Record<string, unknown>>): InternalAnalysisRepositoryLike {
  return {
    getRun: (id) => runs.find((run) => run.id === id),
    listRuns: () => runs,
    getSummaryForRun: (runId) => summaries[runId]
  }
}

describe('§9.56/#119 family 解析（用户最新口径）', () => {
  it('戌狗：所有类型同一 family（持仓/资金费率/结算触发都归 zodiac-dog:all，pack=true）', () => {
    const lookup = (id: string): InternalAnalysisRunMeta | undefined => ({
      'dog-oi': runOf('dog-oi', { moduleId: 'open-interest', triggerKey: 'signal.open-interest.oi', status: 'succeeded' }),
      'dog-fr': runOf('dog-fr', { moduleId: 'funding-rate', triggerKey: 'signal.funding-rate.flip', status: 'succeeded' }),
      'dog-set': runOf('dog-set', { triggerKey: 'schedule.positioning.settlement', status: 'succeeded', assignedAuthorAgentId: 'zodiac-dog' })
    } as Record<string, InternalAnalysisRunMeta>)[id]
    const fam = (id: string) => resolveInternalAnalysisFamilyOf({ pool: 'view', providerId: 'zodiac-dog', sourceRef: `analysis-run:${id}`, lookupRun: lookup })
    expect(fam('dog-oi')).toEqual({ key: 'zodiac-dog:all', pack: true })
    expect(fam('dog-fr')).toEqual({ key: 'zodiac-dog:all', pack: true })
    expect(fam('dog-set')).toEqual({ key: 'zodiac-dog:all', pack: true })
  })

  it('辰龙不打包：宏观解读 ust-rates 与策略解读 event-trade 各自独立 family、pack=false；未知 run 不猜', () => {
    const lookup = (id: string): InternalAnalysisRunMeta | undefined => ({
      'dragon-macro': runOf('dragon-macro', { moduleId: 'ust-rates', triggerKey: 'signal.ust-rates.curve-shift', status: 'succeeded' }),
      'dragon-strategy': runOf('dragon-strategy', { triggerKey: 'event-trade.plan', status: 'succeeded' }),
      'dragon-other': runOf('dragon-other', { moduleId: 'other', triggerKey: 'x', status: 'succeeded' })
    } as Record<string, InternalAnalysisRunMeta>)[id]
    const fam = (id: string) => resolveInternalAnalysisFamilyOf({ pool: 'view', providerId: 'zodiac-dragon', sourceRef: `analysis-run:${id}`, lookupRun: lookup })
    expect(fam('dragon-macro')).toEqual({ key: 'zodiac-dragon:ust-rates', pack: false })
    expect(fam('dragon-strategy')).toEqual({ key: 'zodiac-dragon:event-trade', pack: false })
    expect(fam('dragon-other')).toBeUndefined()
  })

  it('酉鸡不打包：daily-strategy / intraday-review 两档分开', () => {
    const lookup = (id: string): InternalAnalysisRunMeta | undefined => ({
      'rooster-daily': runOf('rooster-daily', { moduleId: '', triggerKey: 'schedule.daily.open', status: 'succeeded' }),
      'rooster-manual': runOf('rooster-manual', { moduleId: '', triggerKey: 'manual.refresh', status: 'succeeded' }),
      'rooster-intra': runOf('rooster-intra', { moduleId: '', triggerKey: 'market-open.intraday-review', status: 'succeeded' }),
      'rooster-other': runOf('rooster-other', { moduleId: 'news-sentiment', triggerKey: 'schedule.daily.open', status: 'succeeded' })
    } as Record<string, InternalAnalysisRunMeta>)[id]
    const fam = (id: string) => resolveInternalAnalysisFamilyOf({ pool: 'view', providerId: 'zodiac-rooster', sourceRef: `analysis-run:${id}`, lookupRun: lookup })
    expect(fam('rooster-daily')).toEqual({ key: 'zodiac-rooster:daily-strategy', pack: false })
    expect(fam('rooster-manual')).toEqual({ key: 'zodiac-rooster:daily-strategy', pack: false })
    expect(fam('rooster-intra')).toEqual({ key: 'zodiac-rooster:intraday-review', pack: false })
    expect(fam('rooster-other')).toBeUndefined()
  })

  it('丑牛按 eventKey（同场不同 dataKey 同 family）；播报素材 / X / 申猴 / 非 view 不认', () => {
    const fam = (sourceRef: string, providerId = 'zodiac-ox', pool = 'view') => resolveInternalAnalysisFamilyOf({ pool, providerId, sourceRef })
    expect(fam('calendar-interpretation:evt-1:gdp:zh-CN')).toEqual({ key: 'zodiac-ox:event:evt-1', pack: false })
    expect(fam('calendar-interpretation:evt-1:cpi:zh-CN')).toEqual({ key: 'zodiac-ox:event:evt-1', pack: false })
    expect(fam('calendar-interpretation:evt-2:gdp:zh-CN')).toEqual({ key: 'zodiac-ox:event:evt-2', pack: false })
    expect(fam('calendar-broadcast:evt-1:2026-12-27T06:00:00.000Z', 'zodiac-ox', 'material')).toBeUndefined()
    expect(fam('x-post:123', 'zodiac-monkey')).toBeUndefined()
    expect(resolveInternalAnalysisFamilyOf({ pool: 'view', providerId: 'zodiac-dog', sourceRef: 'x-post:1' })).toBeUndefined()
    expect(resolveInternalAnalysisFamilyOf({ pool: 'material', providerId: 'zodiac-dog', sourceRef: 'analysis-run:x' })).toBeUndefined()
  })

  it('series ref 解析与展开：非法/单 run 不认；runId 含 「:」 不打包', () => {
    expect(parseAnalysisSeriesRef('analysis-series:zodiac-dog:all:r1:r2')).toEqual({
      providerId: 'zodiac-dog', family: 'all', runIds: ['r1', 'r2']
    })
    expect(parseAnalysisSeriesRef('analysis-series:zodiac-dog:all:r1')).toBeUndefined()
    expect(parseAnalysisSeriesRef('analysis-run:x')).toBeUndefined()
    expect(analysisRunRefsOfSeriesRef('analysis-series:zodiac-dog:all:r1:r2')).toEqual(['analysis-run:r1', 'analysis-run:r2'])
    expect(analysisRunRefsOfSeriesRef('analysis-run:r1')).toEqual([])
    expect(resolveInternalAnalysisFamilyOf({ pool: 'view', providerId: 'zodiac-dog', sourceRef: 'analysis-series:zodiac-dog:all:r1:r2' }))
      .toEqual({ key: 'zodiac-dog:all', pack: true })
  })
})

describe('§9.56 戌狗系列打包：24h 滚动、最多 5 条、最新在前+历史旧→新、不改写', () => {
  const summaryOf = (createdAt: string, text: string) => ({ createdAt, postCard: { text } })

  it('跨 open-interest / funding-rate 不同类型合成一条：series ref 按时间升序、最新原文在前、历史旧→新且不重复最新', () => {
    const runs = [
      runOf('r1', { moduleId: 'open-interest', triggerKey: 'signal.open-interest.oi', status: 'succeeded' }),
      runOf('r2', { moduleId: 'funding-rate', triggerKey: 'signal.funding-rate.flip', status: 'succeeded' }),
      runOf('r3', { moduleId: 'open-interest', triggerKey: 'signal.open-interest.oi', status: 'succeeded' })
    ]
    setInternalAnalysisSeriesRepository(repoOf(runs, {
      r1: summaryOf('2026-12-27T01:00:00.000Z', '旧观点卡一'),
      r2: summaryOf('2026-12-27T02:30:00.000Z', '旧观点卡二'),
      r3: summaryOf('2026-12-27T03:30:00.000Z', '最新观点卡原文，逐字。')
    }))
    const packed = packInternalAnalysisSeriesOf({
      providerId: 'zodiac-dog', pool: 'view', sourceRef: 'analysis-run:r3', text: '最新观点卡原文，逐字。',
      sourceLabel: '戌狗 · 合约赌坊', sourcePublishedAt: Date.parse('2026-12-27T03:30:00.000Z')
    })
    expect(packed?.sourceRef).toBe('analysis-series:zodiac-dog:all:r1:r2:r3')
    expect(packed?.text).toBe([
      '最新观点卡原文，逐字。',
      '',
      '【同档系列分析 · 最近 24 小时 · 共 3 条 · 署名：戌狗 · 合约赌坊】',
      '- 2026-12-27T01:00:00.000Z：旧观点卡一',
      '- 2026-12-27T02:30:00.000Z：旧观点卡二'
    ].join('\n'))
    expect(packed?.text.split('最新观点卡原文，逐字。').length).toBe(2)
  })

  it('超过 24h 的历史不并入；无 postCard / 失败 / 非戌狗 run 不进系列；恰好 24h 边界不含', () => {
    const runs = [
      runOf('r-old', { moduleId: 'open-interest', status: 'succeeded' }),
      runOf('r-edge', { moduleId: 'open-interest', status: 'succeeded' }),
      runOf('r-nocard', { moduleId: 'open-interest', status: 'succeeded' }),
      runOf('r-failed', { moduleId: 'open-interest', status: 'failed' }),
      runOf('r-x', { moduleId: 'news-sentiment', triggerKey: 'x', status: 'succeeded' }),
      runOf('r-in', { moduleId: 'open-interest', status: 'succeeded' }),
      runOf('r-new', { moduleId: 'funding-rate', status: 'succeeded' })
    ]
    setInternalAnalysisSeriesRepository(repoOf(runs, {
      'r-old': summaryOf('2026-12-26T03:00:00.000Z', '旧超过24h'),
      'r-edge': summaryOf('2026-12-26T04:00:00.000Z', '恰好24h'),
      'r-nocard': { createdAt: '2026-12-27T02:00:00.000Z' },
      'r-failed': summaryOf('2026-12-27T02:10:00.000Z', '失败'),
      'r-x': summaryOf('2026-12-27T02:20:00.000Z', '非戌狗'),
      'r-in': summaryOf('2026-12-27T02:40:00.000Z', '窗口内历史'),
      'r-new': summaryOf('2026-12-27T04:00:00.000Z', '最新')
    }))
    const packed = packInternalAnalysisSeriesOf({
      providerId: 'zodiac-dog', pool: 'view', sourceRef: 'analysis-run:r-new', text: '最新', sourceLabel: '戌狗 · 合约赌坊'
    })
    expect(packed?.sourceRef).toBe('analysis-series:zodiac-dog:all:r-in:r-new')
    expect(packed?.text).toContain('最新')
    expect(packed?.text).toContain('窗口内历史')
    expect(packed?.text).not.toContain('旧超过24h')
    expect(packed?.text).not.toContain('恰好24h')
    expect(packed?.text).not.toContain('失败')
  })

  it('第 6 条只保留最近 5 条（含最新）；单条一律返回 undefined 保持 analysis-run', () => {
    const runs = Array.from({ length: 6 }, (_, index) => runOf(`r${String(index + 1)}`, { moduleId: index % 2 === 0 ? 'open-interest' : 'funding-rate', status: 'succeeded' }))
    const summaries: Record<string, unknown> = {}
    for (let index = 0; index < runs.length; index += 1) {
      const hour = 20 + index
      const iso = `2026-12-27T${String(hour).padStart(2, '0')}:00:00.000Z`
      summaries[`r${String(index + 1)}`] = summaryOf(index === 5 ? '2026-12-27T04:00:00.000Z' : iso, `card-${String(index + 1)}`)
    }
    // 手动让 6 条都在 24h 内：r1..r5 依次 00:00,01:00,02:00,03:00；r6 最新 04:00
    for (let index = 0; index < 5; index += 1) {
      summaries[`r${String(index + 1)}`] = summaryOf(`2026-12-27T${String(index).padStart(2, '0')}:00:00.000Z`, `card-${String(index + 1)}`)
    }
    summaries.r6 = summaryOf('2026-12-27T04:00:00.000Z', 'card-6')
    setInternalAnalysisSeriesRepository(repoOf(runs, summaries))
    const packed = packInternalAnalysisSeriesOf({
      providerId: 'zodiac-dog', pool: 'view', sourceRef: 'analysis-run:r6', text: 'card-6', sourceLabel: '戌狗 · 合约赌坊'
    })
    expect(packed?.sourceRef).toBe('analysis-series:zodiac-dog:all:r2:r3:r4:r5:r6')
    expect(packed?.text).toContain('共 5 条')
    expect(packed?.text).not.toContain('card-1')
    const single = packInternalAnalysisSeriesOf({
      providerId: 'zodiac-dog', pool: 'view', sourceRef: 'analysis-run:only', text: 'only', sourceLabel: '戌狗 · 合约赌坊'
    })
    expect(single).toBeUndefined()
  })

  it('非戌狗 provider（辰龙/酉鸡/丑牛）不打包；repository 未接回落单 run', () => {
    expect(packInternalAnalysisSeriesOf({ providerId: 'zodiac-dragon', pool: 'view', sourceRef: 'analysis-run:d1', text: 'x', sourceLabel: '辰龙' })).toBeUndefined()
    expect(packInternalAnalysisSeriesOf({ providerId: 'zodiac-rooster', pool: 'view', sourceRef: 'analysis-run:r1', text: 'x', sourceLabel: '酉鸡' })).toBeUndefined()
    expect(packInternalAnalysisSeriesOf({ providerId: 'zodiac-ox', pool: 'view', sourceRef: 'calendar-interpretation:e:gdp:zh-CN', text: 'x', sourceLabel: '丑牛' })).toBeUndefined()
    setInternalAnalysisSeriesRepository(undefined)
    expect(packInternalAnalysisSeriesOf({ providerId: 'zodiac-dog', pool: 'view', sourceRef: 'analysis-run:r1', text: 'x', sourceLabel: '戌狗' })).toBeUndefined()
  })
})
