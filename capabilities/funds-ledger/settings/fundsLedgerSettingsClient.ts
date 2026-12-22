import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import type {
  IntelligenceSourceProfile,
  SafeIntelligenceSourceDetailView,
  SaveIntelligenceSourceProfileInput,
  SettingsView
} from '@capabilities/data-sources'

/**
 * funds-ledger 设置面的读写入口（S3）。
 *
 * 包内只写方法 id、不写产品 id：实际路由由平台 `invokeRegisteredMethod` 查生成表
 * `products/generated/productServiceRoutes.ts` 完成（设计 §11.6.2）。
 * 方法名与搬前产品 client 用的一致——同一份数据、同一份写入 payload。
 */
export const FUNDS_LEDGER_SETTINGS_METHODS = Object.freeze({
  getSettingsView: 'intelligenceSources.getSettingsView',
  listProfiles: 'intelligenceSources.listProfiles',
  saveProfile: 'intelligenceSources.saveProfile',
  readCellEnabled: 'intelligence.readCellEnabled',
  setCellEnabled: 'intelligence.setCellEnabled',
  setCellSelection: 'intelligence.setCellSelection'
} as const)

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 产品运行时不在这里时，平台会 resolve 一个 `{ ok: false, error }`（不是异常）。
 * 它是「读不到」而不是值；在唯一传输口还原成失败，调用方才能走错误态。
 */
async function invoke<T>(method: string, payload?: unknown): Promise<T> {
  const result = await invokeRegisteredMethod(method, payload)
  if (isRecord(result) && result.ok === false) {
    const code = isRecord(result.error) && typeof result.error.code === 'string'
      ? result.error.code
      : 'method-failed'
    throw new Error(`funds-ledger settings method failed: ${method} (${code})`)
  }
  return result as T
}

function isSettingsView(value: unknown): value is SettingsView {
  return isRecord(value) && Array.isArray(value.groups)
}

export const fundsLedgerSettingsClient = Object.freeze({
  async getSettingsView(): Promise<SettingsView> {
    const raw = await invoke<unknown>(FUNDS_LEDGER_SETTINGS_METHODS.getSettingsView)
    if (!isSettingsView(raw)) throw new Error('funds-ledger settings: invalid SettingsView response')
    return raw
  },
  async listProfiles(): Promise<readonly IntelligenceSourceProfile[]> {
    const raw = await invoke<unknown>(FUNDS_LEDGER_SETTINGS_METHODS.listProfiles)
    if (!Array.isArray(raw)) throw new Error('funds-ledger settings: invalid profile list response')
    return raw as readonly IntelligenceSourceProfile[]
  },
  async saveProfile(input: SaveIntelligenceSourceProfileInput): Promise<SafeIntelligenceSourceDetailView> {
    const raw = await invoke<unknown>(FUNDS_LEDGER_SETTINGS_METHODS.saveProfile, input)
    if (!isRecord(raw) || !isRecord(raw.profile)) {
      throw new Error('funds-ledger settings: invalid saveProfile response')
    }
    return raw as unknown as SafeIntelligenceSourceDetailView
  },
  async readCellEnabled(): Promise<Record<string, boolean>> {
    const raw = await invoke<unknown>(FUNDS_LEDGER_SETTINGS_METHODS.readCellEnabled)
    if (!isRecord(raw)) throw new Error('funds-ledger settings: invalid cell-enabled response')
    const cells: Record<string, boolean> = {}
    for (const [cellId, value] of Object.entries(raw)) {
      if (typeof value === 'boolean') cells[cellId] = value
    }
    return cells
  },
  async setCellEnabled(cellId: string, enabled: boolean): Promise<void> {
    await invoke<unknown>(FUNDS_LEDGER_SETTINGS_METHODS.setCellEnabled, { cellId, enabled })
  },
  async setCellSelection(cellId: string, sourceId: string): Promise<void> {
    await invoke<unknown>(FUNDS_LEDGER_SETTINGS_METHODS.setCellSelection, { cellId, sourceId })
  }
})
