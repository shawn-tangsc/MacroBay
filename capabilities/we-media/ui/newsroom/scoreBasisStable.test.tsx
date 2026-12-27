// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { WorkLogDetail } from '@platform/agent-hall'
import { ToastHost } from '@platform/ui/components/toast'

import type { PostBoardListRow } from '../../contracts/postBoardList'
import type { PostRunSource } from '../../contracts/postRunSource'
import type { CandidateDetail, CandidateDetailResult } from '../../contracts/candidate'
import type { NewsroomReadClient } from '../read/newsroomReadClient'
import { PostDetailPanel } from './PostDetailPanel'
import { NewsroomScreen } from './NewsroomScreen'
import { NewsroomSurface } from './NewsroomSurface'
import { PostGenNewsroomDetail } from '../postRunDetail/PostGenNewsroomDetail'
import { makeNewsroomTime } from './newsroomTime'
import { resolveNewsroomKeyText } from './newsroomTextRuntime'
import type { PostDetailView } from './newsroomModel'

let host: HTMLDivElement | null = null
let root: Root | null = null

function unmount(): void {
  if (root !== null) act(() => { root?.unmount() })
  root = null
  if (host !== null) {
    const node = host
    host = null
    node.remove()
  }
}

afterEach(() => {
  unmount()
  vi.restoreAllMocks()
})

function render(element: ReactElement): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(createElement(ToastHost, null, element)) })
  return host
}

function rerender(element: ReactElement): void {
  act(() => { root?.render(createElement(ToastHost, null, element)) })
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 8; index += 1) await Promise.resolve()
  })
}

const t = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveNewsroomKeyText('zh-CN', key, params)
const time = makeNewsroomTime('UTC', 'zh-CN', (iso) => `FMT(${iso})`)

const baseCandidate: CandidateDetail = {
  id: 'cand-score',
  pool: 'material',
  contentKind: 'text',
  text: '候选正文',
  sourceKind: 'news',
  sourceState: 'ok',
  providerKind: 'agent',
  providerId: 'zodiac-monkey',
  providerLabel: '申猴',
  imageState: 'none',
  enteredAt: 1_767_000_000_000,
  status: 'pooled',
  canWrite: 'writable',
  validityKind: 'none',
  validityState: 'ok',
  writable: true,
  createdAt: 1_767_000_000_000,
  updatedAt: 1_767_000_000_000,
  decisions: [{
    id: 1, candidateId: 'cand-score', kind: 'gate', outcome: 'accept', canWrite: 'writable',
    validityKind: 'none', reason: '值得写', decidedByKind: 'agent', decidedBy: 'zodiac-snake',
    decidedAt: 1_767_000_000_000
  }],
  recentDecision: {
    id: 1, candidateId: 'cand-score', kind: 'gate', outcome: 'accept', canWrite: 'writable',
    validityKind: 'none', reason: '值得写', decidedByKind: 'agent', decidedBy: 'zodiac-snake',
    decidedAt: 1_767_000_000_000
  },
  scoreFresh: true,
  score: {
    total: 70,
    money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2,
    scoredAt: 1_767_000_000_000,
    origin: 'recheck',
    timingBase: 2,
    timingUntil: 1_767_300_000_000,
    timingState: 'held'
  }
}

function candidateOf(id: string, total: number): CandidateDetail {
  return { ...baseCandidate, id, score: { ...baseCandidate.score!, total } }
}

function viewOf(primaryCandidateId?: string): PostDetailView {
  return {
    state: 'post',
    post: {
      id: 'postgen:群@2026-12-25T00:00:00.000Z',
      ...(primaryCandidateId === undefined ? {} : { primaryCandidateId }),
      boardState: 'published',
      title: '标题',
      bodyText: '正文',
      bodyChars: 2,
      updatedAt: '2026-12-25T00:00:00.000Z',
      currentVersion: 1
    }
  }
}

const publishedRow: PostBoardListRow = {
  postId: 'postgen:群@2026-12-27T03:39:30.515Z',
  boardState: 'published',
  title: '已发标题',
  bodyChars: 4,
  updatedAt: '2026-12-27T03:45:00.000Z',
  createdAt: '2026-12-27T03:39:30.515Z'
}

function sourceWithCandidate(row: PostBoardListRow, candidateId: string): PostRunSource {
  return {
    post: {
      postId: row.postId,
      groupFallback: 0,
      state: 'published',
      boardState: row.boardState,
      currentVersion: 1,
      primaryCandidateId: candidateId,
      updatedAt: Date.parse(row.updatedAt),
      bodyChars: 4,
      version: { version: 1, title: row.title, bodyText: '已发正文', contentHash: '', writerFallback: 0 },
      evidence: []
    } as never,
    traces: {},
    attempts: []
  }
}

function hostClient(candidateDetail: (id: string) => Promise<CandidateDetailResult>): NewsroomReadClient {
  return {
    listBoard: async () => ({
      state: 'available',
      rows: [publishedRow],
      counts: { drafting: 0, ready: 0, published: 1 }
    }),
    postDetail: async (postId) => postId === publishedRow.postId ? sourceWithCandidate(publishedRow, 'cand-score') : null,
    listRuntime: async () => ({ state: 'available', orders: [] }),
    candidateBoard: async () => ({
      state: 'available',
      board: {
        pools: {
          material: { items: [], counts: { writable: 0, total: 0 } },
          view: { items: [], counts: { writable: 0, total: 0 } }
        },
        gateStrip: [],
        recentDecision: null
      }
    }),
    candidateDetail
  }
}

describe('已发成帖详情评分依据稳定性（父重渲染/轮询不闪空、不重复读）', () => {
  it('PostDetailPanel：父组件每次传新 candidateClient 对象，同候选保留评分依据且只读一次', async () => {
    const detail = vi.fn(async (_id: string): Promise<CandidateDetailResult> => (
      { state: 'available', candidate: baseCandidate }
    ))
    const element = (): ReactElement => createElement(PostDetailPanel, {
      view: viewOf('cand-score'), onRetry: () => undefined, resolveText: t, time,
      candidateClient: { detail }
    })
    const el = render(element())
    await settle()
    expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
    expect(detail).toHaveBeenCalledTimes(1)

    for (let tick = 1; tick <= 4; tick += 1) {
      rerender(element())
      expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
    }
    await settle()
    expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
    expect(detail).toHaveBeenCalledTimes(1)
  })

  it('PostDetailPanel：仅在候选 id 变化时清旧依据并按新 id 重读', async () => {
    let release: ((value: CandidateDetailResult) => void) | undefined
    const pending = new Promise<CandidateDetailResult>((resolve) => { release = resolve })
    const detail = vi.fn(async (id: string): Promise<CandidateDetailResult> => (
      id === 'cand-score' ? { state: 'available', candidate: candidateOf('cand-score', 70) } : pending
    ))
    const element = (id: string): ReactElement => createElement(PostDetailPanel, {
      view: viewOf(id), onRetry: () => undefined, resolveText: t, time,
      candidateClient: { detail }
    })
    const el = render(element('cand-score'))
    await settle()
    expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
    expect(detail).toHaveBeenCalledTimes(1)

    rerender(element('cand-other'))
    expect(el.querySelector('.cd-score-basis')).toBeNull()
    await settle()
    expect(detail).toHaveBeenLastCalledWith('cand-other')
    act(() => { release?.({ state: 'available', candidate: candidateOf('cand-other', 88) }) })
    await settle()
    expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('88 分')
    expect(detail).toHaveBeenCalledTimes(2)

    rerender(element('cand-other'))
    await settle()
    expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('88 分')
    expect(detail).toHaveBeenCalledTimes(2)
  })

  it('PostDetailPanel：同候选换读口重读期间保留旧依据，新结果到达再替换', async () => {
    let release: ((value: CandidateDetailResult) => void) | undefined
    const pending = new Promise<CandidateDetailResult>((resolve) => { release = resolve })
    const first = vi.fn(async (): Promise<CandidateDetailResult> => ({ state: 'available', candidate: candidateOf('cand-score', 70) }))
    const second = vi.fn(async (): Promise<CandidateDetailResult> => pending)
    const element = (detail: (id: string) => Promise<CandidateDetailResult>): ReactElement => createElement(PostDetailPanel, {
      view: viewOf('cand-score'), onRetry: () => undefined, resolveText: t, time,
      candidateClient: { detail }
    })
    const el = render(element(first))
    await settle()
    expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')

    rerender(element(second))
    expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
    act(() => { release?.({ state: 'available', candidate: candidateOf('cand-score', 88) }) })
    await settle()
    expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('88 分')
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('整页宿主 NewsroomScreen：父组件反复重渲染时评分依据不消失、不重复读', async () => {
    const candidateDetail = vi.fn(async (_id: string): Promise<CandidateDetailResult> => (
      { state: 'available', candidate: baseCandidate }
    ))
    const client = hostClient(candidateDetail)
    const element = (): ReactElement => createElement(NewsroomScreen, {
      resolveText: t, client, formatTime: (iso: string) => `FMT(${iso})`
    })
    const el = render(element())
    await settle()
    expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
    expect(candidateDetail).toHaveBeenCalledTimes(1)

    for (let tick = 1; tick <= 4; tick += 1) {
      rerender(element())
      expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
    }
    await settle()
    expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
    expect(candidateDetail).toHaveBeenCalledTimes(1)
  })

  it('殿抽屉宿主 NewsroomSurface：父组件反复重渲染时评分依据不消失、不重复读', async () => {
    const candidateDetail = vi.fn(async (_id: string): Promise<CandidateDetailResult> => (
      { state: 'available', candidate: baseCandidate }
    ))
    const client = hostClient(candidateDetail)
    const element = (): ReactElement => createElement(NewsroomSurface, { onClose: () => undefined, client })
    const el = render(element())
    await settle()
    expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
    expect(candidateDetail).toHaveBeenCalledTimes(1)

    for (let tick = 1; tick <= 4; tick += 1) {
      rerender(element())
      expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
    }
    await settle()
    expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
    expect(candidateDetail).toHaveBeenCalledTimes(1)
  })

  it('殿里生成帖子详情 PostGenNewsroomDetail：父组件反复重渲染时评分依据不消失、不重复读', async () => {
    const originalPlatform = (window as unknown as { platform?: unknown }).platform
    const calls: string[] = []
    ;(window as unknown as { platform?: unknown }).platform = {
      products: {
        invoke: async (_productId: string, method: string, payload: { id?: string }) => {
          if (method !== 'weMedia.candidateDetail') throw new Error(`unexpected method ${method}`)
          calls.push(payload.id ?? '')
          return { state: 'available', candidate: baseCandidate }
        }
      }
    }
    try {
      const detail: WorkLogDetail = {
        workKey: 'postgen:run-1',
        bodyState: 'ok',
        items: [{
          seq: 1, workKey: 'postgen:run-1', revision: 1, actorKey: 'zodiac-snake', moduleId: null,
          eventKind: 'ai-action', status: 'succeeded', titleKey: '', titleParams: {},
          occurredAt: '2026-12-22T12:00:00.000Z', recordedAt: '2026-12-22T12:00:00.000Z',
          bodyState: 'ok', detailRef: {}, payload: { news: { title: '某单' } }
        }] as never
      }
      const source = sourceWithCandidate(
        { ...publishedRow, postId: 'postgen:run-1' },
        'cand-score'
      )
      const element = (): ReactElement => createElement(PostGenNewsroomDetail, {
        detail,
        resolveText: t,
        fallback: createElement('div', { className: 'legacy-eight' }, '旧八块'),
        source
      })
      const el = render(element())
      await settle()
      expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
      expect(calls).toEqual(['cand-score'])

      for (let tick = 1; tick <= 4; tick += 1) {
        rerender(element())
        expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
      }
      await settle()
      expect(el.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
      expect(calls).toEqual(['cand-score'])
    } finally {
      ;(window as unknown as { platform?: unknown }).platform = originalPlatform
    }
  })
})
