import type { IntelligenceTranslationSettings } from '../schema/intelligenceTranslation'

/**
 * 翻译任务用哪个模型——**唯一解析器**。
 *
 * 规则：只认显式绑定；未绑定返回 fallback（平台没有默认翻译模型，沿用既有 fallback 行为）。
 */
export type IntelligenceTranslationModelSource = 'explicit' | 'fallback'

export type IntelligenceTranslationModelResolution = {
  source: IntelligenceTranslationModelSource
  /** 实际要发给模型服务的引用；`fallback` 时为空，走平台既有供应商默认。 */
  providerId?: string
  modelId?: string
}

export function isTranslationChatModel(model: { capabilities: { chat?: boolean } }): boolean {
  return model.capabilities.chat === true
}

export function resolveTranslationModel(input: {
  settings: Pick<IntelligenceTranslationSettings, 'providerId' | 'modelId'>
}): IntelligenceTranslationModelResolution {
  const providerId = input.settings.providerId?.trim() ?? ''
  const modelId = input.settings.modelId?.trim() ?? ''
  if (providerId && modelId) return { source: 'explicit', providerId, modelId }
  return { source: 'fallback' }
}
