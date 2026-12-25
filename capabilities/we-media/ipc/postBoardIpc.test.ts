import { afterEach, describe, expect, it, vi } from 'vitest'

import { POST_BOARD_IPC_METHODS } from '@capabilities/we-media'
import { setPostBoardListReader } from '../contracts/postBoardListReader'
import { registerPostBoardListIpc } from './postBoardIpc'

function registrar() {
  const handlers = new Map<string, (payload?: unknown) => Promise<unknown>>()
  const register = vi.fn((productId: string, method: string, handler: (payload?: unknown) => Promise<unknown>) => {
    expect(productId).toBe('product-id')
    handlers.set(method, handler)
  })
  return { handlers, register }
}

afterEach(() => { setPostBoardListReader(undefined) })

describe('发帖两列只读 IPC', () => {
  it('方法名常量唯一', () => {
    expect(POST_BOARD_IPC_METHODS.postBoardList).toBe('weMedia.postBoardList')
  })

  it('读到列表：available + rows + counts 原样带回', async () => {
    const { handlers, register } = registrar()
    const rows = [{ postId: 'p1', boardState: 'drafting' }]
    const counts = { drafting: 1, published: 0 }
    registerPostBoardListIpc('product-id', register as never, () => ({ rows, counts }) as never)
    await expect(handlers.get('weMedia.postBoardList')!({})).resolves.toEqual({ state: 'available', rows, counts })
  })

  it('空列表：available + rows=[] + counts 全 0（不是 unavailable）', async () => {
    const { handlers, register } = registrar()
    registerPostBoardListIpc('product-id', register as never, () => ({ rows: [], counts: { drafting: 0, ready: 0, published: 0 } }))
    await expect(handlers.get('weMedia.postBoardList')!({})).resolves.toEqual({
      state: 'available', rows: [], counts: { drafting: 0, ready: 0, published: 0 }
    })
  })

  it('读口没注入：unavailable（读不到 ≠ 没有记录）', async () => {
    const { handlers, register } = registrar()
    setPostBoardListReader(undefined)
    registerPostBoardListIpc('product-id', register as never)
    await expect(handlers.get('weMedia.postBoardList')!({}))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'post-board-list-unavailable' })
  })

  it('读口抛错：unavailable + 原因码，不把异常当空列表', async () => {
    const { handlers, register } = registrar()
    registerPostBoardListIpc('product-id', register as never, () => { throw new Error('boom') })
    await expect(handlers.get('weMedia.postBoardList')!({}))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'post-board-list-unreadable' })
  })
})
