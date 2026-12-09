import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type { ProviderState } from '@platform/ai/providers/modelProviderTypes'
import type { ModelDefaultsSettings } from '@platform/settings/schema/appSettings'

import type { NewsSentimentSettings } from '../schema/newsSentiment'
import { resolveNewsSentimentModel } from './newsSentimentSettings'

/**
 * 封闭字段打分走**本地评分模型**（用户 2026-12-09：事件类/重要性/受众不该占申猴）。
 *
 * 这里复用评分链的同一个模型解析（`resolveNewsSentimentModel`）与同一条平台纯文本口
 * （`invokeText`），不新建第二套 provider/客户端；模型不可用就返回具名码，调用方把字段留缺席。
 */
export type NewsSentimentLocalTextInvoke = (request: Readonly<{
  taskId: string
  providerId?: string
  modelId?: string
  messages: StructuredModelMessage[]
  timeoutMs?: number
}>) => Promise<Readonly<{ ok: true; text: string }> | Readonly<{ ok: false; errorCode: string }>>

export type NewsSentimentLocalAsk = (messages: readonly StructuredModelMessage[]) =>
  Promise<Readonly<{ ok: true; text: string }> | Readonly<{ ok: false; code: string }>>

export function createNewsSentimentLocalAsk(deps: Readonly<{
  getSettings: () => Promise<NewsSentimentSettings>
  getProviderState?: () => Promise<ProviderState>
  getModelDefaults?: () => Promise<ModelDefaultsSettings>
  invokeText?: NewsSentimentLocalTextInvoke
  now?: () => string
}>): NewsSentimentLocalAsk {
  return async (messages) => {
    const settings = await deps.getSettings()
    if (!settings.modelScoringEnabled) return { ok: false, code: 'model-off' }
    if (deps.invokeText === undefined) return { ok: false, code: 'model-unavailable' }
    const [providerState, modelDefaults] = await Promise.all([
      deps.getProviderState?.().catch(() => undefined) ?? Promise.resolve(undefined),
      deps.getModelDefaults?.().catch(() => undefined) ?? Promise.resolve(undefined)
    ])
    const model = resolveNewsSentimentModel({
      settings,
      modelDefaults: modelDefaults ?? null,
      providers: providerState?.providers ?? []
    })
    if (model.providerId === undefined || model.modelId === undefined) {
      return { ok: false, code: 'model-unavailable' }
    }
    try {
      const result = await deps.invokeText({
        taskId: `hot-topics:local:${deps.now?.() ?? new Date().toISOString()}`,
        providerId: model.providerId,
        modelId: model.modelId,
        messages: [...messages],
        timeoutMs: 30_000
      })
      return result.ok ? { ok: true, text: result.text } : { ok: false, code: result.errorCode }
    } catch {
      return { ok: false, code: 'model-unavailable' }
    }
  }
}
