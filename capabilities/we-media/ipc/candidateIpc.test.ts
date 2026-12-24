import { afterEach, describe, expect, it, vi } from 'vitest'

import { CANDIDATE_IPC_METHODS } from '@capabilities/we-media'
import { setCandidateReader } from '../contracts/candidateReader'
import { registerPostCandidateSourceReadPort } from '../contracts/candidateSourcePort'
import { registerCandidateIpc } from './candidateIpc'

function registrar() {
  const handlers = new Map<string, (payload?: unknown) => Promise<unknown>>()
  const register = vi.fn((productId: string, method: string, handler: (payload?: unknown) => Promise<unknown>) => {
    expect(productId).toBe('product-id')
    handlers.set(method, handler)
  })
  return { handlers, register }
}

afterEach(() => { setCandidateReader(undefined); registerPostCandidateSourceReadPort(undefined) })

describe('候选池只读 IPC', () => {
  it('方法名常量唯一', () => {
    expect(CANDIDATE_IPC_METHODS.candidateBoard).toBe('weMedia.candidateBoard')
    expect(CANDIDATE_IPC_METHODS.candidateDetail).toBe('weMedia.candidateDetail')
  })

  it('board 成功：available + board 原样带回；空池也是 available', async () => {
    const { handlers, register } = registrar()
    const board = { pools: { material: { items: [], counts: { writable: 0, total: 0 } }, view: { items: [], counts: { writable: 0, total: 0 } } }, gateStrip: [], recentDecision: null }
    registerCandidateIpc('product-id', register as never, { board: () => board as never, detail: () => null })
    await expect(handlers.get('weMedia.candidateBoard')!()).resolves.toEqual({ state: 'available', board })
  })

  it('board 端口未注入/抛错：unavailable，不画成空池', async () => {
    const { handlers, register } = registrar()
    setCandidateReader(undefined)
    registerCandidateIpc('product-id', register as never)
    await expect(handlers.get('weMedia.candidateBoard')!()).resolves.toEqual({ state: 'unavailable', reasonCode: 'candidate-board-unavailable' })
    await expect(handlers.get('weMedia.candidateDetail')!({ id: 'c1' })).resolves.toEqual({ state: 'unavailable', reasonCode: 'candidate-detail-unavailable' })

    const { handlers: h2, register: r2 } = registrar()
    registerCandidateIpc('product-id', r2 as never, { board: () => { throw new Error('boom') }, detail: () => { throw new Error('boom') } })
    await expect(h2.get('weMedia.candidateBoard')!()).resolves.toEqual({ state: 'unavailable', reasonCode: 'candidate-board-unreadable' })
    await expect(h2.get('weMedia.candidateDetail')!({ id: 'c1' })).resolves.toEqual({ state: 'unavailable', reasonCode: 'candidate-detail-unreadable' })
  })

  it('detail 成功：available + candidate 原样带回；不存在 = available candidate null', async () => {
    const { handlers, register } = registrar()
    registerCandidateIpc('product-id', register as never, { board: () => ({} as never), detail: (id) => id === 'c1' ? ({ id: 'c1' } as never) : null })
    await expect(handlers.get('weMedia.candidateDetail')!({ id: 'c1' })).resolves.toEqual({ state: 'available', candidate: { id: 'c1' } })
    await expect(handlers.get('weMedia.candidateDetail')!({ id: 'c-missing' })).resolves.toEqual({ state: 'available', candidate: null })
  })

  it('请求形状不合：rejected，不替调用方猜', async () => {
    const { handlers, register } = registrar()
    registerCandidateIpc('product-id', register as never, { board: () => ({} as never), detail: () => null })
    await expect(handlers.get('weMedia.candidateBoard')!({ pool: 'other' })).resolves.toEqual({ state: 'rejected', reasonCode: 'request-invalid' })
    await expect(handlers.get('weMedia.candidateDetail')!({})).resolves.toEqual({ state: 'rejected', reasonCode: 'request-invalid' })
    await expect(handlers.get('weMedia.candidateDetail')!({ id: '   ' })).resolves.toEqual({ state: 'rejected', reasonCode: 'request-invalid' })
  })
})


describe('§9.16 候选读口接当前热点榜', () => {
  it('board/detail handler 先读一次当时热点榜，并把同一份 hotBoard 传进 reader context', async () => {
    const { handlers, register } = registrar()
    const board = { state: 'available' as const, capturedAt: '2026-12-25T00:00:00.000Z', stale: false, items: [{ slug: 'slug-a', topicTag: '#a', topicUrl: 'https://x/a', rank: 1 }] }
    let reads = 0
    registerPostCandidateSourceReadPort({
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
      readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' }),
      readHotTopicBoard: async () => { reads += 1; return board }
    } as never)
    const seen: unknown[] = []
    registerCandidateIpc('product-id', register as never, {
      board: (_input, context) => { seen.push(context); return { pools: { material: { items: [], counts: { writable: 0, total: 0 } }, view: { items: [], counts: { writable: 0, total: 0 } } }, gateStrip: [], recentDecision: null } as never },
      detail: (_id, context) => { seen.push(context); return null }
    })
    await expect(handlers.get('weMedia.candidateBoard')!()).resolves.toMatchObject({ state: 'available' })
    await expect(handlers.get('weMedia.candidateDetail')!({ id: 'c1' })).resolves.toMatchObject({ state: 'available' })
    expect(reads).toBe(2)
    expect(seen).toEqual([{ hotBoard: board }, { hotBoard: board }])
  })
})
