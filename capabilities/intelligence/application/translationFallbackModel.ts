import type { NewsSentimentSettingsStore } from '../news-sentiment/newsSentimentSettingsStore'

/**
 * 通用翻译未显式绑定翻译模型时的 fallback 读口：读者在内容处理里配置的判定模型
 * （`intelligence-news-sentiment-settings.json` 的 providerId/modelId）。
 * 两者都非空才当作可用 fallback；否则返回 undefined，让平台沿用既有供应商 fallback。
 */
export function createTranslationFallbackModelReader(
  store: Pick<NewsSentimentSettingsStore, 'getSettings'>
): () => Promise<Readonly<{ providerId: string; modelId: string }> | undefined> {
  return async () => {
    const settings = await store.getSettings()
    const providerId = settings.providerId.trim()
    const modelId = settings.modelId.trim()
    return providerId && modelId ? { providerId, modelId } : undefined
  }
}
