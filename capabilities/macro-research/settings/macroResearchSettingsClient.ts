import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'
import type { JobScheduleView } from '@platform/jobs'

import type {
  IntelligenceSourceProfile,
  SafeIntelligenceSourceDetailView,
  SaveIntelligenceSourceProfileInput,
  SettingsView
} from '@capabilities/data-sources'

/**
 * macro-research 设置面的读写口（S7）：只写方法 id，不写产品 id。
 *
 * 路由由平台 `invokeRegisteredMethod` 查生成的 `productServiceRoutes`；方法与产品现有设置页
 * 完全同一套（核心指标「指标×源」偏好、格级启停、源项 profile、设置视图）。
 * 未登记/桥缺失一律 reject，不退回默认值（与旧设置页同一套失败语义）。
 */
export const MACRO_RESEARCH_SETTINGS_METHODS = Object.freeze({
  readCoreIndicatorPrefs: 'intelligence.coreIndicatorSources.read',
  setCoreIndicatorPref: 'intelligence.coreIndicatorSources.set',
  readCellEnabled: 'intelligence.readCellEnabled',
  setCellEnabled: 'intelligence.setCellEnabled',
  setCellSelection: 'intelligence.setCellSelection',
  getSettingsView: 'intelligenceSources.getSettingsView',
  listProfiles: 'intelligenceSources.listProfiles',
  saveProfile: 'intelligenceSources.saveProfile'
} as const)

function unwrap<T>(value: unknown): T {
  if (value !== null && typeof value === 'object' && (value as { ok?: unknown }).ok === false) {
    throw new Error('macro-research-settings-request-unavailable')
  }
  return value as T
}

export const macroResearchSettingsClient = Object.freeze({
  async readCoreIndicatorPrefs(): Promise<Record<string, boolean>> {
    return unwrap<Record<string, boolean>>(
      await invokeRegisteredMethod(MACRO_RESEARCH_SETTINGS_METHODS.readCoreIndicatorPrefs)
    )
  },
  async setCoreIndicatorPref(preferenceKey: string, enabled: boolean): Promise<void> {
    unwrap<void>(await invokeRegisteredMethod(
      MACRO_RESEARCH_SETTINGS_METHODS.setCoreIndicatorPref, { preferenceKey, enabled }))
  },
  async readCellEnabled(): Promise<Record<string, boolean>> {
    return unwrap<Record<string, boolean>>(
      await invokeRegisteredMethod(MACRO_RESEARCH_SETTINGS_METHODS.readCellEnabled)
    )
  },
  async setCellEnabled(cellId: string, enabled: boolean): Promise<void> {
    unwrap<void>(await invokeRegisteredMethod(MACRO_RESEARCH_SETTINGS_METHODS.setCellEnabled, { cellId, enabled }))
  },
  async setCellSelection(cellId: string, sourceId: string | null): Promise<void> {
    unwrap<void>(await invokeRegisteredMethod(MACRO_RESEARCH_SETTINGS_METHODS.setCellSelection, { cellId, sourceId }))
  },
  async getSettingsView(): Promise<SettingsView> {
    return unwrap<SettingsView>(await invokeRegisteredMethod(MACRO_RESEARCH_SETTINGS_METHODS.getSettingsView))
  },
  async listProfiles(): Promise<readonly IntelligenceSourceProfile[]> {
    return unwrap<readonly IntelligenceSourceProfile[]>(
      await invokeRegisteredMethod(MACRO_RESEARCH_SETTINGS_METHODS.listProfiles))
  },
  async saveProfile(input: SaveIntelligenceSourceProfileInput): Promise<SafeIntelligenceSourceDetailView> {
    return unwrap<SafeIntelligenceSourceDetailView>(
      await invokeRegisteredMethod(MACRO_RESEARCH_SETTINGS_METHODS.saveProfile, input))
  }
})

type JobsBridge = Readonly<{ listSchedules?: () => Promise<readonly JobScheduleView[]> }>

/** 采集排期只读投影（平台 jobs 桥，与旧设置页 `useSourceCadence` 同源）。 */
export async function listJobSchedules(): Promise<readonly JobScheduleView[]> {
  const scope = globalThis as { window?: { platform?: { jobs?: JobsBridge } } }
  const bridge = scope.window?.platform?.jobs
  if (bridge === undefined || typeof bridge.listSchedules !== 'function') {
    throw new Error('jobs-bridge-unavailable')
  }
  return await bridge.listSchedules()
}

/**
 * 从排期表里认出通用采集作业的前缀（`<prefix>.collect:`）：不写死产品 id，
 * 只按已知源项 id 的完整后缀（`:<sourceId>`）反推；认不到返回空串，调用方按「没有排期」处理。
 */
export function macroResearchCollectPrefix(
  schedules: readonly JobScheduleView[],
  sourceIds: readonly string[]
): string {
  for (const schedule of schedules) {
    for (const sourceId of sourceIds) {
      if (schedule.id.endsWith(`:${sourceId}`)) {
        return schedule.id.slice(0, schedule.id.length - sourceId.length)
      }
    }
  }
  return ''
}
