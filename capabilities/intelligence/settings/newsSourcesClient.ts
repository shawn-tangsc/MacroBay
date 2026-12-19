import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'
import type {
  IntelligenceSourceProfile,
  SaveIntelligenceSourceProfileInput,
  SettingsView
} from '@capabilities/data-sources'

/**
 * intelligence 设置面（舆情源项配置）的能力自有客户端（2026-12-19 S2）：不写产品 id、不 import 产品。
 *
 * 只写方法 id，路由由平台 `invokeRegisteredMethod` 查生成的 `method → productId` 表；
 * 与旧产品客户端打同一个 IPC 服务、同一份 payload（`intelligence.readCellEnabled` /
 * `intelligence.setCellEnabled` 与 `intelligenceSources.getSettingsView` / `listProfiles` / `saveProfile`）。
 */
const METHODS = Object.freeze({
  getSettingsView: 'intelligenceSources.getSettingsView',
  listProfiles: 'intelligenceSources.listProfiles',
  saveProfile: 'intelligenceSources.saveProfile',
  readCellEnabled: 'intelligence.readCellEnabled',
  setCellEnabled: 'intelligence.setCellEnabled'
} as const)

export type NewsSourcesSettingsClient = Readonly<{
  readSettingsView: () => Promise<SettingsView>
  listProfiles: () => Promise<readonly IntelligenceSourceProfile[]>
  saveProfile: (input: SaveIntelligenceSourceProfileInput) => Promise<Readonly<{ profile: IntelligenceSourceProfile }>>
  readCellEnabled: () => Promise<Record<string, boolean>>
  writeCellEnabled: (cellId: string, enabled: boolean) => Promise<void>
}>

export function createNewsSourcesSettingsClient(): NewsSourcesSettingsClient {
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
        throw new Error('news sentiment source settings: unexpected save result')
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
