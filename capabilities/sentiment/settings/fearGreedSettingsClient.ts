import type { JobScheduleView } from '@platform/jobs'

import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import type {
  IntelligenceSourceProfile, SafeIntelligenceSourceDetailView, SaveIntelligenceSourceProfileInput, SettingsView
} from '@capabilities/data-sources'

import { SENTIMENT_SETTINGS_METHODS } from '../contracts/settingsMethods'

/**
 * fear-greed 两格设置面的读写端口。
 *
 * 读/写都走平台已登记的产品服务路由（`invokeRegisteredMethod`），不写产品 id、不加 IPC 通道；
 * 排期读平台的 jobs 投影（`window.platform.jobs.listSchedules`）。
 */
export type FearGreedSettingsPort = Readonly<{
  readCellEnabled: () => Promise<Record<string, boolean>>
  writeCellEnabled: (cellId: string, enabled: boolean) => Promise<void>
  writeCellSelection: (cellId: string, sourceId: string) => Promise<void>
  listProfiles: () => Promise<IntelligenceSourceProfile[]>
  getSettingsView: () => Promise<SettingsView>
  saveProfile: (input: SaveIntelligenceSourceProfileInput) => Promise<SafeIntelligenceSourceDetailView>
  listSchedules: () => Promise<readonly JobScheduleView[]>
}>

type JobsBridge = Readonly<{ listSchedules?: () => Promise<readonly JobScheduleView[]> }>

function readSchedules(): Promise<readonly JobScheduleView[]> {
  const bridge = (globalThis as { window?: { platform?: { jobs?: JobsBridge } } }).window?.platform?.jobs
  if (bridge === undefined || typeof bridge.listSchedules !== 'function') {
    return Promise.reject(new Error('Jobs bridge is unavailable.'))
  }
  return bridge.listSchedules()
}

export const fearGreedSettingsClient: FearGreedSettingsPort = {
  readCellEnabled: () =>
    invokeRegisteredMethod(SENTIMENT_SETTINGS_METHODS.readCellEnabled) as Promise<Record<string, boolean>>,
  writeCellEnabled: async (cellId, enabled) => {
    await invokeRegisteredMethod(SENTIMENT_SETTINGS_METHODS.setCellEnabled, { cellId, enabled })
  },
  writeCellSelection: async (cellId, sourceId) => {
    await invokeRegisteredMethod(SENTIMENT_SETTINGS_METHODS.setCellSelection, { cellId, sourceId })
  },
  listProfiles: () =>
    invokeRegisteredMethod(SENTIMENT_SETTINGS_METHODS.listProfiles) as Promise<IntelligenceSourceProfile[]>,
  getSettingsView: () =>
    invokeRegisteredMethod(SENTIMENT_SETTINGS_METHODS.getSettingsView) as Promise<SettingsView>,
  saveProfile: (input) =>
    invokeRegisteredMethod(SENTIMENT_SETTINGS_METHODS.saveProfile, input) as Promise<SafeIntelligenceSourceDetailView>,
  listSchedules: readSchedules
}
