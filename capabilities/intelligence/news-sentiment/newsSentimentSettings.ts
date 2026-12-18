import type {
  NewsSentimentModelResolution,
  NewsSentimentSettings
} from '../schema/newsSentiment'

export const NEWS_SENTIMENT_SETTINGS_ERROR_CODES = Object.freeze({
  halfBoundModel: 'news-sentiment-model-half-bound',
  invalidSettings: 'news-sentiment-settings-invalid'
})

export function createDefaultNewsSentimentSettings(now = new Date().toISOString()): NewsSentimentSettings {
  return {
    modelScoringEnabled: true,
    providerId: '',
    modelId: '',
    updatedAt: now
  }
}

/** 读盘容错：缺字段按默认，非法时间回退到 now；不因一个坏字段丢掉整个设置。 */
export function normalizeNewsSentimentSettings(
  input: Partial<NewsSentimentSettings> | undefined,
  now = new Date().toISOString()
): NewsSentimentSettings {
  return {
    modelScoringEnabled: input?.modelScoringEnabled !== false,
    providerId: typeof input?.providerId === 'string' ? input.providerId.trim() : '',
    modelId: typeof input?.modelId === 'string' ? input.modelId.trim() : '',
    updatedAt: typeof input?.updatedAt === 'string' && input.updatedAt.trim() ? input.updatedAt : now
  }
}

export function applyNewsSentimentSettingsPatch(
  current: NewsSentimentSettings,
  patch: Partial<NewsSentimentSettings>,
  now = new Date().toISOString()
): NewsSentimentSettings {
  const providerId = patch.providerId !== undefined ? patch.providerId.trim() : current.providerId
  const modelId = patch.modelId !== undefined ? patch.modelId.trim() : current.modelId
  const touchesModel = patch.providerId !== undefined || patch.modelId !== undefined
  const hasProvider = providerId.length > 0
  const hasModel = modelId.length > 0

  if (touchesModel && hasProvider !== hasModel) {
    throw new Error(NEWS_SENTIMENT_SETTINGS_ERROR_CODES.halfBoundModel)
  }

  return {
    modelScoringEnabled: patch.modelScoringEnabled ?? current.modelScoringEnabled,
    providerId: hasProvider ? providerId : '',
    modelId: hasModel ? modelId : '',
    updatedAt: now
  }
}

/**
 * 舆情用哪个模型——唯一解析器。
 *
 * 舆情打分现在交给申猴 agent；这里只认读者在产品设置里的显式绑定，未配置时返回 unavailable
 * （不再回退平台快速模型；本地标题翻译走翻译模型默认值，不依赖这个解析）。
 */
export function resolveNewsSentimentModel(input: {
  settings: Pick<NewsSentimentSettings, 'providerId' | 'modelId'>
}): NewsSentimentModelResolution {
  const providerId = input.settings.providerId.trim()
  const modelId = input.settings.modelId.trim()
  if (providerId && modelId) return { source: 'explicit', providerId, modelId }
  return { source: 'unavailable' }
}
