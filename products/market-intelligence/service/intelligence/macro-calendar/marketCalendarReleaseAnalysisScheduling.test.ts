import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { createMarketCalendarAnalysisDueTable } from './marketCalendarAnalysisDueTable'
import {
  decideReleaseAnalysisTrigger,
  scheduleLandedReleaseAnalysis,
  scheduleReleaseAnalysisOnLanding
} from './marketCalendarReleaseAnalysisScheduling'
import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'

/**
 * 日历发布的「待跑表」**写入口**（口径 §3.6，Chief 2026-11-27 派工）。
 *
 * 这一半只做发布落地时写行：两行一起写（initial + review），`due_at` 由发布时刻算出来；
 * 扫描与入队在另一线。触发范围按已定口径：一级 12 个指标码与 FOMC 发布即触发，
 * 二级与高重要性事件要看偏离；**同场多码合并成一次发布**，一场发布只许一个 release_key。
 */

const now = '2026-11-25T13:30:00.000Z'

type RowInput = Readonly<{
  metricKey: string
  periodKey?: string
  scheduledDate?: string
  scheduledAt?: string
  firstScheduledDate?: string
  actual?: string
  consensus?: string
  sourceEventId?: string
}>

const row = (input: RowInput) => {
  const periodKey = input.periodKey ?? '2026-10'
  const scheduledDate = input.scheduledDate ?? '2026-11-25'
  return {
    countryCode: 'USA', metricKey: input.metricKey, periodKey, scheduledDate,
    firstScheduledDate: input.firstScheduledDate ?? scheduledDate,
    scheduledAt: input.scheduledAt ?? `${scheduledDate}T13:30:00.000Z`,
    timePrecision: 'minute' as const,
    status: 'published' as const,
    valuesJson: JSON.stringify({
      ...(input.actual === undefined ? {} : { actual: input.actual }),
      ...(input.consensus === undefined ? {} : { consensus: input.consensus })
    }),
    sourceProviderId: 'macro-calendar-bea',
    sourceEventId: input.sourceEventId ?? `event-${input.metricKey}-${periodKey}`,
    parserVersion: 'v1', observedAt: '2026-11-25T13:31:00.000Z',
    firstSeenAt: '2026-11-20T00:00:00.000Z', dataObservedAt: '2026-11-25T13:30:00.000Z'
  }
}

const setup = (rows: readonly ReturnType<typeof row>[]): DatabaseSync => {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  for (const entry of rows) upsertCalendarStandardRow(database, entry)
  return database
}

/** 表是懒建的（与生产同一条路）：先经模块碰一次，再读行。 */
const dueRows = (database: DatabaseSync) => {
  createMarketCalendarAnalysisDueTable(database).listOpen(1)
  return database.prepare(
    `select release_key, phase, due_at, status from mi_market_calendar_analysis_due order by release_key, phase`
  ).all() as Array<{ release_key: string; phase: string; due_at: string; status: string }>
}

describe('日历发布分析的触发判定（口径：一级与 FOMC 发布即触发，其余看偏离）', () => {
  it('一级指标码：发布即触发，不看偏离', () => {
    expect(decideReleaseAnalysisTrigger({
      eventKey: 'US.CORE_PCE.2026-10', metricKeys: ['US.CORE_PCE.SA.YOY'], actual: '3.3', consensus: '3.9'
    })).toEqual({ schedule: true, reasonCode: 'tier-one-release' })
    // 连预期都没有，也照样触发（不拿「没有共识」当不跑的理由）。
    expect(decideReleaseAnalysisTrigger({
      eventKey: 'US.CORE_PCE.2026-10', metricKeys: ['US.CORE_PCE.SA.YOY'], actual: '3.3'
    }).schedule).toBe(true)
  })

  it('FOMC 是事件键、不在指标码表里：也发布即触发', () => {
    expect(decideReleaseAnalysisTrigger({
      eventKey: 'US.FOMC.2026-12-09', metricKeys: []
    })).toEqual({ schedule: true, reasonCode: 'fomc-release' })
  })

  it('二级指标：偏离过线才触发（百分比按 pp，裸数按相对偏离）', () => {
    const base = { eventKey: 'US.ISM_MANUFACTURING.2026-10', metricKeys: ['US.ISM_MANUFACTURING.SA.LEVEL'] }
    // 48.2 对 50.0：相对偏离 3.6% < 5%，不跑。
    expect(decideReleaseAnalysisTrigger({ ...base, actual: '48.2', consensus: '50.0' }).schedule).toBe(false)
    // 46.0 对 50.0：8% ≥ 5%，跑。
    expect(decideReleaseAnalysisTrigger({ ...base, actual: '46.0', consensus: '50.0' }).schedule).toBe(true)
  })

  /**
   * 真库那一行（2026-12-08 美国贸易账，`US.TRADE_BALANCE.NONE.DIFF`，期次 2026-10）：
   * `{"consensus":"-119.3","previous":"-105.0","actual":"-29.4"}`，重要性列是 high、档位是二级。
   * 判定是 surprise-above-threshold（相对偏离 75.4%），**不是**未触发——线上它被额度拒掉，
   * 这一条钉住「闸门本身没判错」，免得下次把额度问题误读成判据问题。
   */
  it('真库的负数贸易账不因负号或单位被判不可比：相对偏离过线就排', () => {
    const diff = decideReleaseAnalysisTrigger({
      eventKey: '["207198",54688]',
      metricKeys: ['US.EXPORTS.NONE.AMOUNT', 'US.IMPORTS.NONE.AMOUNT', 'US.TRADE_BALANCE.NONE.DIFF'],
      actual: '-29.4', consensus: '-119.3', importance: 'high'
    })
    expect(diff.schedule).toBe(true)
    expect(diff.reasonCode).toBe('surprise-above-threshold')
    expect(diff.triggerBasis?.thresholdRelativeFraction).toBe(0.05)
    expect(diff.triggerBasis?.observedRelativeFraction).toBeCloseTo(0.7536, 3)
    // 这一场被判 importance 为 low 时也一样排：二级不看重要性。
    expect(decideReleaseAnalysisTrigger({
      eventKey: '["207198",54688]', metricKeys: ['US.TRADE_BALANCE.NONE.DIFF'],
      actual: '-29.4', consensus: '-119.3', importance: 'low'
    }).schedule).toBe(true)
  })

  it('二级指标没有预期：没有可比之物，不触发', () => {
    expect(decideReleaseAnalysisTrigger({
      eventKey: 'US.ISM_MANUFACTURING.2026-10', metricKeys: ['US.ISM_MANUFACTURING.SA.LEVEL'], actual: '48.2'
    })).toEqual({ schedule: false, reasonCode: 'no-comparable-values' })
  })
})

describe('发布落地时写待跑表', () => {
  it('一级发布落两行，开跑时刻相差 45 分钟（+15 与 +60）', () => {
    const database = setup([row({ metricKey: 'US.CORE_PCE.SA.YOY', actual: '3.3', sourceEventId: 'US.CORE_PCE.2026-10' })])
    const report = scheduleLandedReleaseAnalysis(database, { today: '2026-11-25' })
    expect(report).toMatchObject({ scheduled: 1, notTriggered: 0, incomplete: 0 })
    // 原因码分组：只报一个总数时，分不清「口径本来就不该跑」与「我们没判出来」。
    expect(report.reasonCodes).toEqual({ 'tier-one-release': 1 })
    const rows = dueRows(database)
    expect(rows.map((entry) => entry.phase)).toEqual(['initial', 'review'])
    expect(rows[0]!.due_at).toBe('2026-11-25T13:45:00.000Z')
    expect(rows[1]!.due_at).toBe('2026-11-25T14:30:00.000Z')
    expect(rows.every((entry) => entry.status === 'pending')).toBe(true)
    expect(rows[0]!.release_key).toBe('US.CORE_PCE.2026-10|2026-10|2026-11-25')
  })

  it('同一场发布里的多个码合并成一次发布：只落两行，不是每码两行', () => {
    const database = setup([
      row({ metricKey: 'US.CORE_PCE.SA.YOY', actual: '3.3', sourceEventId: 'US.CORE_PCE.2026-10' }),
      row({ metricKey: 'US.CORE_PCE.SA.MOM', actual: '0.29', sourceEventId: 'US.CORE_PCE.2026-10' }),
      row({ metricKey: 'US.PCE.SA.YOY', actual: '3.8', sourceEventId: 'US.PCE.2026-10' }),
      row({ metricKey: 'US.PCE.SA.MOM', actual: '0.41', sourceEventId: 'US.PCE.2026-10' })
    ])
    const report = scheduleLandedReleaseAnalysis(database, { today: '2026-11-25' })
    expect(report.scheduled).toBe(1)
    expect(dueRows(database)).toHaveLength(2)
  })

  it('重复调用不写第二行（insert or ignore，due_at 是历史）', () => {
    const database = setup([row({ metricKey: 'US.CORE_PCE.SA.YOY', actual: '3.3', sourceEventId: 'US.CORE_PCE.2026-10' })])
    scheduleLandedReleaseAnalysis(database, { today: '2026-11-25' })
    const second = scheduleLandedReleaseAnalysis(database, { today: '2026-11-25' })
    expect(second.scheduled).toBe(0)
    expect(second.alreadyScheduled).toBe(1)
    expect(dueRows(database)).toHaveLength(2)
  })

  it('没有身份的行不猜：缺期次时不写行，也不抛出去打断整批', () => {
    const database = setup([row({ metricKey: 'US.CORE_PCE.SA.YOY', actual: '3.3', periodKey: '', sourceEventId: 'US.CORE_PCE.2026-10' })])
    const report = scheduleLandedReleaseAnalysis(database, { today: '2026-11-25' })
    expect(report.incomplete).toBe(1)
    expect(dueRows(database)).toHaveLength(0)
  })

  it('单条写入入口对不完整身份抛错（不拼一个不完整的身份）', () => {
    const database = setup([])
    expect(() => scheduleReleaseAnalysisOnLanding(database, {
      release: { eventKey: 'US.CORE_PCE.2026-10', periodKey: '', firstScheduledDate: '2026-11-25',
        releasedAt: now, metricKeys: ['US.CORE_PCE.SA.YOY'], actual: '3.3' }
    })).toThrow(/release-key/)
  })

  it('status 是 unknown 但已经有实际值，也算落地（市场源写进来的行就是这样）', () => {
    const database = setup([])
    upsertCalendarStandardRow(database, {
      ...row({ metricKey: 'US.CORE_PCE.SA.YOY', actual: '3.3', sourceEventId: 'US.CORE_PCE.2026-10' }),
      status: 'unknown' as const
    })
    expect(scheduleLandedReleaseAnalysis(database, { today: '2026-11-25' }).scheduled).toBe(1)
    expect(dueRows(database)).toHaveLength(2)
  })

  it('还没发布的排期行（没有实际值）不写待跑行：发布前不该有一份等着跑的分析', () => {
    const database = setup([row({ metricKey: 'US.CORE_PCE.SA.YOY', sourceEventId: 'US.CORE_PCE.2026-10' })])
    expect(scheduleLandedReleaseAnalysis(database, { today: '2026-11-25' }).scheduled).toBe(0)
    expect(dueRows(database)).toHaveLength(0)
  })

  /**
   * 判定那一刻用的门槛，必须随行走（Chief 2026-11-28）：显示时读不到代码里今天的常量，
   * 否则昨天的行会被今天的门槛解释。一级发布没有门槛可比，就不带这组数。
   */
  it('偏离过线的那一场把门槛与读数一起记进待跑行', () => {
    const database = setup([row({ metricKey: 'US.ISM_MANUFACTURING.SA.LEVEL', actual: '46.0', consensus: '50.0' })])
    scheduleLandedReleaseAnalysis(database, { today: '2026-11-25' })
    const stored = database.prepare(
      "select json_extract(trigger_basis_json, '$.thresholdRelativeFraction') t, json_extract(trigger_basis_json, '$.observedRelativeFraction') o from mi_market_calendar_analysis_due limit 1"
    ).get() as { t: number; o: number }
    expect(stored.t).toBeCloseTo(0.05, 6)
    expect(stored.o).toBeCloseTo(0.08, 6)
  })

  it('百分比口径的偏离记的是 pp 那一对', () => {
    const database = setup([row({ metricKey: 'US.UNEMPLOYMENT_U6.SA.RATE', actual: '4.5%', consensus: '4.2%' })])
    scheduleLandedReleaseAnalysis(database, { today: '2026-11-25' })
    const stored = database.prepare(
      "select json_extract(trigger_basis_json, '$.thresholdPp') t, json_extract(trigger_basis_json, '$.observedPp') o from mi_market_calendar_analysis_due limit 1"
    ).get() as { t: number; o: number }
    expect(stored.t).toBeCloseTo(0.2, 6)
    expect(stored.o).toBeCloseTo(Math.abs(4.5 - 4.2), 6)
  })

  it('一级发布即触发没有门槛可比：不编一组数出来', () => {
    const database = setup([row({ metricKey: 'US.CORE_PCE.SA.YOY', actual: '3.3', consensus: '3.9' })])
    scheduleLandedReleaseAnalysis(database, { today: '2026-11-25' })
    const stored = database.prepare('select trigger_basis_json from mi_market_calendar_analysis_due limit 1').get() as
      { trigger_basis_json: string | null }
    expect(stored.trigger_basis_json).toBeNull()
  })

  it('只扫给定日期之后的发布：更早的发布不再补写（那是历史，不该长出新行）', () => {
    const database = setup([
      row({ metricKey: 'US.CORE_PCE.SA.YOY', actual: '3.3', scheduledDate: '2026-11-20',
        scheduledAt: '2026-11-20T13:30:00.000Z', firstScheduledDate: '2026-11-20', sourceEventId: 'US.CORE_PCE.2026-10' })
    ])
    expect(scheduleLandedReleaseAnalysis(database, { today: '2026-11-25' }).scheduled).toBe(0)
    expect(dueRows(database)).toHaveLength(0)
  })
})

describe('报告按原因码分组', () => {
  it('没抓住的那几场各自带原因，不是一个 notTriggered 总数', () => {
    const database = setup([
      // 二级、偏离 3.6% < 5%：口径本来就不该跑。
      row({ metricKey: 'US.ISM_MANUFACTURING.SA.LEVEL', actual: '48.2', consensus: '50.0', periodKey: '2026-10', scheduledDate: '2026-11-02' }),
      // 一级：不看偏离，直接排。
      row({ metricKey: 'US.CORE_PCE.SA.YOY', actual: '3.3', consensus: '3.9', periodKey: '2026-10', scheduledDate: '2026-11-02' })
    ])
    const report = scheduleLandedReleaseAnalysis(database, { sinceDate: '2026-11-01', today: '2026-11-02' })
    expect(report.notTriggered).toBe(1)
    // 「口径不该跑」与「排了」两件事各自有数，日志里能分开读。
    expect(report.reasonCodes).toEqual({ 'below-threshold': 1, 'tier-one-release': 1 })
  })
})

/**
 * 一场发布里任一测度过线就排（用户 2026-12-10：成屋销售 COUNT 相对 4.38% 没到 5%，
 * MOM 低 4.2 个百分点；只看主测度就漏了整场）。
 */
describe('按组内全部测度判偏离', () => {
  const count = { metricKey: 'US.EXISTING_HOME_SALES.SA.COUNT', actual: '3.49', consensus: '3.65' }
  const mom = { metricKey: 'US.EXISTING_HOME_SALES.SA.MOM', actual: '-6.2%', consensus: '-2.0%' }

  it('主测度不过线、另一测度过线 → 排，且依据记的是过线那一条', () => {
    const decision = decideReleaseAnalysisTrigger({
      eventKey: 'US.EXISTING_HOME_SALES.2026-M11',
      metricKeys: [count.metricKey, mom.metricKey],
      actual: count.actual, consensus: count.consensus,
      measures: [count, mom]
    })
    expect(decision.schedule).toBe(true)
    expect(decision.reasonCode).toBe('surprise-above-threshold')
    expect(decision.triggerBasis?.measureMetricKey).toBe(mom.metricKey)
    // MOM 是百分点口径：依据里记的是 pp，不是相对比例。
    expect(decision.triggerBasis?.thresholdPp).toBe(0.2)
  })

  it('两个测度都不过线 → 不排', () => {
    expect(decideReleaseAnalysisTrigger({
      eventKey: 'US.EXISTING_HOME_SALES.2026-M11',
      metricKeys: [count.metricKey, mom.metricKey],
      measures: [count, { ...mom, actual: '-2.1%', consensus: '-2.0%' }]
    })).toMatchObject({ schedule: false, reasonCode: 'below-threshold' })
  })

  it('一个测度读数缺失、另一个过线：照样按有的那条判', () => {
    expect(decideReleaseAnalysisTrigger({
      eventKey: 'US.EXISTING_HOME_SALES.2026-M11',
      metricKeys: [count.metricKey, mom.metricKey],
      measures: [{ metricKey: count.metricKey, actual: '3.49' }, mom]
    }).schedule).toBe(true)
  })
})
