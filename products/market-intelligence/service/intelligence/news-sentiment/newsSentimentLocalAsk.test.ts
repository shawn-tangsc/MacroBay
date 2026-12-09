import { describe, expect, it, vi } from 'vitest'

import { createNewsSentimentLocalAsk } from './newsSentimentLocalAsk'

const settings = {
  modelScoringEnabled: true,
  providerId: 'ollama',
  modelId: 'default_model',
  updatedAt: '2026-12-09T00:00:00.000Z'
}

describe('热点分类的本地文本口', () => {
  it('用舆情评分同一份模型解析，把 provider/model 交给平台 invokeText', async () => {
    const invokeText = vi.fn(async () => ({ ok: true as const, text: 'etf-flow' }))
    const ask = createNewsSentimentLocalAsk({
      getSettings: async () => settings,
      invokeText,
      now: () => '2026-12-09T00:00:00.000Z'
    })
    await expect(ask([{ role: 'user', content: 'q' }])).resolves.toEqual({ ok: true, text: 'etf-flow' })
    expect(invokeText).toHaveBeenCalledWith(expect.objectContaining({
      providerId: 'ollama',
      modelId: 'default_model',
      timeoutMs: 30_000
    }))
  })

  it('评分模型关闭/解析不出/没有文本口都回具名码，不发调用', async () => {
    const invokeText = vi.fn()
    const off = createNewsSentimentLocalAsk({ getSettings: async () => ({ ...settings, modelScoringEnabled: false }), invokeText })
    await expect(off([{ role: 'user', content: 'q' }])).resolves.toEqual({ ok: false, code: 'model-off' })
    const unbound = createNewsSentimentLocalAsk({ getSettings: async () => ({ ...settings, providerId: '', modelId: '' }), invokeText })
    await expect(unbound([{ role: 'user', content: 'q' }])).resolves.toEqual({ ok: false, code: 'model-unavailable' })
    expect(invokeText).not.toHaveBeenCalled()
  })
})
