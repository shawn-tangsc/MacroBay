import { describe, expect, it } from 'vitest'

import { DEFAULT_CALENDAR_REMINDER_SETTINGS, type CalendarReminderSettings } from '../../../contracts/calendarEventReminder'
import {
  CALENDAR_BROADCAST_OFFSET_MINUTES,
  calendarBroadcastDedupeKey,
  selectCalendarReleaseBroadcasts,
  type CalendarBroadcastEvent
} from './calendarReleaseBroadcast'

/**
 * 发布前播报（用户 2026-12-03 定稿）：四档时点、按对象逐条、只播报。
 *
 * 判据全是「这一拍该出几条、正文说的是不是这一档」——不看文案措辞（那是 copy 的事）。
 */
const settings = (overrides: Partial<CalendarReminderSettings> = {}): CalendarReminderSettings =>
  ({ ...DEFAULT_CALENDAR_REMINDER_SETTINGS, enabled: true, ...overrides })

const SCHEDULED = '2026-12-09T19:00:00.000Z'

const event = (overrides: Partial<CalendarBroadcastEvent> = {}): CalendarBroadcastEvent => ({
  eventKey: 'US.CPI.NSA.YOY', title: 'CPI 年率', countryName: '美国',
  scheduledAt: SCHEDULED, importance: 'high', tier: 1, instantKind: 'start', ...overrides
})

/** 在「距发布还剩 minutes 分钟」的那一拍扫一次。 */
const scanAt = (minutes: number, events: readonly CalendarBroadcastEvent[]) =>
  selectCalendarReleaseBroadcasts({
    events, settings: settings(),
    now: new Date(Date.parse(SCHEDULED) - minutes * 60_000).toISOString()
  })

describe('发布前播报：四档时点', () => {
  it('一级指标在 24 小时 / 2 小时 / 1 小时 / 10 分钟各出一条', () => {
    for (const offsetMinutes of CALENDAR_BROADCAST_OFFSET_MINUTES) {
      // 落在这一档的窗口里（剩 offset 分钟那一拍）。
      const { candidates } = scanAt(offsetMinutes, [event()])
      expect(candidates).toHaveLength(1)
      expect(candidates[0]!.offsetMinutes).toBe(offsetMinutes)
      expect(candidates[0]!.remainingMinutes).toBe(offsetMinutes)
    }
  })

  it('同一对象同一档只播一次；四档是四条不同的键', () => {
    const keys = CALENDAR_BROADCAST_OFFSET_MINUTES.map((offsetMinutes) =>
      calendarBroadcastDedupeKey({ scheduledAt: SCHEDULED, offsetMinutes }))
    expect(new Set(keys).size).toBe(4)
    // 同一档连扫两拍会命中两次，但**键完全相同**：平台按键合并，读者只收到一条。
    const first = scanAt(60, [event()]).candidates
    const second = scanAt(57, [event()]).candidates
    expect(first).toHaveLength(1)
    expect(second).toHaveLength(1)
    expect(first[0]!.dedupeKey).toBe(second[0]!.dedupeKey)
  })

  it('错过的那一档不补播，只记具名原因', () => {
    // 剩 50 分钟：24 小时、2 小时、1 小时三档都已过去（窗是 [offset-5, offset] 分钟），一条不补。
    const result = scanAt(50, [event()])
    expect(result.candidates).toHaveLength(0)
    expect(result.skipped['missed-window']).toBe(3)
  })

  it('还没进 24 小时档时什么都不出（不是错过）', () => {
    const result = scanAt(1500, [event()])
    expect(result.candidates).toHaveLength(0)
    expect(result.skipped['missed-window']).toBeUndefined()
  })
})

describe('发布前播报：同一发布时刻合成一条', () => {
  it('一场发布 3 个对象 → 一条，逐行列出三个名字', () => {
    const { candidates } = scanAt(60, [
      event({ eventKey: 'US.CPI.NSA.YOY', title: 'CPI 年率' }),
      event({ eventKey: 'US.CPI.SA.MOM', title: 'CPI 月率' }),
      event({ eventKey: 'US.CORE_CPI.SA.MOM', title: '核心 CPI 月率' })
    ])
    expect(candidates).toHaveLength(1)
    expect(candidates[0]!.items.map((item) => item.title))
      .toEqual(['CPI 年率 · 美国', 'CPI 月率 · 美国', '核心 CPI 月率 · 美国'])
    expect(candidates[0]!.remainingMinutes).toBe(60)
  })

  it('央行活动没有指标码也照播（FOMC 决议）', () => {
    const { candidates } = scanAt(1440, [event({
      eventKey: 'US.FOMC.2026-12-09', title: 'FOMC 利率决议', tier: undefined, importance: 'high'
    })])
    expect(candidates).toHaveLength(1)
    expect(candidates[0]!.offsetMinutes).toBe(1440)
  })

  it('没有指标码但 importance=high 的经济事件也照播', () => {
    const { candidates } = scanAt(120, [event({
      eventKey: 'evt.petroleum-inventories', title: '原油库存', tier: undefined, importance: 'high'
    })])
    expect(candidates).toHaveLength(1)
  })

  it('既非一级/二级、importance 也非高 → 照样播，但只播一次（用户 23:4x：日历里有的都播）', () => {
    const one = scanAt(60, [event({ tier: undefined, importance: 'medium' })])
    expect(one.candidates).toHaveLength(1)
    expect(one.candidates[0]!.offsetMinutes).toBe(60)
    // 其余档位不再重复：2 小时、24 小时、10 分钟都不出。
    expect(scanAt(120, [event({ tier: undefined, importance: 'medium' })]).candidates).toHaveLength(0)
    expect(scanAt(1440, [event({ tier: undefined, importance: 'medium' })]).candidates).toHaveLength(0)
    expect(scanAt(10, [event({ tier: undefined, importance: 'medium' })]).candidates).toHaveLength(0)
  })

  it('未分级的行也播（不看档位、不看重要性）', () => {
    const result = scanAt(60, [event({ tier: undefined, importance: undefined })])
    expect(result.candidates).toHaveLength(1)
  })

  /**
   * **决议类没有分级也要四档**（用户 2026-12-09 拍板）：FOMC 声明/议息/政策利率决议在库里
   * `importance` 是空的、也没有指标码分级——按旧判据只配一小时前一次，读者没收到提醒。
   * 判据复用 `isDecisionEventMetricKey`，不另写清单；**发布会不并入**（同一场决议只提醒一次）。
   * 红证：去掉 `isCalendarBroadcastable` 里的决议类那一支 → 四档用例只剩 60 分钟那一档。
   */
  it('决议类（FOMC 声明 / 议息日期码）没有 importance 也走四档；发布会不并入', () => {
    for (const metricKey of ['evt.monetary-policy-statement', 'evt.fomc', 'US.FOMC.2026-12-09']) {
      for (const offsetMinutes of CALENDAR_BROADCAST_OFFSET_MINUTES) {
        const { candidates } = scanAt(offsetMinutes, [
          event({ metricKey, tier: undefined, importance: undefined, title: 'FOMC' })
        ])
        expect(candidates, `${metricKey} @ ${offsetMinutes}`).toHaveLength(1)
        expect(candidates[0]!.offsetMinutes).toBe(offsetMinutes)
      }
    }
    // 发布会不并入决议类：没有 importance 就只播一小时前一次
    expect(scanAt(1440, [event({ metricKey: 'evt.monetary-policy-press-conference', tier: undefined, importance: undefined })]).candidates)
      .toHaveLength(0)
    expect(scanAt(60, [event({ metricKey: 'evt.monetary-policy-press-conference', tier: undefined, importance: undefined })]).candidates)
      .toHaveLength(1)
  })

  /**
   * **日期型事件不播**（用户 2026-12-09）：`US.FOMC.<日期>` 那行没有时刻，`scheduledAt` 是补的
   * 00:00Z；拿它当锚就会在半夜发一条「还有 24 小时」。决议类有时刻的是政策声明那条。
   * 红证：去掉 `timePrecision === 'date'` 那一支 → 本用例红（它在四档里各出一条）。
   */
  it('日期型事件一条都不播（没有时刻可当锚）；有时刻的声明照常四档', () => {
    const session = event({ metricKey: 'US.FOMC.2026-12-09', tier: undefined, importance: undefined, timePrecision: 'date' })
    for (const offsetMinutes of [1440, 120, 60, 10]) {
      const result = scanAt(offsetMinutes, [session])
      expect(result.candidates, String(offsetMinutes)).toHaveLength(0)
      expect(result.skipped['date-only']).toBe(1)
    }
    const statement = event({ metricKey: 'evt.monetary-policy-statement', tier: undefined, importance: undefined,
      timePrecision: 'minute' })
    expect(scanAt(60, [statement]).candidates).toHaveLength(1)
  })

  /**
   * **同一场发布同刻只播一次**（用户 2026-12-09「播报按组」）：同刻的两条（政策声明 + 源标题身份）
   * 是一条播报里的两个对象，不是一个码一条推送。红证：按 eventKey 各自成批 → 两条候选。
   */
  it('同刻同组的两条合成一条播报（一个候选、两个对象）', () => {
    const statement = event({ eventKey: 'st', title: '政策声明', metricKey: 'evt.monetary-policy-statement',
      tier: undefined, importance: undefined, timePrecision: 'minute' })
    const aliasRow = event({ eventKey: 'alias', title: '美联储FOMC公布利率决议和经济预期摘要',
      metricKey: undefined, tier: undefined, importance: undefined, timePrecision: 'minute' })
    const { candidates } = scanAt(60, [statement, aliasRow])
    expect(candidates).toHaveLength(1)
    // 标题带国家名（同一场发布里每条都这么写）：两条都在，只是一个候选。
    expect(candidates[0]!.items.map((item) => item.title)).toEqual([
      '政策声明 · 美国', '美联储FOMC公布利率决议和经济预期摘要 · 美国'])
  })

  it('二级指标同样四档都播', () => {
    const { candidates } = scanAt(10, [event({ tier: 2, importance: 'medium' })])
    expect(candidates).toHaveLength(1)
    expect(candidates[0]!.offsetMinutes).toBe(10)
  })
})

describe('发布前播报：边界', () => {
  it('读者关掉提醒 → 一条都不播', () => {
    const result = selectCalendarReleaseBroadcasts({
      events: [event()], settings: settings({ enabled: false }),
      now: new Date(Date.parse(SCHEDULED) - 60 * 60_000).toISOString()
    })
    expect(result.candidates).toEqual([])
    expect(result.skipped['reminder-disabled']).toBe(1)
  })

  it('结算时刻不是发布（期权到期一类）→ 不播', () => {
    const { candidates } = scanAt(60, [event({ instantKind: 'settle' })])
    expect(candidates).toEqual([])
  })

  it('没有发布时刻 → 不猜，记 missing-schedule', () => {
    const result = scanAt(60, [event({ scheduledAt: undefined })])
    expect(result.candidates).toEqual([])
    expect(result.skipped['missing-schedule']).toBe(1)
  })

describe('按发布身份分组：同刻不同国家是两场（用户 2026-12-04）', () => {
  it('加拿大就业与美国非农同在 21:30 → 两条，不并成一条', () => {
    const { candidates } = scanAt(60, [
      event({ eventKey: 'us-nfp', title: '新增就业', countryCode: 'US', countryName: '美国' }),
      event({ eventKey: 'ca-emp', title: '就业人口变动', countryCode: 'CA', countryName: '加拿大' })
    ])
    expect(candidates).toHaveLength(2)
    expect(candidates.map((entry) => entry.countryCode).sort()).toEqual(['CA', 'US'])
  })

  it('指标码不许上屏：名表没认出来时写一句说得清状态的话，不写「未命名指标」', () => {
    const { candidates } = scanAt(60, [
      event({ eventKey: 'ca-1', title: 'CA.UNEMPLOYMENT.NONE.RATE', countryCode: 'CA', countryName: '加拿大' })
    ])
    expect(candidates[0]!.items[0]!.title).toBe('这项发布的名字暂时读不到 · 加拿大')
    expect(JSON.stringify(candidates)).not.toContain('未命名指标')
  })
})
})
