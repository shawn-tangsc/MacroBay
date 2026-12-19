import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'
import type { JobScheduleView } from '@platform/jobs'

import type {
  IntelligenceSourceProfile,
  SafeIntelligenceSourceDetailView,
  SaveIntelligenceSourceProfileInput
} from '@capabilities/data-sources'

import { MARKET_WATCH_SETTINGS_SOURCE_IDS } from './marketWatchSettingsModel'

/**
 * derivatives 设置的读写口（S4）：只写方法 id，不写产品 id。
 *
 * 路由由平台 `invokeRegisteredMethod` 查生成的 `productServiceRoutes`；方法与产品现有
 * 设置页完全同一套（格级启停、源项 profile、设置视图）。未登记/桥缺失一律 reject，
 * 不退回默认值（与旧设置页同一套失败语义）。
 */
export const MARKET_WATCH_SETTINGS_METHODS = Object.freeze({
  readCellEnabled: 'intelligence.readCellEnabled',
  setCellEnabled: 'intelligence.setCellEnabled',
  setCellSelection: 'intelligence.setCellSelection',
  getSettingsView: 'intelligenceSources.getSettingsView',
  listProfiles: 'intelligenceSources.listProfiles',
  saveProfile: 'intelligenceSources.saveProfile'
} as const)

/** 本屏只读的设置视图切片（与 `SettingsView` 的结构子集一致；不整包搬类型）。 */
export type MarketWatchSettingsSourceView = Readonly<{
  sourceId: string
  enabled: boolean
  collection?: string
  collectionOwner?: 'adapter' | 'product'
  visibility?: string
  unavailable?: unknown
}>

export type MarketWatchSettingsView = Readonly<{
  groups: readonly Readonly<{
    providers: readonly Readonly<{
      displayName?: string
      sources: readonly MarketWatchSettingsSourceView[]
    }>[]
  }>[]
}>

type ProductInvokeResult = { ok?: unknown } | null | undefined

function unwrap<T>(value: ProductInvokeResult): T {
  if (value !== null && typeof value === 'object' && (value as { ok?: unknown }).ok === false) {
    throw new Error('market-watch-settings-request-unavailable')
  }
  return value as T
}

export const marketWatchSettingsClient = Object.freeze({
  async readCellEnabled(): Promise<Record<string, boolean>> {
    return unwrap<Record<string, boolean>>(
      await invokeRegisteredMethod(MARKET_WATCH_SETTINGS_METHODS.readCellEnabled) as ProductInvokeResult
    )
  },
  async setCellEnabled(cellId: string, enabled: boolean): Promise<void> {
    unwrap<void>(
      await invokeRegisteredMethod(MARKET_WATCH_SETTINGS_METHODS.setCellEnabled, { cellId, enabled }) as ProductInvokeResult
    )
  },
  async setCellSelection(cellId: string, sourceId: string | null): Promise<void> {
    unwrap<void>(
      await invokeRegisteredMethod(MARKET_WATCH_SETTINGS_METHODS.setCellSelection, { cellId, sourceId }) as ProductInvokeResult
    )
  },
  async getSettingsView(): Promise<MarketWatchSettingsView> {
    return unwrap<MarketWatchSettingsView>(
      await invokeRegisteredMethod(MARKET_WATCH_SETTINGS_METHODS.getSettingsView) as ProductInvokeResult
    )
  },
  async listProfiles(): Promise<IntelligenceSourceProfile[]> {
    return unwrap<IntelligenceSourceProfile[]>(
      await invokeRegisteredMethod(MARKET_WATCH_SETTINGS_METHODS.listProfiles) as ProductInvokeResult
    )
  },
  async saveProfile(input: SaveIntelligenceSourceProfileInput): Promise<SafeIntelligenceSourceDetailView> {
    return unwrap<SafeIntelligenceSourceDetailView>(
      await invokeRegisteredMethod(MARKET_WATCH_SETTINGS_METHODS.saveProfile, input) as ProductInvokeResult
    )
  }
})

type JobsBridge = Readonly<{ listSchedules?: () => Promise<readonly JobScheduleView[]> }>

/**
 * 采集排期只读投影（平台 jobs 桥，与旧设置页 `useSourceCadence` 同源）。
 * 桥缺失或调用失败由调用方按「这次读不到」表示，不把排期画成空。
 */
export async function listJobSchedules(): Promise<readonly JobScheduleView[]> {
  const scope = globalThis as { window?: { platform?: { jobs?: JobsBridge } } }
  const bridge = scope.window?.platform?.jobs
  if (bridge === undefined || typeof bridge.listSchedules !== 'function') {
    throw new Error('jobs-bridge-unavailable')
  }
  return await bridge.listSchedules()
}

/**
 * 从排期表里认出通用采集作业的前缀（`<product prefix>.collect:`）。
 *
 * 不写死产品 id：只按本包源项 id 的完整后缀（`:<sourceId>`）反推前缀；认出不到时返回空串，
 * 由调用方把这一批排期按「没有」处理（对这三个源来说与原前缀下同样为空）。
 */
export function derivativesCollectPrefix(schedules: readonly JobScheduleView[]): string {
  for (const schedule of schedules) {
    for (const sourceId of MARKET_WATCH_SETTINGS_SOURCE_IDS) {
      if (schedule.id.endsWith(`:${sourceId}`)) {
        return schedule.id.slice(0, schedule.id.length - sourceId.length)
      }
    }
  }
  return ''
}
