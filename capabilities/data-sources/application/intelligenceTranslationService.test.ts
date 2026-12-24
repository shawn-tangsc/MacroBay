import { describe, expect, it, vi } from 'vitest'

import { createDefaultTranslationSettings } from './intelligenceTranslationHelpers'
import { createIntelligenceTranslationService } from './intelligenceTranslationService'
import { createInMemoryIntelligenceTranslationStorage } from '../store/intelligenceTranslationStorage'

type InvokeResult =
  | { ok: true; output: { title: string }; providerId: string; modelId: string; trace: { taskId: string; providerId: string; modelId: string; durationMs: number } }
  | { ok: false; errorCode: string; trace: { taskId: string; providerId?: string; modelId?: string; durationMs: number; errorCode: string } }

function harness(options: Readonly<{
  explicit?: Readonly<{ providerId?: string; modelId?: string }>
  fallback?: Readonly<{ providerId?: string; modelId?: string }>
  fail?: boolean
}> = {}) {
  const storage = createInMemoryIntelligenceTranslationStorage('zh-CN')
  if (options.explicit !== undefined) {
    void storage.writeSettings({ ...createDefaultTranslationSettings('zh-CN'), ...options.explicit, updatedAt: '2026-12-25T00:00:00.000Z' })
  }
  const invoke = vi.fn(async (request: { taskId: string; providerId?: string; modelId?: string }): Promise<InvokeResult> => {
    if (options.fail === true) {
      return {
        ok: false,
        errorCode: 'provider-error',
        trace: {
          taskId: request.taskId,
          ...(request.providerId === undefined ? {} : { providerId: request.providerId }),
          ...(request.modelId === undefined ? {} : { modelId: request.modelId }),
          durationMs: 1,
          errorCode: 'provider-error'
        }
      }
    }
    return {
      ok: true,
      output: { title: '中文标题' },
      providerId: request.providerId ?? 'fallback-provider',
      modelId: request.modelId ?? 'fallback-model',
      trace: {
        taskId: request.taskId,
        providerId: request.providerId ?? 'fallback-provider',
        modelId: request.modelId ?? 'fallback-model',
        durationMs: 1
      }
    }
  })
  const service = createIntelligenceTranslationService({
    productId: 'test-product',
    storage,
    pipeline: {
      listItems: () => [{
        itemId: 'item-1',
        sourceId: 'test-source',
        title: 'Hello world',
        publishedAt: '2026-12-25T00:00:00.000Z'
      }],
      listClusters: () => [],
      listRevisions: () => []
    },
    jobRuntime: {} as never,
    structuredModelInvocation: { invoke } as never,
    getAppLanguage: async () => 'zh-CN',
    getSourceDefinition: (sourceId) => sourceId === 'test-source' ? { language: 'en' } : undefined,
    sanitizeText: (value) => value ?? '',
    ...(options.fallback === undefined ? {} : {
      getFallbackTranslationModel: async () => ({
        providerId: options.fallback?.providerId,
        modelId: options.fallback?.modelId
      })
    })
  })
  return { service, storage, invoke }
}

describe('通用翻译的模型解析（2026-12-25 修复）', () => {
  it('未显式绑定翻译模型时落到内容处理模型（ollama / default_model）', async () => {
    const { service, storage, invoke } = harness({ fallback: { providerId: 'ollama', modelId: 'default_model' } })
    const result = await service.translateItems({ itemIds: ['item-1'], reason: 'manual-selection' })
    expect(result).toMatchObject({ processed: 1, failed: 0 })
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke.mock.calls[0]![0]).toMatchObject({ providerId: 'ollama', modelId: 'default_model' })
    expect((await storage.readRecords())[0]).toMatchObject({
      sourceId: 'item-1', status: 'translated', providerId: 'ollama', modelId: 'default_model', titleTranslated: '中文标题'
    })
  })

  it('翻译设置显式绑定优先于内容处理模型', async () => {
    const { service, invoke } = harness({
      explicit: { providerId: 'deepseek', modelId: 'chat' },
      fallback: { providerId: 'ollama', modelId: 'default_model' }
    })
    const result = await service.translateItems({ itemIds: ['item-1'], reason: 'manual-selection' })
    expect(result).toMatchObject({ processed: 1, failed: 0 })
    expect(invoke.mock.calls[0]![0]).toMatchObject({ providerId: 'deepseek', modelId: 'chat' })
  })

  it('无显式绑定也无内容处理模型：保持既有供应商 fallback（不传 provider/model）', async () => {
    const { service, invoke } = harness()
    const result = await service.translateItems({ itemIds: ['item-1'], reason: 'manual-selection' })
    expect(result).toMatchObject({ processed: 1, failed: 0 })
    expect(invoke.mock.calls[0]![0].providerId).toBeUndefined()
    expect(invoke.mock.calls[0]![0].modelId).toBeUndefined()
  })

  it('翻译失败记录写入实际 providerId/modelId/errorCode，并记内部告警日志', async () => {
    const { service, storage } = harness({ fallback: { providerId: 'ollama', modelId: 'default_model' }, fail: true })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const result = await service.translateItems({ itemIds: ['item-1'], reason: 'manual-selection' })
      expect(result).toMatchObject({ processed: 0, failed: 1 })
      expect((await storage.readRecords())[0]).toMatchObject({
        sourceId: 'item-1',
        status: 'failed',
        providerId: 'ollama',
        modelId: 'default_model',
        errorCode: 'provider-error'
      })
      const logged = warn.mock.calls.map((call) => String(call[0])).join('\n')
      expect(logged).toContain('MI_TRANSLATION_MODEL_FAILED')
      expect(logged).toContain('ollama')
      expect(logged).toContain('default_model')
      expect(logged).toContain('provider-error')
    } finally {
      warn.mockRestore()
    }
  })
})
