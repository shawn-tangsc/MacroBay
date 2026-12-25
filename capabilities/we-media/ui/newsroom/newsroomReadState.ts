/**
 * 新闻编辑部读口状态归并（从 useNewsroomReads 抽出的纯函数，保持 ≤500 行门禁）：
 * 已有数据后的刷新不换 loading；数据不变返回同一对象；刷新失败保留旧数据 + refreshStale 标记。
 */
import type { CandidateBoardCounts, CandidateBoardRow, CandidateDetail } from '../../contracts/candidate'
import type { PostBoardListCounts, PostBoardListRow } from '../../contracts/postBoardList'
import type {
  CandidateDetailState,
  CandidatePoolState,
  NewsroomBoardState,
  NewsroomListState,
  NewsroomPostDetail,
  NewsroomRuntimeView,
  NewsroomWorkLogState,
  PostDetailView
} from './newsroomModel'
import type { NewsroomWorkLogEntry } from './newsroomModel'

/** 发帖两列从 board 投影（带 stale 标记，静默刷新时不丢已有行）：在编只 drafting；帖子列 ready + published 混排。 */
export function boardListOf(board: NewsroomBoardState, mode: 'writing' | 'posts'): NewsroomListState {
  if (board.state === 'loading') return { state: 'loading' }
  if (board.state === 'error') return { state: 'error' }
  const rows = mode === 'writing'
    ? board.rows.filter((row) => row.boardState === 'drafting')
    : board.rows.filter((row) => row.boardState === 'ready' || row.boardState === 'published')
  return { state: 'ready', rows, ...(board.refreshStale === true ? { refreshStale: true as const } : {}) }
}

export function sameData(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export function boardHasData(previous: NewsroomBoardState): boolean {
  return previous.state === 'ready' && previous.rows.length > 0
}

export function boardOnResult(
  previous: NewsroomBoardState,
  rows: readonly PostBoardListRow[],
  counts: PostBoardListCounts
): Readonly<{ state: NewsroomBoardState; dataChanged: boolean }> {
  const unchanged = previous.state === 'ready'
    && previous.counts.drafting === counts.drafting
    && previous.counts.ready === counts.ready
    && previous.counts.published === counts.published
    && sameData(previous.rows, rows)
  if (unchanged) {
    const state = previous.refreshStale === true
      ? { state: 'ready' as const, rows: previous.rows, counts: previous.counts }
      : previous
    return { state, dataChanged: false }
  }
  return { state: { state: 'ready', rows, counts }, dataChanged: true }
}

export function boardOnFailure(previous: NewsroomBoardState): NewsroomBoardState {
  if (previous.state === 'ready' && previous.rows.length > 0) {
    return previous.refreshStale === true ? previous : { ...previous, refreshStale: true }
  }
  return previous.state === 'error' ? previous : { state: 'error' }
}

export function runtimeOnResult(previous: NewsroomRuntimeView, next: NewsroomRuntimeView): NewsroomRuntimeView {
  return sameData(previous, next) ? previous : next
}

export function runtimeOnFailure(previous: NewsroomRuntimeView): NewsroomRuntimeView {
  return previous.state === 'unavailable' ? previous : { state: 'unavailable' }
}

export function workLogsHasData(previous: NewsroomWorkLogState): boolean {
  return previous.state === 'ready' && previous.rows.length > 0
}

export function workLogsOnResult(previous: NewsroomWorkLogState, rows: readonly NewsroomWorkLogEntry[]): NewsroomWorkLogState {
  if (previous.state === 'ready' && sameData(previous.rows, rows)) {
    return previous.refreshStale === true ? { state: 'ready', rows: previous.rows } : previous
  }
  return { state: 'ready', rows }
}

export function workLogsOnFailure(previous: NewsroomWorkLogState): NewsroomWorkLogState {
  if (previous.state === 'ready' && previous.rows.length > 0) {
    return previous.refreshStale === true ? previous : { ...previous, refreshStale: true }
  }
  return previous.state === 'error' ? previous : { state: 'error' }
}

export function poolHasData(previous: CandidatePoolState): boolean {
  return previous.state === 'real' && previous.items.length > 0
}

export function poolOnResult(
  previous: CandidatePoolState,
  items: readonly CandidateBoardRow[],
  counts: CandidateBoardCounts
): CandidatePoolState {
  if (previous.state === 'real'
    && previous.counts.writable === counts.writable
    && previous.counts.total === counts.total
    && sameData(previous.items, items)) {
    return previous.refreshStale === true ? { state: 'real', items: previous.items, counts: previous.counts } : previous
  }
  return { state: 'real', items, counts }
}

export function poolOnFailure(previous: CandidatePoolState): CandidatePoolState {
  if (previous.state === 'real' && previous.items.length > 0) {
    return previous.refreshStale === true ? previous : { ...previous, refreshStale: true }
  }
  return previous.state === 'error' ? previous : { state: 'error' }
}

export function candidateDetailOnResult(previous: CandidateDetailState, candidate: CandidateDetail): CandidateDetailState {
  if (previous.state === 'real' && sameData(previous.candidate, candidate)) {
    return previous.refreshStale === true ? { state: 'real', candidate: previous.candidate } : previous
  }
  return { state: 'real', candidate }
}

export function candidateDetailOnFailure(previous: CandidateDetailState, candidateId: string): CandidateDetailState {
  if (previous.state === 'real' && previous.candidate.id === candidateId) {
    return previous.refreshStale === true ? previous : { ...previous, refreshStale: true }
  }
  return previous.state === 'error' ? previous : { state: 'error' }
}

/** 详情只比较真实读口字段，避免比较临时对象；无变化返回同一对象。 */
export function postDetailOnResult(previous: PostDetailView, post: NewsroomPostDetail): PostDetailView {
  if (previous.state === 'post' && sameData(previous.post, post)) {
    return previous.refreshStale === true ? { state: 'post', post: previous.post } : previous
  }
  return { state: 'post', post }
}

export function postDetailOnFailure(previous: PostDetailView, postId: string): PostDetailView {
  if (previous.state === 'post' && previous.post.id === postId) {
    return previous.refreshStale === true
      ? previous
      : { state: 'post', post: previous.post, refreshStale: true }
  }
  return { state: 'error' }
}

export function selectedPostRowKeyOf(row: PostBoardListRow): string {
  return JSON.stringify({
    postId: row.postId,
    boardState: row.boardState,
    title: row.title,
    bodyChars: row.bodyChars,
    groupName: row.groupName,
    updatedAt: row.updatedAt
  })
}

export function selectedCandidateRowKeyOf(row: CandidateBoardRow): string {
  return JSON.stringify(row)
}
