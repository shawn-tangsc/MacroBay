import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CANDIDATE_IPC_METHODS } from '../../contracts/candidateIpcMethods'

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@platform/desktop/ipc/invokeRegisteredMethod', () => ({
  invokeRegisteredMethod: mocks.invoke
}))

import { createCandidateClient } from './candidateClient'

beforeEach(() => { mocks.invoke.mockReset() })

describe('候选池读口渲染层 client', () => {
  it('board：按方法名调用，返回 available 原始数据', async () => {
    const board = { pools: { material: { items: [], counts: { writable: 0, total: 0 } }, view: { items: [], counts: { writable: 0, total: 0 } } }, gateStrip: [], recentDecision: null }
    mocks.invoke.mockResolvedValue({ state: 'available', board })
    await expect(createCandidateClient().board()).resolves.toEqual({ state: 'available', board })
    expect(mocks.invoke).toHaveBeenCalledWith(CANDIDATE_IPC_METHODS.candidateBoard, {})
  })

  it('board 读不到：原样原因码，不伪装成空池', async () => {
    mocks.invoke.mockResolvedValue({ state: 'unavailable', reasonCode: 'candidate-board-unavailable' })
    await expect(createCandidateClient().board()).resolves.toEqual({ state: 'unavailable', reasonCode: 'candidate-board-unavailable' })
    mocks.invoke.mockRejectedValue(new Error('bridge down'))
    await expect(createCandidateClient().board()).resolves.toEqual({ state: 'unavailable', reasonCode: 'candidate-board-unreadable' })
  })

  it('detail：available 带 candidate 或 null；读不到单独原因码', async () => {
    mocks.invoke.mockResolvedValue({ state: 'available', candidate: { id: 'c1' } })
    await expect(createCandidateClient().detail('c1')).resolves.toEqual({ state: 'available', candidate: { id: 'c1' } })
    expect(mocks.invoke).toHaveBeenCalledWith(CANDIDATE_IPC_METHODS.candidateDetail, { id: 'c1' })
    mocks.invoke.mockResolvedValue({ state: 'available', candidate: null })
    await expect(createCandidateClient().detail('missing')).resolves.toEqual({ state: 'available', candidate: null })
    mocks.invoke.mockResolvedValue({ state: 'unavailable', reasonCode: 'candidate-detail-unavailable' })
    await expect(createCandidateClient().detail('c1')).resolves.toEqual({ state: 'unavailable', reasonCode: 'candidate-detail-unavailable' })
  })
})
