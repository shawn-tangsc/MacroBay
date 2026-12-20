import { afterEach, describe, expect, it, vi } from 'vitest'

import { POST_RUN_SOURCE_IPC_METHODS } from '../../contracts/postRunSourceIpcMethods'
import { createPostRunSourceClient } from './postRunSourceClient'

const source = { post: { postId: 'p1' }, traces: {}, attempts: [] }

function invoke(value: unknown) {
  const products = { invoke: vi.fn(async () => value) }
  vi.stubGlobal('window', { platform: { products } })
  return products
}

afterEach(() => vi.unstubAllGlobals())

describe('post run source renderer client', () => {
  it('按能力契约的方法名调用（路由由平台查生成表），返回读到的 source', async () => {
    const products = invoke({ state: 'available', source })
    const client = createPostRunSourceClient()
    await expect(client.postRunSource('run-1')).resolves.toEqual(source)
    expect(products.invoke).toHaveBeenCalledWith('market-intelligence', POST_RUN_SOURCE_IPC_METHODS.postRunSource, { requestKey: 'run-1' })
  })

  it('source: null 只是帖子库里没有这一单（不抛）', async () => {
    invoke({ state: 'available', source: null })
    await expect(createPostRunSourceClient().postRunSource('run-1')).resolves.toBeNull()
  })

  it('读不到（unavailable）抛出具名原因，不画成「没有这一单」', async () => {
    invoke({ state: 'unavailable', reasonCode: 'post-run-source-unavailable' })
    await expect(createPostRunSourceClient().postRunSource('run-1')).rejects.toThrow('post-run-source-unavailable:post-run-source-unavailable')
  })
})
