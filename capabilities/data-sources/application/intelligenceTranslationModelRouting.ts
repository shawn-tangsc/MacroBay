import type { IntelligenceTranslationRecord, IntelligenceTranslationSettings } from '../schema/intelligenceTranslation'
import { resolveTranslationModel } from './intelligenceTranslationModel'

export type TranslationModelTarget = Readonly<{ providerId?: string; modelId?: string }>

type FailedModelResult = Readonly<{
  errorCode: string
  trace: Readonly<{ providerId?: string; modelId?: string }>
}>

/**
 * 翻译任务模型解析顺序（2026-12-25 修复）：
 * 翻译设置显式 providerId/modelId → 内容处理已配置模型 → 平台既有供应商 fallback（不传 provider/model）。
 */
export async function resolveTranslationModelForRun(
  settings: Pick<IntelligenceTranslationSettings, 'providerId' | 'modelId'>,
  getFallback: (() => Promise<TranslationModelTarget | undefined>) | undefined
): Promise<TranslationModelTarget> {
  const explicit = resolveTranslationModel({ settings })
  if (explicit.source === 'explicit') return { providerId: explicit.providerId, modelId: explicit.modelId }
  if (getFallback === undefined) return {}
  try {
    const fallback = await getFallback()
    const providerId = fallback?.providerId?.trim() ?? ''
    const modelId = fallback?.modelId?.trim() ?? ''
    return providerId && modelId ? { providerId, modelId } : {}
  } catch {
    // 读取内容处理模型失败时保持既有供应商 fallback，不挡翻译。
    return {}
  }
}

/** 失败记录写实际 providerId/modelId/errorCode（优先平台 trace 里的真实模型），并记内部告警日志。 */
export function translationFailedRecord(
  pending: IntelligenceTranslationRecord,
  modelResult: FailedModelResult,
  model: TranslationModelTarget,
  itemId: string
): IntelligenceTranslationRecord {
  const providerId = modelResult.trace.providerId ?? model.providerId
  const modelId = modelResult.trace.modelId ?? model.modelId
  console.warn(JSON.stringify({
    marker: 'MI_TRANSLATION_MODEL_FAILED',
    itemId,
    providerId: providerId ?? null,
    modelId: modelId ?? null,
    errorCode: modelResult.errorCode
  }))
  return {
    ...pending,
    status: 'failed',
    ...(providerId === undefined ? {} : { providerId }),
    ...(modelId === undefined ? {} : { modelId }),
    errorCode: modelResult.errorCode
  }
}
