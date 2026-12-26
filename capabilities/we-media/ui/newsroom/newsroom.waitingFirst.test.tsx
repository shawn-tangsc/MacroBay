// @vitest-environment happy-dom
/**
 * 两个门禁修复的定向用例：
 * 1. `check-async-initial-state`：候选详情初态必须是 loading，挂载首帧不落 empty/error；
 * 2. `check-state-content-ternary`：工作记录与在编订单按数据长度渲染内容，不用状态位藏内容。
 */
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'

import { afterEach, describe, expect, it } from 'vitest'

import type { NewsroomReadClient } from '../read/newsroomReadClient'
import { WorkLogPanel } from './WorkLogPanel'
import { WritingPanel } from './WritingPanel'
import { useNewsroomReads } from './useNewsroomReads'
import type {
  NewsroomBoardRow,
  NewsroomWorkLogEntry,
  NewsroomWorkLogState
} from './newsroomModel'
import { makeNewsroomTime } from './newsroomTime'
import { resolveNewsroomKeyText } from './newsroomTextRuntime'

const t = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveNewsroomKeyText('zh-CN', key, params)
const time = makeNewsroomTime('UTC', 'zh-CN')

let host: HTMLDivElement | null = null
let root: ReturnType<typeof createRoot> | null = null

function renderElement(element: ReactElement): HTMLDivElement {
  if (root !== null) {
    act(() => { root?.unmount() })
    root = null
  }
  host?.remove()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(element) })
  return host
}

afterEach(() => {
  if (root !== null) {
    act(() => { root?.unmount() })
    root = null
  }
  host?.remove()
  host = null
})

const workLogEntry: NewsroomWorkLogEntry = {
  seq: 1,
  workKey: 'w1',
  occurredAt: '2026-12-23T06:00:00.000Z',
  actorKey: 'zodiac-snake',
  status: 'succeeded',
  title: '写完了'
}

const writingRow: NewsroomBoardRow = {
  postId: 'post-1',
  boardState: 'drafting',
  title: '在编标题',
  bodyChars: 4,
  updatedAt: '2026-12-22T10:00:00.000Z',
  createdAt: '2026-12-22T09:00:00.000Z'
}

function DetailStateProbe(props: Readonly<{ client: NewsroomReadClient; seen: string[] }>): ReactElement {
  const reads = useNewsroomReads(props.client)
  props.seen.push(reads.candidateDetail.state)
  return <div data-probe={reads.candidateDetail.state} />
}

describe('新闻编辑部：门禁修复（初值 loading / 内容按数据渲染）', () => {
  it('候选详情挂载首帧是 loading，未选中候选后才落 empty（不先闪终态）', () => {
    const pending = new Promise<never>(() => {})
    const client: NewsroomReadClient = {
      listBoard: () => pending,
      postDetail: () => pending,
      listRuntime: () => pending
    }
    const seen: string[] = []
    const el = renderElement(createElement(DetailStateProbe, { client, seen }))
    expect(seen[0]).toBe('loading')
    expect(el.querySelector('[data-probe]')?.getAttribute('data-probe')).toBe('empty')
  })

  it('WorkLogPanel：有行就渲染内容，状态位是 loading 也不藏行', () => {
    const state = { state: 'loading', rows: [workLogEntry] } as unknown as NewsroomWorkLogState
    const el = renderElement(createElement(WorkLogPanel, {
      state,
      resolveText: t,
      time,
      onRetry: () => undefined
    }))
    expect(el.querySelectorAll('#workLogPanel .worklog-row')).toHaveLength(1)
    expect(el.querySelector('#workLogPanel .worklog-row .wr-msg')?.textContent).toBe('写完了')
    expect(el.querySelector('#workLogPanel .loading-state')).toBeNull()
  })

  it('WritingPanel：有行就渲染内容，状态位是 loading 也不藏卡片', () => {
    const state = { state: 'loading', rows: [writingRow] } as unknown as Parameters<typeof WritingPanel>[0]['state']
    const el = renderElement(createElement(WritingPanel, {
      state,
      onSelect: () => undefined,
      onRetry: () => undefined,
      resolveText: t,
      time
    }))
    expect(el.querySelectorAll('#writingGrid .hot-card')).toHaveLength(1)
    expect(el.querySelector('#writingGrid .hot-card .title')?.textContent).toBe('在编标题')
    expect(el.querySelector('#writingGrid .loading-state')).toBeNull()
  })

  it('无行时仍按状态区分 loading / error / empty', () => {
    const loadingEl = renderElement(createElement(WritingPanel, {
      state: { state: 'loading' },
      onSelect: () => undefined,
      onRetry: () => undefined,
      resolveText: t,
      time
    }))
    expect(loadingEl.querySelectorAll('#writingGrid .loading-state')).toHaveLength(1)

    const errorEl = renderElement(createElement(WorkLogPanel, {
      state: { state: 'error' },
      resolveText: t,
      time,
      onRetry: () => undefined
    }))
    expect(errorEl.querySelector('#workLogPanel .state-view[data-state="error"]')).not.toBeNull()

    const emptyEl = renderElement(createElement(WorkLogPanel, {
      state: { state: 'ready', rows: [] },
      resolveText: t,
      time,
      onRetry: () => undefined
    }))
    expect(emptyEl.querySelector('#workLogPanel .state-view[data-state="empty"]')).not.toBeNull()
  })
})
