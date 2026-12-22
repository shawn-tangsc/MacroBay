import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'
import { DATA_SOURCES_IPC_METHODS } from '../../contracts/ipcMethods'
import type {
  IntelligenceTranslationSettings,
  SafeIntelligenceTranslationSettings,
  SafeTranslationJobSummary,
  SafeTranslationModuleStatus,
  SafeTranslationStatus,
  TranslateIntelligenceItemsJobInput
} from '../../schema/intelligenceTranslation'

export class IntelligenceTranslationClientError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IntelligenceTranslationClientError'
  }
}

function invoke<T>(method: string, payload?: unknown): Promise<T> {
  if (typeof window === 'undefined' || !window.platform?.products?.invoke) {
    throw new IntelligenceTranslationClientError('Product IPC bridge is unavailable.')
  }
  return invokeRegisteredMethod(method, payload).catch((error: unknown) => {
    throw new IntelligenceTranslationClientError(
      error instanceof Error ? error.message : 'Intelligence translation request failed.'
    )
  }) as Promise<T>
}

export const intelligenceTranslationClient = {
  getSettings() {
    return invoke<SafeIntelligenceTranslationSettings>(DATA_SOURCES_IPC_METHODS.translationGetSettings)
  },
  saveSettings(patch: Partial<IntelligenceTranslationSettings>) {
    return invoke<SafeIntelligenceTranslationSettings>(DATA_SOURCES_IPC_METHODS.translationSaveSettings, patch)
  },
  queueMissing(input: TranslateIntelligenceItemsJobInput) {
    return invoke<SafeTranslationJobSummary>(DATA_SOURCES_IPC_METHODS.translationQueueMissing, input)
  },
  retryFailed(input: TranslateIntelligenceItemsJobInput) {
    return invoke<SafeTranslationJobSummary>(DATA_SOURCES_IPC_METHODS.translationRetryFailed, input)
  },
  getStatus(input?: { itemIds?: string[]; clusterIds?: string[] }) {
    return invoke<Record<string, SafeTranslationStatus>>(DATA_SOURCES_IPC_METHODS.translationGetStatus, input ?? {})
  },
  getModuleStatus() {
    return invoke<SafeTranslationModuleStatus>(DATA_SOURCES_IPC_METHODS.translationGetModuleStatus)
  }
}
