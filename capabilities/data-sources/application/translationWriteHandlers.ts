import type { ToolCallContext } from '@platform/ai/product-tools/capabilityTypes'
import { computeTranslationRevision } from '@platform/ai/product-tools/configurationRevision'
import {
  runAuditedWrite,
  type WriteAuditDeps,
  type WriteSnapshot
} from '@platform/ai/product-tools/writeAudit'

import type {
  IntelligenceTranslationSettings,
  TranslateIntelligenceItemsJobInput
} from '../schema/intelligenceTranslation'
import type { IntelligenceTranslationService } from './intelligenceTranslationService'

const TRANSLATION_CAPABILITY = { id: 'configure_translation', domain: 'translation' } as const

type TranslationAction = 'save-settings' | 'queue-missing' | 'retry-failed'

type TranslationFilters = {
  timeRange?: '24h' | '7d' | '30d' | 'all'
  sourceIds?: string[]
  sourceGroup?: string
  scope?: string
  symbol?: string
  limit?: number
}

type TranslationInput = {
  action: TranslationAction
  autoTranslateEnabled?: boolean
  targetLocale?: 'follow-app' | 'zh-CN' | 'en-US'
  providerId?: string
  modelId?: string
  translateTitle?: boolean
  translateSummary?: boolean
  translateEvidenceExcerpt?: boolean
  itemIds?: string[]
  clusterIds?: string[]
  filters?: TranslationFilters
}

/** 翻译写 handler 的注入面：翻译服务 + 平台审计端口（写点的 openChangeLog 由装配给）。 */
export type TranslationWriteHandlerDeps = Readonly<{
  translationService: Pick<
    IntelligenceTranslationService,
    'getSettings' | 'saveSettings' | 'queueMissing' | 'retryFailed'
  >
  audit: WriteAuditDeps
}>

/** Translation settings as the agent may see them; no provider secret lives here. */
async function readTranslationSnapshot(
  deps: TranslationWriteHandlerDeps
): Promise<WriteSnapshot> {
  const settings = await deps.translationService.getSettings()
  return {
    revision: computeTranslationRevision(settings),
    value: {
      autoTranslateEnabled: settings.autoTranslateEnabled === true,
      targetLocale: settings.targetLocale,
      providerId: settings.providerId ?? null,
      modelId: settings.modelId ?? null,
      translateTitle: settings.translateTitle === true,
      translateSummary: settings.translateSummary === true,
      translateEvidenceExcerpt: settings.translateEvidenceExcerpt === true
    }
  }
}

export async function handleConfigureTranslation(
  input: unknown,
  deps: TranslationWriteHandlerDeps,
  context: ToolCallContext
): Promise<unknown> {
  const value = input as TranslationInput
  const translationService = deps.translationService

  if (value.action === 'save-settings') {
    const patch = settingsPatch(value)
    return runAuditedWrite({
      deps: deps.audit,
      context,
      capability: TRANSLATION_CAPABILITY,
      action: value.action,
      read: () => readTranslationSnapshot(deps),
      execute: async () => {
        await translationService.saveSettings(patch)
        return { state: 'saved' }
      }
    })
  }

  const selection = itemSelection(value)
  return runAuditedWrite({
    deps: deps.audit,
    context,
    capability: TRANSLATION_CAPABILITY,
    action: value.action,
    // Queueing and retrying spend work; they do not edit the translation settings.
    changesConfiguration: false,
    read: () => readTranslationSnapshot(deps),
    execute: async () => {
      if (value.action === 'queue-missing') {
        // A manual selection is what the reader asked for; settings changes and new items have
        // their own reasons and must not be conflated with this one.
        const result = await translationService.queueMissing({
          ...selection,
          reason: 'manual-selection'
        })
        return { state: 'queued', ...result }
      }
      // `retryFailed` stamps `reason: 'retry-failed'` itself; the caller selects items only.
      const result = await translationService.retryFailed(
        selection as TranslateIntelligenceItemsJobInput
      )
      return { state: 'queued', ...result }
    }
  })
}

function settingsPatch(
  value: TranslationInput
): Partial<IntelligenceTranslationSettings> {
  const patch: Partial<IntelligenceTranslationSettings> = {}
  if (typeof value.autoTranslateEnabled === 'boolean') patch.autoTranslateEnabled = value.autoTranslateEnabled
  if (value.targetLocale !== undefined) patch.targetLocale = value.targetLocale
  if (value.providerId !== undefined) patch.providerId = value.providerId
  if (value.modelId !== undefined) patch.modelId = value.modelId
  if (typeof value.translateTitle === 'boolean') patch.translateTitle = value.translateTitle
  if (typeof value.translateSummary === 'boolean') patch.translateSummary = value.translateSummary
  if (typeof value.translateEvidenceExcerpt === 'boolean') {
    patch.translateEvidenceExcerpt = value.translateEvidenceExcerpt
  }
  return patch
}

function itemSelection(value: TranslationInput): {
  itemIds?: string[]
  clusterIds?: string[]
  filters?: TranslationFilters
  targetLocale?: 'zh-CN' | 'en-US'
} {
  return {
    ...(value.itemIds ? { itemIds: [...value.itemIds] } : {}),
    ...(value.clusterIds ? { clusterIds: [...value.clusterIds] } : {}),
    ...(value.filters ? { filters: { ...value.filters } } : {}),
    ...(value.targetLocale && value.targetLocale !== 'follow-app'
      ? { targetLocale: value.targetLocale }
      : {})
  }
}
