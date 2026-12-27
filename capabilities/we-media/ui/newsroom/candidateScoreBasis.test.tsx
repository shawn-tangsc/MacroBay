// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, describe, expect, it } from 'vitest'

import type { CandidateDetail, CandidateDetailResult } from '../../contracts/candidate'
import { CandidateDetailRealBody } from './CandidateDetailRealBody'
import { PostDetailPanel } from './PostDetailPanel'
import { makeNewsroomTime } from './newsroomTime'
import { resolveNewsroomKeyText } from './newsroomTextRuntime'
import type { CandidateDetailState, PostDetailView } from './newsroomModel'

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
})

function render(element: ReturnType<typeof createElement>): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(element) })
  return host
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

function detailState(candidate: CandidateDetail): CandidateDetailState {
  return { state: 'real', candidate }
}

function viewOf(primaryCandidateId?: string): PostDetailView {
  return {
    state: 'post',
    post: {
      id: primaryCandidateId === undefined ? 'post-1' : 'postgen:群@2026-12-25T00:00:00.000Z',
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

describe('§9.19.3 评分依据块（候选详情与帖子详情共用）', () => {
  it('候选详情有分：总分/六维档位/来源重评/评分时刻/初评理由齐全，初读块不重复理由', () => {
    const el = render(createElement(CandidateDetailRealBody, {
      state: detailState(baseCandidate), pool: 'material', index: 0, total: 1,
      resolveText: t, time, onRetry: () => undefined
    }))
    const basis = el.querySelector('.cd-score-basis')
    expect(basis?.textContent ?? '').toContain('评分依据')
    expect(basis?.textContent ?? '').toContain('70 分')
    expect(basis?.textContent ?? '').toContain('钱 / 下一步')
    expect(basis?.textContent ?? '').toContain('话题人物 / 主体')
    expect(basis?.textContent ?? '').toContain('冲突 · 戏')
    expect(basis?.textContent ?? '').toContain('时效 · 当场')
    expect(basis?.textContent ?? '').toContain('细节可核')
    expect(basis?.textContent ?? '').toContain('受众')
    expect(basis?.textContent ?? '').toContain('3 / 3')
    expect(basis?.textContent ?? '').toContain('2 / 5')
    expect(basis?.textContent ?? '').toContain('2 / 3')
    expect(basis?.textContent ?? '').toContain('重评')
    expect(basis?.textContent ?? '').toContain(`FMT(${new Date(1_767_000_000_000).toISOString()})`)
    expect(basis?.textContent ?? '').toContain('值得写')
    expect(el.querySelector('.cd-intake')?.textContent ?? '').not.toContain('值得写')
    expect(el.querySelector('.cd-intake')?.textContent ?? '').not.toContain('初评理由')
    expect(el.querySelector('.cd-score-basis button')).toBeNull()
  })

  it('未评分：评分依据只显示未评分，不编 0；初读块仍显示初评理由；时效折算显示原因', () => {
    const unrated = render(createElement(CandidateDetailRealBody, {
      state: detailState({ ...baseCandidate, scoreFresh: false, score: undefined }),
      pool: 'material', index: 0, total: 1, resolveText: t, time, onRetry: () => undefined
    }))
    const unratedBasis = unrated.querySelector('.cd-score-basis')
    expect(unratedBasis?.textContent ?? '').toContain('未评分')
    expect(unratedBasis?.textContent ?? '').not.toContain('总分')
    expect(unratedBasis?.textContent ?? '').not.toContain('0 分')
    expect(unrated.querySelector('.cd-intake')?.textContent ?? '').toContain('初评理由')
    expect(unrated.querySelector('.cd-intake')?.textContent ?? '').toContain('值得写')
    unmount()

    const folded = render(createElement(CandidateDetailRealBody, {
      state: detailState({
        ...baseCandidate,
        score: { ...baseCandidate.score!, timingState: 'window-expired', timing: 0, total: 60 }
      }),
      pool: 'material', index: 0, total: 1, resolveText: t, time, onRetry: () => undefined
    }))
    expect(folded.querySelector('.cd-score-basis')?.textContent ?? '').toContain('时效·当场当前为 0')
    expect(folded.querySelector('.cd-score-basis')?.textContent ?? '').toContain('时效窗口已到期')
  })

  it('帖子详情：主内容候选有分才渲染同一块；无关联/读不到/未评分不渲染，不影响正文', async () => {
    const client = { detail: async (id: string): Promise<CandidateDetailResult> => (
      id === 'cand-score' ? { state: 'available', candidate: baseCandidate } : { state: 'available', candidate: null }
    ) }
    const shown = render(createElement(PostDetailPanel, {
      view: viewOf('cand-score'), onRetry: () => undefined, resolveText: t, time, candidateClient: client
    }))
    await settle()
    expect(shown.querySelector('.detail-body')?.textContent ?? '').toContain('正文')
    expect(shown.querySelector('.cd-score-basis')?.textContent ?? '').toContain('70 分')
    expect(shown.querySelector('.cd-score-basis')?.textContent ?? '').toContain('值得写')
    expect(shown.querySelector('.cd-score-basis button')).toBeNull()
    unmount()

    const noLink = render(createElement(PostDetailPanel, {
      view: viewOf(), onRetry: () => undefined, resolveText: t, time, candidateClient: client
    }))
    await settle()
    expect(noLink.querySelector('.cd-score-basis')).toBeNull()
    unmount()

    const unrated = render(createElement(PostDetailPanel, {
      view: viewOf('cand-score'), onRetry: () => undefined, resolveText: t, time,
      candidateClient: { detail: async (): Promise<CandidateDetailResult> => ({ state: 'available', candidate: { ...baseCandidate, scoreFresh: false, score: undefined } }) }
    }))
    await settle()
    expect(unrated.querySelector('.cd-score-basis')).toBeNull()
    expect(unrated.querySelector('.detail-body')?.textContent ?? '').toContain('正文')
    unmount()

    const unavailable = render(createElement(PostDetailPanel, {
      view: viewOf('cand-score'), onRetry: () => undefined, resolveText: t, time,
      candidateClient: { detail: async (): Promise<CandidateDetailResult> => ({ state: 'unavailable', reasonCode: 'candidate-detail-unreadable' }) }
    }))
    await settle()
    expect(unavailable.querySelector('.cd-score-basis')).toBeNull()
    expect(unavailable.querySelector('.detail-body')?.textContent ?? '').toContain('正文')
  })
})
