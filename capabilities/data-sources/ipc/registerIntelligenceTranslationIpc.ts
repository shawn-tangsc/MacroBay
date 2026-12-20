import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { DATA_SOURCES_IPC_METHODS } from '../contracts/ipcMethods'
import type {
  IntelligenceTranslationSettings,
  SafeIntelligenceTranslationSettings,
  SafeTranslationJobSummary,
  SafeTranslationModuleStatus,
  SafeTranslationStatus,
  TranslateIntelligenceItemsJobInput
} from '../schema/intelligenceTranslation'

/** 翻译 IPC 只需要服务上的六个方法；具体服务由产品装配传入。 */
export type IntelligenceTranslationIpcService = Readonly<{
  getSettings: () => Promise<SafeIntelligenceTranslationSettings>
  saveSettings: (patch: Partial<IntelligenceTranslationSettings>) => Promise<SafeIntelligenceTranslationSettings>
  queueMissing: (input: TranslateIntelligenceItemsJobInput) => Promise<SafeTranslationJobSummary>
  retryFailed: (input: TranslateIntelligenceItemsJobInput) => Promise<SafeTranslationJobSummary>
  getStatus: (input: { itemIds?: string[]; clusterIds?: string[] }) => Promise<Record<string, SafeTranslationStatus>>
  getModuleStatus: () => Promise<SafeTranslationModuleStatus>
}>

export type IntelligenceTranslationIpcModule = Readonly<{
  translationService: IntelligenceTranslationIpcService
}>

export function registerIntelligenceTranslationIpc(
  productId: string,
  register: ProductIpcRegistrar,
  intelligenceModule: IntelligenceTranslationIpcModule
): void {
  const invoke = (method: string, payload?: unknown) => {
    const service = intelligenceModule.translationService
    switch (method) {
      case 'getSettings':
        return service.getSettings()
      case 'saveSettings':
        return service.saveSettings((payload ?? {}) as Partial<IntelligenceTranslationSettings>)
      case 'queueMissing':
        return service.queueMissing((payload ?? {}) as TranslateIntelligenceItemsJobInput)
      case 'retryFailed':
        return service.retryFailed((payload ?? {}) as TranslateIntelligenceItemsJobInput)
      case 'getStatus':
        return service.getStatus((payload ?? {}) as { itemIds?: string[]; clusterIds?: string[] })
      case 'getModuleStatus':
        return service.getModuleStatus()
      default:
        throw new Error(`Unknown intelligenceTranslation IPC method "${method}".`)
    }
  }

  register(productId, DATA_SOURCES_IPC_METHODS.translationGetSettings, async () => invoke('getSettings'))
  register(productId, DATA_SOURCES_IPC_METHODS.translationSaveSettings, async (payload) => invoke('saveSettings', payload))
  register(productId, DATA_SOURCES_IPC_METHODS.translationQueueMissing, async (payload) => invoke('queueMissing', payload))
  register(productId, DATA_SOURCES_IPC_METHODS.translationRetryFailed, async (payload) => invoke('retryFailed', payload))
  register(productId, DATA_SOURCES_IPC_METHODS.translationGetStatus, async (payload) => invoke('getStatus', payload))
  register(productId, DATA_SOURCES_IPC_METHODS.translationGetModuleStatus, async () => invoke('getModuleStatus'))
}
