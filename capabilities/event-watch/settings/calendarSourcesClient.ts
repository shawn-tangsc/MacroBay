import type {
  CalendarLandedFilter,
  CalendarReminderImportance,
  CalendarReminderLeadMinutes,
  CalendarReminderSettings,
  CalendarLandedCountrySelection
} from '@capabilities/event-watch/browser'
import { normalizeCalendarLandedCountries } from '@capabilities/event-watch/browser'
import type {
  IntelligenceSourceProfile,
  MacroEconomicCalendarUiClientPort,
  ManualBlsIcsImportResult,
  ManualBlsIcsInput,
  ManualBlsIcsPreview,
  SaveIntelligenceSourceProfileInput,
  SettingsView
} from '@capabilities/data-sources'
import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'
import { CALENDAR_REMINDER_IPC_METHODS } from '../contracts/eventWatchIpcMethodContracts'
import type { CalendarReminderClient, CalendarReminderSettingsView } from './calendarSettings/useCalendarReminderSettings'

/**
 * event-watch 设置面的**能力自有客户端**（2026-12-19 S1）：不写产品 id、不 import 产品。
 *
 * 只写方法 id；实际路由由平台 `invokeRegisteredMethod` 查生成的 `method → productId` 表。
 * 方法与收到的 payload 与旧产品客户端逐值相同（同一份 IPC 服务、同一份 shape）——
 * 「等价」不靠另开写口，靠打同一个口。
 */
const METHODS = Object.freeze({
  getCalendarReminderSettings: CALENDAR_REMINDER_IPC_METHODS.read,
  setCalendarReminderSettings: CALENDAR_REMINDER_IPC_METHODS.write,
  readCellEnabled: 'intelligence.readCellEnabled',
  setCellEnabled: 'intelligence.setCellEnabled',
  getSettingsView: 'intelligenceSources.getSettingsView',
  listProfiles: 'intelligenceSources.listProfiles',
  saveProfile: 'intelligenceSources.saveProfile',
  previewManualBlsIcs: 'intelligence.macro.economicCalendar.previewManualBlsIcs',
  importManualBlsIcs: 'intelligence.macro.economicCalendar.importManualBlsIcs'
} as const)

/** 日历源项配置这一面用到的读/写口（同一个形状给 `BusinessSettingsContent` 的 runtime 用）。 */
export type CalendarSourcesSettingsClient = Readonly<{
  readSettingsView: () => Promise<SettingsView>
  listProfiles: () => Promise<readonly IntelligenceSourceProfile[]>
  saveProfile: (input: SaveIntelligenceSourceProfileInput) => Promise<Readonly<{ profile: IntelligenceSourceProfile }>>
  readCellEnabled: () => Promise<Record<string, boolean>>
  writeCellEnabled: (cellId: string, enabled: boolean) => Promise<void>
}>

export function createCalendarSourcesSettingsClient(): CalendarSourcesSettingsClient {
  return {
    async readSettingsView() {
      return await invokeRegisteredMethod(METHODS.getSettingsView) as SettingsView
    },
    async listProfiles() {
      const raw = await invokeRegisteredMethod(METHODS.listProfiles)
      return Array.isArray(raw) ? raw as IntelligenceSourceProfile[] : []
    },
    async saveProfile(input) {
      const raw = await invokeRegisteredMethod(METHODS.saveProfile, input)
      if (raw === null || typeof raw !== 'object' || typeof (raw as { profile?: unknown }).profile !== 'object') {
        throw new Error('calendar source settings: unexpected save result')
      }
      return raw as Readonly<{ profile: IntelligenceSourceProfile }>
    },
    async readCellEnabled() {
      const raw = await invokeRegisteredMethod(METHODS.readCellEnabled)
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
      return Object.fromEntries(Object.entries(raw as Record<string, unknown>)
        .filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'))
    },
    async writeCellEnabled(cellId, enabled) {
      await invokeRegisteredMethod(METHODS.setCellEnabled, { cellId, enabled })
    }
  }
}

/** [secret] ICS 导入的动作客户端：payload 与旧产品客户端同一份 `{ body, truncated }`。 */
export function createCalendarIcsClient(): Pick<MacroEconomicCalendarUiClientPort, 'previewManualBlsIcs' | 'importManualBlsIcs'> {
  return {
    async previewManualBlsIcs(input: ManualBlsIcsInput): Promise<ManualBlsIcsPreview> {
      const raw = await invokeRegisteredMethod(METHODS.previewManualBlsIcs, input)
      if (raw === null || typeof raw !== 'object' || typeof (raw as { state?: unknown }).state !== 'string') {
        return { state: 'failed', failureCode: 'persistence-failed' }
      }
      return raw as ManualBlsIcsPreview
    },
    async importManualBlsIcs(input: ManualBlsIcsInput): Promise<ManualBlsIcsImportResult> {
      const raw = await invokeRegisteredMethod(METHODS.importManualBlsIcs, input)
      if (raw === null || typeof raw !== 'object' || typeof (raw as { state?: unknown }).state !== 'string') {
        return { state: 'failed', failureCode: 'persistence-failed' }
      }
      return raw as ManualBlsIcsImportResult
    }
  }
}

function toReminderView(value: unknown): CalendarReminderSettingsView {
  if (!value || typeof value !== 'object') throw new Error('calendar reminder settings: unexpected shape')
  const raw = value as Partial<CalendarReminderSettings>
  if (typeof raw.enabled !== 'boolean') throw new Error('calendar reminder settings: missing enabled')
  return {
    enabled: raw.enabled,
    leadMinutes: (raw.leadMinutes ?? 60) as CalendarReminderLeadMinutes,
    importance: (raw.importance ?? ['high']) as readonly CalendarReminderImportance[],
    landedFilter: (raw.landedFilter ?? 'surprise-only') as CalendarLandedFilter,
    landedCountries: normalizeCalendarLandedCountries(raw.landedCountries) as CalendarLandedCountrySelection
  }
}

/** 日历提醒设置：读/写方法与旧的 `intelligenceReminderClient` 完全一致（同一对 IPC 方法）。 */
export function createCalendarReminderClient(): CalendarReminderClient {
  return {
    async read() {
      return toReminderView(await invokeRegisteredMethod(METHODS.getCalendarReminderSettings))
    },
    async write(patch) {
      const raw = await invokeRegisteredMethod(METHODS.setCalendarReminderSettings, patch)
      if (!raw || typeof raw !== 'object') throw new Error('calendar reminder settings: unexpected write result')
      const record = raw as { state?: unknown; reason?: unknown; settings?: unknown }
      if (record.state === 'saved') return { state: 'saved', settings: toReminderView(record.settings) }
      if (record.reason === 'unreadable') return { state: 'not-saved', reason: 'unreadable' }
      return { state: 'not-saved', reason: 'write-failed', settings: toReminderView(record.settings) }
    }
  }
}
