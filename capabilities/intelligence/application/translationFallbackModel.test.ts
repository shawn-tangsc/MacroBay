import { describe, expect, it } from 'vitest'

import { createTranslationFallbackModelReader } from './translationFallbackModel'

function storeWith(providerId: string, modelId: string) {
  return {
    getSettings: async () => ({
      modelScoringEnabled: true,
      providerId,
      modelId,
      updatedAt: '2026-12-25T00:00:00.000Z'
    })
  } as never
}

describe('通用翻译的内容处理模型 fallback 读口', () => {
  it('读内容处理里已配置的 provider/model（ollama / default_model）', async () => {
    const read = createTranslationFallbackModelReader(storeWith('ollama', 'default_model'))
    await expect(read()).resolves.toEqual({ providerId: 'ollama', modelId: 'default_model' })
  })

  it('provider/model 任一为空时不算可用 fallback（交还平台既有 fallback）', async () => {
    await expect(createTranslationFallbackModelReader(storeWith('ollama', ''))()).resolves.toBeUndefined()
    await expect(createTranslationFallbackModelReader(storeWith('', 'default_model'))()).resolves.toBeUndefined()
  })
})
