// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, describe, expect, it } from 'vitest'

import type { WorkLogDetail } from '@platform/agent-hall'
import type { PostRunSource } from '../../contracts/postRunSource'
import { PostGenNewsroomDetail, type PostGenNewsroomDetailProps } from './PostGenNewsroomDetail'
import { resolveNewsroomKeyText } from '../newsroom/newsroomTextRuntime'

const resolveText = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveNewsroomKeyText('zh-CN', key, params)

function detailOf(status: 'running' | 'succeeded' | 'failed' | 'refused', payload: Record<string, unknown> = {}): WorkLogDetail {
  return {
    workKey: 'postgen:run-1',
    bodyState: 'ok',
    items: [{
      seq: 1, workKey: 'postgen:run-1', revision: 1, actorKey: 'zodiac-snake', moduleId: null,
      eventKind: 'ai-action', status, titleKey: '', titleParams: {}, occurredAt: '2026-12-22T12:00:00.000Z',
      recordedAt: '2026-12-22T12:00:00.000Z', bodyState: 'ok', detailRef: {}, payload: { news: { title: '某单' }, ...payload }
    }] as never
  }
}

function sourceOf(boardState: 'drafting' | 'published' | 'reviewable', overrides: Partial<{
  title: string; bodyText: string; writer: string; groupName: string
}> = {}): PostRunSource {
  return {
    post: {
      postId: 'postgen:run-1', groupFallback: 0, state: boardState === 'published' ? 'published' : 'writing',
      boardState, currentVersion: 1, updatedAt: Date.parse('2026-12-22T12:00:00.000Z'), bodyChars: 4,
      version: {
        version: 1, title: overrides.title ?? '某单标题', bodyText: overrides.bodyText ?? '正文四字',
        contentHash: '', writer: overrides.writer ?? 'publish-writer-molin', writerFallback: 0
      },
      ...(overrides.groupName === undefined ? {} : { groupName: overrides.groupName }),
      evidence: []
    } as never,
    traces: {},
    attempts: []
  }
}

let host: HTMLDivElement | null = null
let root: Root | null = null
function mount(props: Partial<PostGenNewsroomDetailProps> & Pick<PostGenNewsroomDetailProps, 'detail'>): HTMLDivElement {
  if (root !== null) act(() => { root?.unmount() })
  host?.remove()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const full = {
    resolveText,
    fallback: createElement('div', { className: 'legacy-eight' }, '旧八块'),
    ...props
  } as PostGenNewsroomDetailProps
  act(() => { root?.render(createElement(PostGenNewsroomDetail, full)) })
  return host
}
async function settle(): Promise<void> {
  await act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve() })
}
afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
})

describe('殿 postgen 详情：S1 同一 PostDetailPanel（复用内容槽）', () => {
  it('running/succeeded 且有 drafting/published 板块行：渲染同一 PostDetailPanel，不重复 .panel 壳', async () => {
    const el = mount({ detail: detailOf('succeeded'), source: sourceOf('published') })
    await settle()
    expect(el.querySelector('.we-newsroom.we-nr-host-detail')).not.toBeNull()
    expect(el.querySelector('.panel.detail')).toBeNull()
    expect(el.querySelector('.detail-body .kicker')?.textContent).toBe('已发成帖 · published')
    expect(el.querySelector('.detail-body h3')?.textContent).toBe('某单标题')
    expect(el.querySelector('.detail-body pre')?.textContent).toBe('正文四字')
    expect(el.querySelector('.detail-body')?.textContent ?? '').toContain('记录写手：墨鳞')
    expect(el.querySelector('.legacy-eight')).toBeNull()
    // 帖子详情不再列 11 棒流程（用户 04:13）。
    expect(el.querySelector('.flow')).toBeNull()
    expect(el.querySelector('.detail-body')?.textContent ?? '').not.toContain('一单 11 棒')
  })

  it('running 单详情同样不渲染 11 棒流程（当前棒只在舞台显示）', async () => {
    const el = mount({
      detail: detailOf('running', { currentStep: { index: 2, name: '三候选' } }),
      source: sourceOf('drafting')
    })
    await settle()
    expect(el.querySelector('.flow')).toBeNull()
    expect(el.querySelector('.detail-body .step.on')).toBeNull()
    expect(el.querySelector('.detail-body h3')?.textContent).toBe('某单标题')
  })

  it('没有板块行或板块行不是 drafting/published：回退旧八块内容', async () => {
    const el = mount({ detail: detailOf('succeeded'), source: null })
    await settle()
    expect(el.querySelector('.legacy-eight')?.textContent).toBe('旧八块')
    expect(el.querySelector('.detail-body')).toBeNull()

    act(() => { root?.unmount() })
    root = null
    const other = mount({ detail: detailOf('succeeded'), source: sourceOf('reviewable') })
    await settle()
    expect(other.querySelector('.legacy-eight')?.textContent).toBe('旧八块')
  })

  it('读不到板块帖：走错误态 + 重试，不回退旧八块；重试成功显示新详情', async () => {
    let calls = 0
    const el = mount({
      detail: detailOf('running', { currentStep: { index: 0, name: '初判' } }),
      readSource: async () => {
        calls += 1
        if (calls === 1) throw new Error('post board down')
        return sourceOf('drafting')
      }
    })
    await settle()
    expect(el.querySelector('.state-view[data-state="error"]')).not.toBeNull()
    expect(el.querySelector('.detail-body')?.textContent ?? '').toContain('这一单的详情这次没读到')
    expect(el.querySelector('.legacy-eight')).toBeNull()
    const retry = el.querySelector('.state-view__action') as HTMLButtonElement
    act(() => { retry.click() })
    await settle()
    expect(el.querySelector('.detail-body h3')?.textContent).toBe('某单标题')
    expect(el.querySelector('.legacy-eight')).toBeNull()
    expect(calls).toBe(2)
  })
})
