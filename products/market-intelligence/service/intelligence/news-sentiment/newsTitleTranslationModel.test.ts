import { describe, expect, it } from 'vitest'

import { translationModelRefOf } from './newsTitleTranslationModel'

/**
 * 标题翻译的模型来源只有平台一处（用户 2026-12-12）：
 * 申猴模块不自己配翻译模型，平台值为空才由调用方回落本地 9b。
 */
describe('标题翻译模型读口', () => {
  it('平台配了就只用它（provider:model 原样带出）', () => {
    expect(translationModelRefOf({ translationModelId: 'deepseek:deepseek-flash' })).toBe('deepseek:deepseek-flash')
    expect(translationModelRefOf({ translationModelId: '  ollama:default_model  ' })).toBe('ollama:default_model')
  })

  it('平台没配 → undefined（由调用方回落本地，不在这里替它选模型）', () => {
    expect(translationModelRefOf({ translationModelId: '' })).toBeUndefined()
    expect(translationModelRefOf({ translationModelId: '   ' })).toBeUndefined()
    expect(translationModelRefOf({})).toBeUndefined()
    expect(translationModelRefOf(undefined)).toBeUndefined()
  })

  it('脏值（没有 provider 前缀）按没配处理，不猜 provider', () => {
    expect(translationModelRefOf({ translationModelId: 'default_model' })).toBeUndefined()
    expect(translationModelRefOf({ translationModelId: ':deepseek-flash' })).toBeUndefined()
    expect(translationModelRefOf({ translationModelId: 'deepseek:' })).toBeUndefined()
  })
})
