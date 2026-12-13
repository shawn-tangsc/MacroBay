import { describe, expect, it, vi } from 'vitest'

import type { PublishPostView } from '../../../contracts/publishBoard'
import type { PublishBoardStore } from '../store/publishBoardStore'
import { createPostRunSourceReader } from './postRunSource'

/**
 * 发帖记录读口（2026-12-12）：殿抽屉要的三件——这一单的帖子、**这一版**的留痕、这一版的投递尝试。
 *
 * 两条口径：
 * - `null` 只表示「帖子库里没有这一单」，不是读失败；
 * - 留痕为空时给 `{}`（不是 null）：调用方据此画「未记录」，而不是画一片空白。
 */
function postView(overrides: Partial<PublishPostView> = {}): PublishPostView {
  return {
    postId: 'post-1',
    state: 'published',
    boardState: 'published',
    currentVersion: 1,
    version: {
      version: 1,
      title: '标题',
      bodyText: '正文',
      contentHash: 'hash',
      writerFallback: 0
    },
    evidence: [],
    ...overrides
  } as PublishPostView
}

describe('发帖记录读口', () => {
  it('取这一单：帖子 + 这一版留痕 + 这一版投递尝试（都按同一版问）', () => {
    const board = {
      getPost: vi.fn(() => postView()),
      getVersionTraces: vi.fn(() => ({ groupChat: [], chainSteps: null })),
      attemptsOf: vi.fn(() => [{ postId: 'post-1', version: 1, channelId: 'tg-1', attemptNo: 1, result: 'sent' as const, at: 10 }])
    } as unknown as Pick<PublishBoardStore, 'getPost' | 'getVersionTraces' | 'attemptsOf'>

    const source = createPostRunSourceReader(board)('post-1')

    expect(board.getVersionTraces).toHaveBeenCalledWith('post-1', 1)
    expect(board.attemptsOf).toHaveBeenCalledWith('post-1', 1)
    expect(source?.post.version.title).toBe('标题')
    expect(source?.attempts).toHaveLength(1)
  })

  it('没有这一版留痕：给空对象，不是 null（「没留痕」与「读不到」是两件事）', () => {
    const board = {
      getPost: vi.fn(() => postView()),
      getVersionTraces: vi.fn(() => null),
      attemptsOf: vi.fn(() => [])
    } as unknown as Pick<PublishBoardStore, 'getPost' | 'getVersionTraces' | 'attemptsOf'>

    expect(createPostRunSourceReader(board)('post-1')?.traces).toEqual({})
  })

  it('旧行按账纠正：sent 但 state=ready → 补成 published，重复读不再写（幂等）', () => {
    let state: string = 'ready'
    const setPostState = vi.fn(() => { state = 'published'; return 'updated' as const })
    const board = {
      getPost: vi.fn(() => postView({ state: state as never })),
      getVersionTraces: vi.fn(() => ({})),
      attemptsOf: vi.fn(() => [{ postId: 'post-1', version: 1, channelId: 'tg-1', attemptNo: 1, result: 'sent' as const, at: 10 }]),
      setPostState
    } as unknown as Pick<PublishBoardStore, 'getPost' | 'getVersionTraces' | 'attemptsOf'> & { setPostState: () => 'updated' }

    const reader = createPostRunSourceReader(board)
    const first = reader('post-1')
    expect(first?.post.state).toBe('published')
    expect(setPostState).toHaveBeenCalledTimes(1)
    expect(setPostState).toHaveBeenCalledWith('post-1', 'published')

    const second = reader('post-1')
    expect(second?.post.state).toBe('published')
    expect(setPostState).toHaveBeenCalledTimes(1)
  })

  it('没有 sent 的旧行不纠正：writing 且没投递就保持原样', () => {
    const setPostState = vi.fn()
    const board = {
      getPost: vi.fn(() => postView({ state: 'writing' as never })),
      getVersionTraces: vi.fn(() => ({})),
      attemptsOf: vi.fn(() => []),
      setPostState
    } as unknown as Pick<PublishBoardStore, 'getPost' | 'getVersionTraces' | 'attemptsOf'> & { setPostState: () => 'updated' }

    expect(createPostRunSourceReader(board)('post-1')?.post.state).toBe('writing')
    expect(setPostState).not.toHaveBeenCalled()
  })

  it('帖子库里没有这一单：null（不编一个空壳）', () => {
    const board = {
      getPost: vi.fn(() => null),
      getVersionTraces: vi.fn(),
      attemptsOf: vi.fn()
    } as unknown as Pick<PublishBoardStore, 'getPost' | 'getVersionTraces' | 'attemptsOf'>

    expect(createPostRunSourceReader(board)('post-x')).toBeNull()
    expect(board.getVersionTraces).not.toHaveBeenCalled()
  })

  it('空键不查库（防止把空字符串当成一单去问）', () => {
    const board = {
      getPost: vi.fn(),
      getVersionTraces: vi.fn(),
      attemptsOf: vi.fn()
    } as unknown as Pick<PublishBoardStore, 'getPost' | 'getVersionTraces' | 'attemptsOf'>

    expect(createPostRunSourceReader(board)('   ')).toBeNull()
    expect(board.getPost).not.toHaveBeenCalled()
  })
})
