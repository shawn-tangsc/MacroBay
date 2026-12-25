import { beforeEach, describe, expect, it, vi } from 'vitest'

import { POST_BOARD_IPC_METHODS } from '../../contracts/postBoardListIpcMethods'

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@platform/desktop/ipc/invokeRegisteredMethod', () => ({
  invokeRegisteredMethod: mocks.invoke
}))

import { createPostBoardListClient } from './postBoardClient'

const rows = [{ postId: 'p1', boardState: 'drafting', title: '标题', bodyChars: 2, updatedAt: 'x', createdAt: 'y' }]
const counts = { drafting: 1, ready: 2, published: 0 }

beforeEach(() => { mocks.invoke.mockReset() })

describe('post board list renderer client', () => {
  it('按能力契约的方法名调用，返回 rows + counts', async () => {
    mocks.invoke.mockResolvedValue({ state: 'available', rows, counts })
    await expect(createPostBoardListClient().list()).resolves.toEqual({ state: 'available', rows, counts })
    expect(mocks.invoke).toHaveBeenCalledWith(POST_BOARD_IPC_METHODS.postBoardList, {})
  })

  it('读不到（unavailable）原样带回原因码，不伪装成空列表', async () => {
    mocks.invoke.mockResolvedValue({ state: 'unavailable', reasonCode: 'post-board-list-unavailable' })
    await expect(createPostBoardListClient().list()).resolves.toEqual({
      state: 'unavailable',
      reasonCode: 'post-board-list-unavailable'
    })
  })

  it('调用抛错：unavailable + 原因码', async () => {
    mocks.invoke.mockRejectedValue(new Error('bridge down'))
    await expect(createPostBoardListClient().list()).resolves.toEqual({
      state: 'unavailable',
      reasonCode: 'post-board-list-unreadable'
    })
  })

  it('返回形状不合（缺 counts）：unavailable，不当空列表', async () => {
    mocks.invoke.mockResolvedValue({ state: 'available', rows })
    await expect(createPostBoardListClient().list()).resolves.toEqual({
      state: 'unavailable',
      reasonCode: 'post-board-list-unavailable'
    })
  })
})
