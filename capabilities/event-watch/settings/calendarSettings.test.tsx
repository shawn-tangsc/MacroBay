// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CalendarReminderSettings } from './CalendarReminderSettings'
import { CalendarSourcesSettings } from './CalendarSourcesSettings'
import {
  OFFICIAL_CALENDAR_COVERAGE,
  calendarCellEnabledOrDefault,
  calendarCellIdOf,
  calendarSourceModule,
  readCalendarSourceCadence
} from './calendarSourcesModel'
import { createCalendarReminderClient, createCalendarSourcesSettingsClient } from './calendarSourcesClient'
import { calendarSourceNames, resolveCalendarSettingsText } from './calendarSettingsText'

/**
 * event-watch 设置面（S1）的判据：数据、写入 payload 与旧屏**逐值相等**。
 * 这里不 import 产品代码，只钉住能力包自己搬过来的那份数据与那套调用形状。
 */
const flush = async (): Promise<void> => { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }

let root: ReturnType<typeof createRoot> | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  delete (window as unknown as { platform?: unknown }).platform
})

describe('日历源项模型：身份与旧屏一致', () => {
  it('九个源项、保留历史 cellKey（含 0xRouter 遗留三键）', () => {
    expect(calendarSourceModule.cells.map((cell) => [cell.sourceId, cell.cellKey])).toEqual([
      ['macro-calendar-fed', 'Fed 官方日程'],
      ['macro-calendar-bea', 'BEA 官方发布'],
      ['macro-calendar-bls', '[secret] 官方日程'],
      ['macro-calendar-narwhal-economic-data', '0xRouter 经济数据'],
      ['macro-calendar-narwhal-financial-events', '0xRouter 金融事件'],
      ['macro-calendar-narwhal-central-bank-activities', '0xRouter 央行活动'],
      ['macro-calendar-0xrouter-economic-data', '0xrouter-economic-data'],
      ['macro-calendar-0xrouter-financial-events', '0xrouter-financial-events'],
      ['macro-calendar-0xrouter-central-bank-activities', '0xrouter-central-bank-activities']
    ])
    expect(calendarCellIdOf('macro-calendar', calendarSourceModule.cells[0]!)).toBe('macro-calendar:Fed 官方日程')
    expect(calendarCellEnabledOrDefault(undefined, true)).toBe(false)
    expect(calendarCellEnabledOrDefault(undefined, false)).toBe(true)
  })

  it('官方源覆盖口径与旧屏同一份', () => {
    expect(OFFICIAL_CALENDAR_COVERAGE).toEqual({
      'macro-calendar-fed': '利率决议', 'macro-calendar-bea': 'GDP / PCE', 'macro-calendar-bls': 'CPI / 就业'
    })
  })

  it('源名与文案自己持有，且两语齐全', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      for (const sourceId of calendarSourceModule.sourceIds) {
        expect(calendarSourceNames[language][sourceId], `${language} ${sourceId}`).toBeTruthy()
      }
      expect(resolveCalendarSettingsText(language, 'settings.intelligenceSources.businessTabs.calendar')).toBeTruthy()
      expect(resolveCalendarSettingsText(language, 'pages.intelligence.notification.calendar.before'))
        .toBeTruthy()
    }
  })

  it('作业 id 按源项后缀配对出同一份 cadence 读数', () => {
    const schedules = [{
      id: 'some-prefix:macro-calendar-fed',
      trigger: { kind: 'interval', intervalMs: 6 * 60 * 60 * 1_000 },
      nextRunAt: '2026-12-19T14:00:00.000Z', lastRunAt: null, lastRunStatus: 'idle'
    }]
    expect(readCalendarSourceCadence(schedules as never)).toEqual({
      'macro-calendar-fed': {
        registration: 'registered', mode: 'interval', intervalSeconds: 21_600,
        nextRunAt: '2026-12-19T14:00:00.000Z', lastRunAt: null, running: false
      }
    })
  })
})

describe('设置客户端：与方法同 payload', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('格级开关与采集档走同一对方法与同一份 payload', async () => {
    const invoke = vi.fn(async (productId: string, method: string, payload: unknown) => {
      if (method === 'intelligenceSources.saveProfile') {
        return { profile: { sourceId: 'macro-calendar-fed', collectionPreset: 'frequent' } }
      }
      if (method === 'intelligence.readCellEnabled') return { 'macro-calendar:Fed 官方日程': true }
      return null
    })
    ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }
    const client = createCalendarSourcesSettingsClient()
    await client.writeCellEnabled('macro-calendar:Fed 官方日程', false)
    expect(invoke).toHaveBeenCalledWith(expect.any(String), 'intelligence.setCellEnabled',
      { cellId: 'macro-calendar:Fed 官方日程', enabled: false })
    expect(await client.readCellEnabled()).toEqual({ 'macro-calendar:Fed 官方日程': true })
    await client.saveProfile({ sourceId: 'macro-calendar-fed', collectionPreset: 'frequent' })
    expect(invoke).toHaveBeenCalledWith(expect.any(String), 'intelligenceSources.saveProfile',
      { sourceId: 'macro-calendar-fed', collectionPreset: 'frequent' })
  })

  it('日历提醒的读写与旧客户端同一对方法与 payload', async () => {
    const invoke = vi.fn(async (_productId: string, method: string, payload: unknown) => {
      if (method === 'intelligence.getCalendarReminderSettings') {
        return { enabled: true, leadMinutes: 60, importance: ['high'], landedFilter: 'surprise-only', landedCountries: { scope: 'us', codes: [] } }
      }
      if (method === 'intelligence.setCalendarReminderSettings') {
        return { state: 'saved', settings: { enabled: false, leadMinutes: 60, importance: ['high'], landedFilter: 'surprise-only', landedCountries: { scope: 'us', codes: [] } } }
      }
      return null
    })
    ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }
    const client = createCalendarReminderClient()
    expect(await client.read()).toMatchObject({ enabled: true, leadMinutes: 60 })
    const outcome = await client.write({ enabled: false })
    expect(outcome.state).toBe('saved')
    expect(invoke).toHaveBeenCalledWith(expect.any(String), 'intelligence.setCalendarReminderSettings', { enabled: false })
  })
})

describe('两个设置面渲染', () => {
  it('日历源项面：渲染九个源名与分组；切换开关发 setCellEnabled', async () => {
    const invoke = vi.fn(async (_productId: string, method: string) => {
      if (method === 'intelligenceSources.getSettingsView') {
        return { groups: [{ category: 'macro', providers: [{
          providerId: 'fed', displayName: '美联储', sources: calendarSourceModule.cells.map((cell) => ({
            sourceId: cell.sourceId, enabled: true, visibility: 'visible', collectionOwner: 'adapter', collection: 'provider'
          }))
        }] }], counts: { total: 9, enabled: 9, pending: 0, failed: 0 } }
      }
      if (method === 'intelligenceSources.listProfiles') {
        return calendarSourceModule.cells.map((cell) => ({
          sourceId: cell.sourceId, collectionPreset: 'balanced', scopePolicy: 'all', rawArchiveEnabled: false,
          retentionMode: 'standard', autoReplayAfterParserUpgrade: false, enabled: true
        }))
      }
      if (method === 'intelligence.readCellEnabled') return {}
      return null
    })
    ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root!.render(createElement(CalendarSourcesSettings)) })
    await flush()
    const text = host.textContent ?? ''
    expect(text).toContain(calendarSourceNames['zh-CN']['macro-calendar-fed'])
    expect(text).toContain(calendarSourceNames['zh-CN']['macro-calendar-0xrouter-economic-data'])
    expect(text).toContain('官方源')
    expect(text).toContain('聚合源')
    // [secret] ICS 行内动作在设置面里
    expect(text).toContain(resolveCalendarSettingsText('zh-CN', 'pages.intelligence.portal.calendar.manualImport.action'))
    expect(text).toContain(resolveCalendarSettingsText('zh-CN', 'pages.intelligence.portal.calendar.manualImport.title'))
    // 切换一格源项：写的是同一份 setCellEnabled payload。
    const toggle = host.querySelector('[role="switch"]') as HTMLElement | null
    expect(toggle).not.toBeNull()
    await act(async () => { toggle!.click() })
    await flush()
    expect(invoke).toHaveBeenCalledWith(expect.any(String), 'intelligence.setCellEnabled',
      { cellId: 'macro-calendar:Fed 官方日程', enabled: false })
  })

  it('日历提醒面：渲染提醒字段；开关写 setCalendarReminderSettings', async () => {
    const invoke = vi.fn(async (_productId: string, method: string) => {
      if (method === 'intelligence.getCalendarReminderSettings') {
        return { enabled: true, leadMinutes: 60, importance: ['high'], landedFilter: 'surprise-only', landedCountries: { scope: 'us', codes: [] } }
      }
      if (method === 'intelligence.setCalendarReminderSettings') {
        return { state: 'saved', settings: { enabled: false, leadMinutes: 60, importance: ['high'], landedFilter: 'surprise-only', landedCountries: { scope: 'us', codes: [] } } }
      }
      return null
    })
    ;(window as unknown as { platform: unknown }).platform = {
      products: { invoke },
      notifications: {
        getSurfaceSelection: async () => ({ key: 'calendar-events', available: ['channel', 'toast'], selection: { channel: true, toast: true }, conflict: false }),
        setSurfaceSelection: async () => ({ key: 'calendar-events', selection: { channel: true, toast: true } }),
        getDeliverySettings: async () => ({ toastEnabled: true })
      }
    }
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root!.render(createElement(CalendarReminderSettings)) })
    await flush()
    expect(host.textContent).toContain('发到哪些地方')
    expect(host.textContent).toContain('开始前')
    expect(host.textContent).toContain('发生后')
    expect(host.textContent).toContain('哪些国家的数据')
    const toggle = host.querySelector('[role="switch"]') as HTMLElement | null
    expect(toggle).not.toBeNull()
    await act(async () => { toggle!.click() })
    await flush()
    expect(invoke).toHaveBeenCalledWith(expect.any(String), 'intelligence.setCalendarReminderSettings', { enabled: false })
  })
})
