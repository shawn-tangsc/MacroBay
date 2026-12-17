import { afterEach, describe, expect, it, vi } from 'vitest'

import { runRendererBootModules } from './bootModules'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('渲染层启动模块', () => {
  it('逐个求值；某一个加载失败只记日志，不抛错、不影响其它模块', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let loaded = false
    await expect(
      runRendererBootModules([
        { productId: 'broken-product', load: async () => Promise.reject(new Error('module boom')) },
        { productId: 'ok-product', load: async () => { loaded = true } }
      ])
    ).resolves.toBeUndefined()
    expect(loaded).toBe(true)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[1]).toEqual({ productId: 'broken-product', error: 'module boom' })
  })

  it('空声明直接完成（删掉声明不会报错）', async () => {
    await expect(runRendererBootModules([])).resolves.toBeUndefined()
  })
})
