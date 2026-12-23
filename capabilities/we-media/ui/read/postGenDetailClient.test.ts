import { describe, expect, it, vi } from 'vitest'

import { createPostGenDetailClient } from './postGenDetailClient'

describe('帖子详情抽屉读口（agentHall.detail/copy 桥）', () => {
  it('detail 读回 available 原样返回；copy 按语言批量解析，空串/单条空回 null', async () => {
    const detailFn = vi.fn(async (workKey: string) => ({
      state: 'available', detail: { workKey, bodyState: 'ok', items: [] }
    }))
    const copyFn = vi.fn(async () => ({ state: 'available', texts: ['标题', null, '   '] }))
    vi.stubGlobal('window', { platform: { agentHall: { detail: detailFn, copy: copyFn } } })
    try {
      const client = createPostGenDetailClient()
      await expect(client.readDetail('postgen:x')).resolves.toMatchObject({
        state: 'available', detail: { workKey: 'postgen:x' }
      })
      expect(detailFn).toHaveBeenCalledWith('postgen:x')
      await expect(client.resolveCopy('zh-CN', ['a', 'b', 'c'])).resolves.toEqual({
        state: 'available', texts: ['标题', null, null]
      })
      expect(copyFn).toHaveBeenCalledWith({
        language: 'zh-CN', requests: [{ key: 'a' }, { key: 'b' }, { key: 'c' }]
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('桥缺失/detail 读不到/copy 失败如实回 unavailable，不造内容', async () => {
    vi.stubGlobal('window', {})
    try {
      const client = createPostGenDetailClient()
      await expect(client.readDetail('postgen:x')).resolves.toMatchObject({ state: 'unavailable' })
      await expect(client.resolveCopy('zh-CN', ['a'])).resolves.toMatchObject({ state: 'unavailable' })
    } finally {
      vi.unstubAllGlobals()
    }
    vi.stubGlobal('window', {
      platform: { agentHall: {
        detail: async () => ({ state: 'unavailable', reasonCode: 'agent-hall-unreadable' }),
        copy: async () => { throw new Error('copy down') }
      } }
    })
    try {
      const client = createPostGenDetailClient()
      await expect(client.readDetail('postgen:x')).resolves.toEqual({
        state: 'unavailable', reasonCode: 'agent-hall-unreadable'
      })
      await expect(client.resolveCopy('en-US', ['a'])).resolves.toMatchObject({ state: 'unavailable' })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
