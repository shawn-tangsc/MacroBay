// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PostBoardListResult, PostBoardListRow } from '../../contracts/postBoardList'
import type { PostRunSource } from '../../contracts/postRunSource'
import type { CandidateBoardData, CandidateBoardRow, CandidateDetail } from '../../contracts/candidate'
import type { CandidateDirectStartResult, NewsroomReadClient } from '../read/newsroomReadClient'
import type { PostGenDetailClient } from '../read/postGenDetailClient'
import { NewsroomScreen } from './NewsroomScreen'
import { NewsroomSurface } from './NewsroomSurface'
import type { NewsroomRunningOrder, NewsroomRuntimeRead } from './newsroomModel'
import { resolveNewsroomKeyText } from './newsroomTextRuntime'
import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import type { WorkLogDetail } from '@platform/agent-hall'
import { POST_RUN_TEXT } from '../postRunDetail/postRunDetailText'
import { POST_GEN_DETAIL_COPY_KEYS } from '../postGenerationDetail/postGenerationDetailCopyKeys'
import { ToastHost } from '@platform/ui/components/toast'

const originalMatchMedia = window.matchMedia
const originalGetContext = HTMLCanvasElement.prototype.getContext

function stubReducedMotion(matches: boolean): void {
  window.matchMedia = ((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia
}

let host: HTMLDivElement | null = null
let root: Root | null = null
const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveNewsroomKeyText('zh-CN', key, params)

function renderElement(element: ReturnType<typeof createElement>): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(createElement(ToastHost, null, element)) })
  return host
}

function resetRendered(): void {
  if (root !== null) {
    act(() => { root?.unmount() })
    root = null
  }
  if (host !== null) {
    host.remove()
    host = null
  }
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 10; index += 1) await Promise.resolve()
  })
}

function row(overrides: Partial<PostBoardListRow>): PostBoardListRow {
  return {
    postId: 'post-1',
    boardState: 'published',
    title: '标题',
    bodyChars: 2,
    updatedAt: '2026-12-22T10:00:00.000Z',
    createdAt: '2026-12-22T09:00:00.000Z',
    ...overrides
  }
}

function sourceOf(rowValue: PostBoardListRow, options: Readonly<{
  title?: string
  bodyText?: string
  writer?: string
  groupName?: string
  updatedAt?: string
}> = {}): PostRunSource {
  const state = rowValue.boardState === 'published' ? 'published' : rowValue.boardState === 'ready' ? 'ready' : 'writing'
  const bodyText = options.bodyText ?? ''
  const post = {
    postId: rowValue.postId,
    groupFallback: 0,
    state,
    boardState: rowValue.boardState,
    currentVersion: 1,
    ...(options.groupName === undefined && rowValue.groupName === undefined ? {} : { groupName: options.groupName ?? rowValue.groupName }),
    updatedAt: Date.parse(options.updatedAt ?? rowValue.updatedAt),
    bodyChars: [...bodyText].length,
    version: {
      version: 1,
      title: options.title ?? rowValue.title,
      bodyText,
      contentHash: '',
      ...(options.writer === undefined ? {} : { writer: options.writer }),
      writerFallback: 0
    },
    evidence: []
  }
  return { post: post as never, traces: {}, attempts: [] }
}

function clientOf(input: Readonly<{
  rows?: readonly PostBoardListRow[]
  counts?: { drafting: number; ready: number; published: number }
  runtime?: NewsroomRuntimeRead | (() => Promise<NewsroomRuntimeRead>)
  details?: ReadonlyMap<string, PostRunSource | null | 'throw'>
  board?: () => Promise<PostBoardListResult>
  candidateBoard?: NewsroomReadClient['candidateBoard']
  candidateDetail?: NewsroomReadClient['candidateDetail']
  subscribeEvents?: NewsroomReadClient['subscribeEvents']
  listWorkLogs?: NewsroomReadClient['listWorkLogs']
  postGenDetail?: PostGenDetailClient
  sendPost?: NewsroomReadClient['sendPost']
}>): NewsroomReadClient {
  const rows = input.rows ?? []
  const runtimeSource = input.runtime
  const details = input.details ?? new Map<string, PostRunSource | null | 'throw'>()
  return {
    listBoard: async () => input.board !== undefined
      ? input.board()
      : { state: 'available', rows, counts: input.counts ?? {
        drafting: rows.filter((entry) => entry.boardState === 'drafting').length,
        ready: rows.filter((entry) => entry.boardState === 'ready').length,
        published: rows.filter((entry) => entry.boardState === 'published').length
      } },
    postDetail: async (postId) => {
      const source = details.get(postId)
      if (source === 'throw') throw new Error('detail down')
      return source ?? null
    },
    listRuntime: async () => {
      if (typeof runtimeSource === 'function') return runtimeSource()
      return runtimeSource ?? { state: 'available', orders: [] }
    },
    candidateBoard: input.candidateBoard ?? (async () => ({
      state: 'available' as const,
      board: {
        pools: {
          material: { items: [], counts: { writable: 0, total: 0 } },
          view: { items: [], counts: { writable: 0, total: 0 } }
        },
        gateStrip: [], recentDecision: null
      }
    })),
    ...(input.candidateDetail === undefined ? {} : { candidateDetail: input.candidateDetail }),
    ...(input.subscribeEvents === undefined ? {} : { subscribeEvents: input.subscribeEvents }),
    ...(input.listWorkLogs === undefined ? {} : { listWorkLogs: input.listWorkLogs }),
    ...(input.postGenDetail === undefined ? {} : { postGenDetail: input.postGenDetail }),
    ...(input.sendPost === undefined ? {} : { sendPost: input.sendPost })
  }
}

function renderPage(client: NewsroomReadClient): HTMLDivElement {
  return renderElement(createElement(NewsroomScreen, {
    resolveText: resolveZh,
    client,
    formatTime: (iso: string) => `FMT(${iso})`
  }))
}

const publishedA = row({ postId: 'post-pub-a', title: '已发标题 A', bodyChars: 4, updatedAt: '2026-12-22T12:00:00.000Z' })
const publishedMonkey = row({ postId: 'post-pub-monkey', title: '另一篇帖子', groupName: '发稿·申猴重点舆情', updatedAt: '2026-12-22T11:00:00.000Z' })
const draftEmpty = row({ postId: 'post-draft-empty', boardState: 'drafting', title: '', bodyChars: 0, updatedAt: '2026-12-22T13:00:00.000Z' })
const draftBody = row({ postId: 'post-draft-body', boardState: 'drafting', title: '在编标题', bodyChars: 4, updatedAt: '2026-12-22T09:00:00.000Z' })

function detailedRows(): { rows: readonly PostBoardListRow[]; details: Map<string, PostRunSource> } {
  const rows = [publishedA, publishedMonkey, draftEmpty, draftBody]
  const details = new Map<string, PostRunSource>([
    [publishedA.postId, sourceOf(publishedA, { bodyText: '已发正文', writer: 'publish-writer-molin' })],
    [publishedMonkey.postId, sourceOf(publishedMonkey, { bodyText: '正文', groupName: '发稿·申猴重点舆情' })],
    [draftEmpty.postId, sourceOf(draftEmpty, {})],
    [draftBody.postId, sourceOf(draftBody, { bodyText: '在编正文' })]
  ])
  return { rows, details }
}

beforeEach(() => {
  vi.useFakeTimers()
  stubReducedMotion(false)
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
})

describe('巳蛇 · 新闻编辑部实时刷新（殿事件 + 焦点/可见性恢复）', () => {
  const liveRunning: NewsroomRunningOrder = {
    workKey: 'postgen:run-live', occurredAt: '2026-12-23T07:33:58.000Z',
    title: '运行单真实标题', currentStep: { index: 2, name: '三候选' }, schema: 4
  }
  const emptyBoard: CandidateBoardData = {
    pools: {
      material: { items: [], counts: { writable: 0, total: 0 } },
      view: { items: [], counts: { writable: 0, total: 0 } }
    },
    gateStrip: [],
    recentDecision: null
  }

  function liveClient(input: {
    runtime: () => Promise<NewsroomRuntimeRead>
    board: () => Promise<PostBoardListResult>
    candidateBoard?: NewsroomReadClient['candidateBoard']
    subscribeEvents?: NewsroomReadClient['subscribeEvents']
  }): NewsroomReadClient {
    return {
      listBoard: input.board,
      postDetail: async () => null,
      listRuntime: input.runtime,
      ...(input.candidateBoard === undefined ? {} : { candidateBoard: input.candidateBoard }),
      ...(input.subscribeEvents === undefined ? {} : { subscribeEvents: input.subscribeEvents })
    }
  }

  it('事件突发防抖只重读一次；running 行出现后班组/交接卡/状态行按真实当前棒显示；不建 setInterval', async () => {
    const intervalSpy = vi.spyOn(globalThis, 'setInterval')
    let runtimeCalls = 0
    let boardCalls = 0
    let candidateCalls = 0
    let runtimeOrders: NewsroomRuntimeRead = { state: 'available', orders: [] }
    let emit: (() => void) | undefined
    const client = liveClient({
      runtime: async () => { runtimeCalls += 1; return runtimeOrders },
      board: async () => {
        boardCalls += 1
        return boardCalls === 1
          ? { state: 'available', rows: [], counts: { drafting: 0, ready: 0, published: 0 } }
          : {
              state: 'available',
              rows: [row({ postId: 'postgen:run-live', boardState: 'drafting', title: '', bodyChars: 0 })],
              counts: { drafting: 1, ready: 0, published: 0 }
            }
      },
      candidateBoard: async () => { candidateCalls += 1; return { state: 'available', board: emptyBoard } },
      subscribeEvents: (handler) => { emit = handler; return () => { emit = undefined } }
    })
    const el = renderPage(client)
    await settle()
    expect(el.querySelector('.top .pills')?.textContent ?? '').toContain('IDLE · 班组待命')
    expect(runtimeCalls).toBe(1)
    expect(boardCalls).toBe(1)
    expect(candidateCalls).toBe(2)

    runtimeOrders = { state: 'available', orders: [liveRunning] }
    act(() => { emit?.(); emit?.(); emit?.() })
    expect(runtimeCalls).toBe(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(runtimeCalls).toBe(2)
    expect(boardCalls).toBe(2)
    expect(candidateCalls).toBe(4)
    expect(el.querySelector('.top .pills')?.textContent ?? '').toContain('BUSY · 1 单在跑')
    expect(el.querySelector('.handoff .hc-title')?.textContent).toBe('运行单真实标题')
    expect(el.querySelector('.handoff .hc-step')?.textContent).toBe('【三候选】3/8')
    expect(el.querySelector('#snakeStatus')?.textContent ?? '').toContain('盯单 墨鳞【三候选】')
    expect(el.querySelector('#dispatch')?.textContent ?? '').toContain('调度中')
    expect(el.querySelector('.ws[data-id="mo"]')?.getAttribute('data-busy')).toBe('true')
    expect(intervalSpy).not.toHaveBeenCalled()
    intervalSpy.mockRestore()
    act(() => { root?.unmount() })
    root = null
  })

  it('隐藏/不活动时不因事件重读；切回活动补读一次；focus 与 visibility 恢复各重读一次；卸载清订阅与定时器', async () => {
    let runtimeCalls = 0
    let boardCalls = 0
    let emit: (() => void) | undefined
    let offCalls = 0
    const client = liveClient({
      runtime: async () => { runtimeCalls += 1; return { state: 'available', orders: [] } },
      board: async () => { boardCalls += 1; return { state: 'available', rows: [], counts: { drafting: 0, ready: 0, published: 0 } } },
      subscribeEvents: (handler) => { emit = handler; return () => { offCalls += 1; emit = undefined } }
    })
    const screen = (active: boolean) => createElement(PageActivationProvider, {
      active,
      children: createElement(NewsroomScreen, {
        resolveText: resolveZh,
        client,
        formatTime: (iso: string) => `FMT(${iso})`
      })
    })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => { root?.render(createElement(ToastHost, null, screen(false))) })
    await settle()
    expect(runtimeCalls).toBe(1)
    expect(boardCalls).toBe(1)
    // 隐藏页收到事件/焦点：不重读。
    act(() => { emit?.(); window.dispatchEvent(new Event('focus')) })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(runtimeCalls).toBe(1)
    expect(boardCalls).toBe(1)

    // 切回活动：补读一次。
    act(() => { root?.render(createElement(ToastHost, null, screen(true))) })
    await settle()
    expect(runtimeCalls).toBe(2)
    expect(boardCalls).toBe(2)

    // 窗口焦点回来：重读一次。
    act(() => { window.dispatchEvent(new Event('focus')) })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(runtimeCalls).toBe(3)
    expect(boardCalls).toBe(3)

    // 文档隐藏 → 收到事件不重读；可见恢复 → 补读一次。
    const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    try {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      act(() => { document.dispatchEvent(new Event('visibilitychange')) })
      await settle()
      act(() => { emit?.() })
      await act(async () => { await vi.advanceTimersByTimeAsync(250) })
      await settle()
      expect(runtimeCalls).toBe(3)
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
      act(() => { document.dispatchEvent(new Event('visibilitychange')) })
      await act(async () => { await vi.advanceTimersByTimeAsync(250) })
      await settle()
      expect(runtimeCalls).toBe(4)
    } finally {
      if (originalVisibility !== undefined) Object.defineProperty(document, 'visibilityState', originalVisibility)
    }

    // 卸载：退订、清掉未触发的合并窗口，之后不再重读。
    act(() => { emit?.() })
    act(() => { root?.unmount() })
    root = null
    expect(offCalls).toBe(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    expect(runtimeCalls).toBe(4)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('S4 D1：候选池刷新/切换后校验选中', () => {
  const cand = (id: string, pool: 'material' | 'view' = 'material'): CandidateBoardRow => ({
    id, pool, contentKind: 'text', text: `候选 ${id}`,
    sourceKind: 'external', sourceLabel: 'Binance', sourceState: 'ok',
    providerKind: 'module', providerId: 'module:news', providerLabel: '新闻模块',
    enteredAt: 1_767_000_000_000, status: 'pooled', canWrite: 'writable',
    validityKind: 'none', imageState: 'none', writable: true, validityState: 'ok',
    createdAt: 1_767_000_000_000, updatedAt: 1_767_000_000_000
  })
  const boardOf = (material: readonly CandidateBoardRow[], view: readonly CandidateBoardRow[] = []) => ({
    state: 'available' as const,
    board: {
      pools: {
        material: { items: material, counts: { writable: material.length, total: material.length } },
        view: { items: view, counts: { writable: view.length, total: view.length } }
      },
      gateStrip: [], recentDecision: null
    }
  })
  const detailOf = (rowValue: CandidateBoardRow): CandidateDetail => ({ ...rowValue, decisions: [], recentDecision: null, scoreFresh: false, score: undefined })

  function candidateClient(input: {
    rows?: readonly PostBoardListRow[]
    board: () => Promise<ReturnType<typeof boardOf> | { state: 'unavailable'; reasonCode: string }>
    detail?: (id: string) => Promise<{ state: 'available'; candidate: CandidateDetail | null }>
    start?: (id: string) => Promise<CandidateDirectStartResult>
  }): { client: NewsroomReadClient; emit: () => void } {
    let emit: (() => void) | undefined
    const rows = input.rows ?? []
    const client: NewsroomReadClient = {
      listBoard: async () => ({ state: 'available', rows, counts: {
        drafting: rows.filter((entry) => entry.boardState === 'drafting').length,
        ready: rows.filter((entry) => entry.boardState === 'ready').length,
        published: rows.filter((entry) => entry.boardState === 'published').length
      } }),
      postDetail: async (postId) => {
        const found = rows.find((entry) => entry.postId === postId)
        return found === undefined ? null : sourceOf(found, { bodyText: '正文' })
      },
      listRuntime: async () => ({ state: 'available', orders: [] }),
      candidateBoard: async () => await input.board() as never,
      candidateDetail: input.detail ?? (async (id) => ({ state: 'available' as const, candidate: detailOf(cand(id)) })),
      ...(input.start === undefined ? {} : { postGenerationCandidate: input.start }),
      subscribeEvents: (handler) => { emit = handler; return () => { emit = undefined } }
    }
    return { client, emit: () => { emit?.() } }
  }

  it('被挑走/过期/作废（池刷新后选中 id 不在池里）→ 清选中、清旧详情并切最新已发；无已发则空态', async () => {
    const pub = row({ postId: 'post-pub-latest', boardState: 'published', title: '最新已发', bodyChars: 2 })
    let material: CandidateBoardRow[] = [cand('cand-a'), cand('cand-b')]
    const { client, emit } = candidateClient({ rows: [pub], board: async () => boardOf(material) })
    const el = renderPage(client)
    await settle()
    act(() => { (el.querySelector('#matPool .cand[data-i="0"]') as HTMLButtonElement).click() })
    await settle()
    expect(el.querySelector('#detail .cand-detail')).not.toBeNull()

    material = [cand('cand-b')]
    act(() => { emit() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(el.querySelector('#detail .cand-detail')).toBeNull()
    expect(el.querySelector('#detail .kicker')?.textContent).toBe('已发成帖 · published')

    // 无已发：清选中后落回空态，不停留在旧候选。
    resetRendered()
    material = [cand('cand-c')]
    const none = candidateClient({ rows: [], board: async () => boardOf(material) })
    const el2 = renderPage(none.client)
    await settle()
    act(() => { (el2.querySelector('#matPool .cand[data-i="0"]') as HTMLButtonElement).click() })
    await settle()
    expect(el2.querySelector('#detail .cand-detail')).not.toBeNull()
    material = []
    act(() => { none.emit() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(el2.querySelector('#detail .cand-detail')).toBeNull()
    expect(el2.textContent ?? '').toContain('点选候选素材、候选观点、在编订单或成稿/已发帖子，查看详情')
  })

  it('真实池从空到有候选（real empty → real）→ 显示真实卡，无示例残留', async () => {
    let material: CandidateBoardRow[] = []
    const { client, emit } = candidateClient({ rows: [], board: async () => boardOf(material) })
    const el = renderPage(client)
    await settle()
    expect(el.querySelector('#matPool .state-view[data-state="empty"]')?.textContent).toContain('还没有候选素材')
    expect(el.querySelectorAll('#matPool .cand')).toHaveLength(0)
    expect(el.textContent ?? '').not.toContain('演示数据')

    material = [cand('cand-real')]
    act(() => { emit() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(el.querySelectorAll('#matPool .cand')).toHaveLength(1)
    expect(el.querySelector('#matPool .cand .cand-text')?.textContent).toBe('候选 cand-real')
    expect(el.querySelector('#matPool .state-view[data-state="empty"]')).toBeNull()
    expect(el.querySelector('#detail .cand-detail')).toBeNull()
    expect(el.textContent ?? '').toContain('点选候选素材、候选观点、在编订单或成稿/已发帖子，查看详情')
  })

  it('池读不到时静默保留已有列表与选中详情，不把池整块换成错误态', async () => {
    let fail = false
    const { client, emit } = candidateClient({
      rows: [],
      board: async () => fail
        ? { state: 'unavailable' as const, reasonCode: 'candidate-board-unreadable' }
        : boardOf([cand('cand-stay')])
    })
    const el = renderPage(client)
    await settle()
    act(() => { (el.querySelector('#matPool .cand[data-i="0"]') as HTMLButtonElement).click() })
    await settle()
    expect(el.querySelector('#detail .cand-detail')).not.toBeNull()

    // 刷新后仍在池：保持选中与详情。
    act(() => { emit() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(el.querySelector('#detail .cand-detail')).not.toBeNull()

    // 池读不到：保留已有列表与选中详情（读不到不等于没有），不整块清成错误态。
    fail = true
    act(() => { emit() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(el.querySelector('#detail .cand-detail')).not.toBeNull()
    expect(el.querySelectorAll('#matPool .cand')).toHaveLength(1)
    expect(el.querySelector('#matPool .state-view[data-state="error"]')).toBeNull()
    const stale = el.querySelector('.mat-panel .refresh-stale')
    expect(stale?.textContent ?? '').toContain('没读到最新，显示的是上一次结果')
    fail = false
    act(() => { (stale?.querySelector('button') as HTMLButtonElement | null)?.click() })
    await settle()
    expect(el.querySelector('.mat-panel .refresh-stale')).toBeNull()
    expect(el.querySelectorAll('#matPool .cand')).toHaveLength(1)
  })

  it('旧详情请求晚到不得覆盖已清状态（in-flight 竞态保护）', async () => {
    let material: CandidateBoardRow[] = [cand('cand-slow')]
    let resolveDetail: ((value: { state: 'available'; candidate: CandidateDetail | null }) => void) | undefined
    const { client, emit } = candidateClient({
      rows: [],
      board: async () => boardOf(material),
      detail: () => new Promise((resolve) => { resolveDetail = resolve })
    })
    const el = renderPage(client)
    await settle()
    act(() => { (el.querySelector('#matPool .cand[data-i="0"]') as HTMLButtonElement).click() })
    await settle()
    expect(el.querySelector('#detail .loading-state')).not.toBeNull()

    material = []
    act(() => { emit() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(el.querySelector('#detail .cand-detail')).toBeNull()

    act(() => { resolveDetail?.({ state: 'available', candidate: detailOf(cand('cand-slow')) }) })
    await settle()
    expect(el.querySelector('#detail .cand-detail')).toBeNull()
    expect(el.textContent ?? '').toContain('点选候选素材、候选观点、在编订单或成稿/已发帖子，查看详情')
  })

  it('新候选入池排到首位后，仍在池的选中项保持且详情编号同步为卡片当前编号', async () => {
    let material: CandidateBoardRow[] = [cand('cand-old')]
    const { client, emit } = candidateClient({ rows: [], board: async () => boardOf(material) })
    const el = renderPage(client)
    await settle()
    act(() => { (el.querySelector('#matPool .cand[data-i="0"]') as HTMLButtonElement).click() })
    await settle()
    expect(el.querySelector('#detail .cd-pos')?.textContent).toContain('1 / 1')
    expect(el.querySelector('#detail .cand-detail .cand-no')?.textContent)
      .toBe(el.querySelector('#matPool .cand[data-i="0"] .cand-no')?.textContent)

    material = [cand('cand-new'), cand('cand-old')]
    act(() => { emit() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    // 选中的仍是旧候选：卡片现在在第 2 位，详情编号与卡片一致。
    expect(el.querySelector('#matPool .cand[data-i="0"] .cand-text')?.textContent).toBe('候选 cand-new')
    expect(el.querySelector('#matPool .cand[data-i="1"] .cand-text')?.textContent).toBe('候选 cand-old')
    expect(el.querySelector('#detail .cd-pos')?.textContent).toContain('2 / 2')
    expect(el.querySelector('#detail .cand-detail .cand-no')?.textContent)
      .toBe(el.querySelector('#matPool .cand[data-i="1"] .cand-no')?.textContent)
  })

  it('§A82 按分重排：渲染顺序＝读口 items 顺序、卡号按新下标重排、选中与右键仍是同一候选、两宿主一致', async () => {
    const started: string[] = []
    let material: CandidateBoardRow[] = [cand('cand-high'), cand('cand-low'), cand('cand-unrated')]
    let view: CandidateBoardRow[] = [cand('view-high', 'view'), cand('view-low', 'view')]
    const { client, emit } = candidateClient({
      rows: [],
      board: async () => boardOf(material, view),
      start: async (id) => { started.push(id); return { ok: true, code: 'started' } }
    })
    const el = renderPage(client)
    await settle()
    const textsOf = (root: HTMLElement, pool: 'matPool' | 'viewPool'): string[] =>
      [...root.querySelectorAll(`#${pool} .cand .cand-text`)].map((node) => node.textContent ?? '')
    const numbersOf = (root: HTMLElement, pool: 'matPool' | 'viewPool'): string[] =>
      [...root.querySelectorAll(`#${pool} .cand .cand-no`)].map((node) => node.textContent ?? '')
    // 渲染顺序严格等于读口 items 顺序；卡号按当前下标从 01 重排。
    expect(textsOf(el, 'matPool')).toEqual(['候选 cand-high', '候选 cand-low', '候选 cand-unrated'])
    expect(numbersOf(el, 'matPool')).toEqual(['素 01', '素 02', '素 03'])
    expect(textsOf(el, 'viewPool')).toEqual(['候选 view-high', '候选 view-low'])
    expect(numbersOf(el, 'viewPool')).toEqual(['观 01', '观 02'])

    // 选中有分之外的第二张（cand-low），详情显示池内第 2 / 3 条。
    act(() => { (el.querySelector('#matPool .cand[data-i="1"]') as HTMLButtonElement).click() })
    await settle()
    expect(el.querySelector('#detail .cd-pos')?.textContent).toContain('2 / 3')

    // 补评分后读口按新顺序返回（cand-low 升到第一）：选中仍是同一候选，卡号与详情编号同步。
    material = [cand('cand-low'), cand('cand-high'), cand('cand-unrated')]
    act(() => { emit() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(textsOf(el, 'matPool')).toEqual(['候选 cand-low', '候选 cand-high', '候选 cand-unrated'])
    expect(numbersOf(el, 'matPool')).toEqual(['素 01', '素 02', '素 03'])
    const selectedCard = el.querySelector('#matPool .cand[data-i="0"]') as HTMLButtonElement
    expect(selectedCard.querySelector('.cand-text')?.textContent).toBe('候选 cand-low')
    expect(selectedCard.getAttribute('aria-pressed')).toBe('true')
    expect(el.querySelector('#detail .cd-pos')?.textContent).toContain('1 / 3')
    expect(el.querySelector('#detail .cand-detail .cand-no')?.textContent)
      .toBe(selectedCard.querySelector('.cand-no')?.textContent)

    // 右键仍针对同一候选 id（cand-low），不是按位置取第一张。
    act(() => { selectedCard.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 60 })) })
    const menuItem = document.querySelector<HTMLElement>('[data-context-menu] [role="menuitem"]')
    expect(menuItem?.textContent).toBe('生成帖子')
    act(() => { menuItem?.click() })
    await settle()
    expect(started).toEqual(['cand-low'])

    // 殿 surface 共用同一份 CandidatePools：同一读口顺序。
    resetRendered()
    const surfaceClient = candidateClient({ rows: [], board: async () => boardOf([cand('cand-low'), cand('cand-high')]) }).client
    const surface = renderElement(createElement(NewsroomSurface, { onClose: vi.fn(), client: surfaceClient }))
    await settle()
    expect(textsOf(surface, 'matPool')).toEqual(['候选 cand-low', '候选 cand-high'])
    expect(numbersOf(surface, 'matPool')).toEqual(['素 01', '素 02'])
  })
  it('点击生成后静默刷新不进入 loading，已有列表/选中/详情保留，新数据到达原地更新', async () => {
    let materialNow: CandidateBoardRow[] = [cand('cand-use'), cand('cand-other')]
    const viewRows: CandidateBoardRow[] = [cand('view-one', 'view')]
    const pub = row({ postId: 'post-pub-live', boardState: 'published', title: '已发标题', bodyChars: 2 })
    const draft = row({ postId: 'post-draft-live', boardState: 'drafting', title: '在编标题', bodyChars: 2 })
    const workItem = { seq: 2, workKey: 'postgen:work', occurredAt: '2026-12-25T08:00:00.000Z', actorKey: 'zodiac-snake', status: 'succeeded', title: '已完成一单' }
    let gate: (() => void) | undefined
    let pending = false
    const waitGate = new Promise<void>((resolve) => { gate = resolve })
    const client: NewsroomReadClient = {
      listBoard: async () => {
        if (pending) await waitGate
        return { state: 'available', rows: [pub, draft], counts: { drafting: 1, ready: 0, published: 1 } }
      },
      postDetail: async (postId) => postId === pub.postId ? sourceOf(pub, { bodyText: '已发正文' }) : postId === draft.postId ? sourceOf(draft, { bodyText: '在编正文' }) : null,
      listRuntime: async () => {
        if (pending) await waitGate
        return { state: 'available', orders: [] }
      },
      candidateBoard: async (input) => {
        if (pending) await waitGate
        const pool = input?.pool ?? 'material'
        const items = pool === 'material' ? materialNow : viewRows
        return {
          state: 'available',
          board: {
            pools: {
              material: { items: pool === 'material' ? items : [], counts: { writable: (pool === 'material' ? items : []).length, total: (pool === 'material' ? items : []).length } },
              view: { items: pool === 'view' ? items : [], counts: { writable: (pool === 'view' ? items : []).length, total: (pool === 'view' ? items : []).length } }
            },
            gateStrip: [], recentDecision: null
          }
        }
      },
      candidateDetail: async (id) => ({ state: 'available', candidate: { ...(materialNow.find((row) => row.id === id) ?? cand(id)), decisions: [], recentDecision: null, scoreFresh: false, score: undefined } }),
      postGenerationCandidate: async () => ({ ok: true, code: 'started' }),
      listWorkLogs: async () => {
        if (pending) await waitGate
        return { state: 'available', items: [workItem] }
      }
    }
    const el = renderPage(client)
    await settle()
    expect(el.querySelectorAll('#matPool .cand')).toHaveLength(2)
    expect(el.querySelector('#workLogPanel .worklog-row')).not.toBeNull()
    act(() => { (el.querySelector('#matPool .cand[data-i="0"]') as HTMLButtonElement).click() })
    await settle()
    expect(el.querySelector('#detail .cand-detail')).not.toBeNull()

    pending = true
    const card = el.querySelector<HTMLButtonElement>('#matPool .cand[data-i="0"]')!
    act(() => { card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 60 })) })
    const menuItem = document.querySelector<HTMLElement>('[data-context-menu] [role="menuitem"]')
    act(() => { menuItem?.click() })
    await act(async () => { await Promise.resolve() })
    await settle()

    // 刷新在途：所有面板保持已有内容，不出现加载态、不清空选中/详情。
    expect(el.querySelectorAll('.loading-state')).toHaveLength(0)
    expect(el.querySelectorAll('.top .loading-spinner')).toHaveLength(0)
    expect(el.querySelectorAll('#matPool .cand')).toHaveLength(2)
    expect(el.querySelector('#matPool .cand[data-i="0"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(el.querySelector('#detail .cand-detail')).not.toBeNull()
    expect(el.querySelector('#workLogPanel .worklog-row')).not.toBeNull()
    expect(el.querySelector('#writingGrid .hot-card')).not.toBeNull()
    expect(el.querySelector('#pubList .news-item')).not.toBeNull()

    // 新数据到达：原地更新（起单后所选候选离池，选中落回默认最新已发），全程不经过 loading。
    materialNow = [cand('cand-other')]
    gate?.()
    await settle()
    expect(el.querySelectorAll('#matPool .cand')).toHaveLength(1)
    expect(el.querySelector('#detail .cand-detail')).toBeNull()
    expect(el.querySelector('#detail .detail-head h3')?.textContent ?? el.querySelector('#detail h3')?.textContent ?? '').toContain('已发标题')
    expect(el.querySelectorAll('.loading-state')).toHaveLength(0)
  })

  it('生成期间事件连续到来：200ms 合并只静默重读一次，期间不闪 loading、已有数据保留', async () => {
    let emit: (() => void) | undefined
    let calls = 0
    let gate: (() => void) | undefined
    let pending = false
    const waitGate = new Promise<void>((resolve) => { gate = resolve })
    const base = candidateClient({
      rows: [publishedA],
      board: async () => boardOf([cand('cand-live')])
    })
    const client: NewsroomReadClient = {
      ...base.client,
      listBoard: async () => {
        calls += 1
        if (pending) await waitGate
        return { state: 'available', rows: [publishedA], counts: { drafting: 0, ready: 0, published: 1 } }
      },
      listRuntime: async () => {
        if (pending) await waitGate
        return { state: 'available', orders: [] }
      },
      subscribeEvents: (handler) => { emit = handler; return () => { emit = undefined } }
    }
    const el = renderPage(client)
    await settle()
    const callsBefore = calls
    pending = true
    act(() => { emit?.(); emit?.(); emit?.() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(calls).toBe(callsBefore + 1)
    expect(el.querySelectorAll('.loading-state')).toHaveLength(0)
    expect(el.querySelectorAll('.top .loading-spinner')).toHaveLength(0)
    expect(el.querySelectorAll('#pubList .news-item')).toHaveLength(1)
    gate?.()
    await settle()
    expect(el.querySelectorAll('#pubList .news-item')).toHaveLength(1)
  })

  it('错误态点重试才显示加载态，重试成功后恢复真实数据', async () => {
    let boardCalls = 0
    let gate: (() => void) | undefined
    const waitGate = new Promise<void>((resolve) => { gate = resolve })
    const client: NewsroomReadClient = {
      listBoard: async () => {
        boardCalls += 1
        if (boardCalls === 1) return { state: 'unavailable', reasonCode: 'post-board-list-unavailable' }
        await waitGate
        return { state: 'available', rows: [publishedA], counts: { drafting: 0, ready: 0, published: 1 } }
      },
      postDetail: async () => sourceOf(publishedA, { bodyText: '已发正文' }),
      listRuntime: async () => ({ state: 'available', orders: [] }),
      candidateBoard: async () => ({
        state: 'available',
        board: {
          pools: {
            material: { items: [], counts: { writable: 0, total: 0 } },
            view: { items: [], counts: { writable: 0, total: 0 } }
          },
          gateStrip: [], recentDecision: null
        }
      })
    }
    const el = renderPage(client)
    await settle()
    expect(el.querySelectorAll('#writingGrid .state-view[data-state="error"]')).toHaveLength(1)
    const retry = el.querySelector('#writingGrid .state-view__action') as HTMLButtonElement
    act(() => { retry.click() })
    await settle()
    expect(el.querySelectorAll('#writingGrid .loading-state')).toHaveLength(1)
    expect(el.querySelectorAll('#pubList .loading-state')).toHaveLength(1)
    expect(el.querySelectorAll('.top .loading-spinner').length).toBeGreaterThan(0)
    gate?.()
    await settle()
    expect(el.querySelectorAll('#pubList .news-item')).toHaveLength(1)
    expect(el.querySelectorAll('.loading-state')).toHaveLength(0)
  })

  it('刷新失败（已有数据）：保留在编/已发/两池/工作记录并显示 stale 行与重试，重试静默成功清提示', async () => {
    let failBoard = false
    let failPool = false
    let failWork = false
    let emit: (() => void) | undefined
    const workItem = { seq: 1, workKey: 'postgen:w', occurredAt: '2026-12-25T08:00:00.000Z', actorKey: 'zodiac-snake', status: 'succeeded', title: '已完成一单' }
    const client: NewsroomReadClient = {
      listBoard: async () => failBoard
        ? { state: 'unavailable', reasonCode: 'post-board-list-unavailable' }
        : { state: 'available', rows: [publishedA], counts: { drafting: 0, ready: 0, published: 1 } },
      postDetail: async () => sourceOf(publishedA, { bodyText: '已发正文' }),
      listRuntime: async () => ({ state: 'available', orders: [] }),
      candidateBoard: async (input) => failPool
        ? { state: 'unavailable', reasonCode: 'candidate-board-unreadable' }
        : {
            state: 'available',
            board: {
              pools: {
                material: { items: input?.pool === 'view' ? [] : [cand('cand-stale')], counts: input?.pool === 'view' ? { writable: 0, total: 0 } : { writable: 1, total: 1 } },
                view: { items: input?.pool === 'view' ? [cand('view-stale', 'view')] : [cand('view-stale', 'view')], counts: { writable: 1, total: 1 } }
              },
              gateStrip: [], recentDecision: null
            }
          },
      candidateDetail: async (id) => ({ state: 'available', candidate: { ...cand(id), decisions: [], recentDecision: null, scoreFresh: false, score: undefined } }),
      listWorkLogs: async () => failWork
        ? { state: 'unavailable', reasonCode: 'worklog-unavailable' }
        : { state: 'available', items: [workItem] },
      subscribeEvents: (handler) => { emit = handler; return () => { emit = undefined } }
    }
    const el = renderPage(client)
    await settle()
    expect(el.querySelector('#pubList .news-item')).not.toBeNull()
    expect(el.querySelector('#workLogPanel .worklog-row')).not.toBeNull()
    expect(el.querySelectorAll('#matPool .cand')).toHaveLength(1)
    expect(el.querySelector('#detail h3')?.textContent).toBe('已发标题 A')

    failBoard = true
    failPool = true
    failWork = true
    act(() => { emit?.() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(el.querySelector('#pubList .news-item')).not.toBeNull()
    expect(el.querySelector('#workLogPanel .worklog-row')).not.toBeNull()
    expect(el.querySelectorAll('#matPool .cand')).toHaveLength(1)
    expect(el.querySelector('#writingGrid .state-view[data-state="error"]')).toBeNull()
    expect(el.querySelector('#pubList .state-view[data-state="error"]')).toBeNull()
    for (const selector of ['.hot-panel .refresh-stale', '.news-panel .refresh-stale', '.mat-panel .refresh-stale', '.view-panel .refresh-stale', '.worklog .refresh-stale']) {
      expect(el.querySelector(selector)?.textContent ?? '', selector).toContain('没读到最新，显示的是上一次结果')
    }
    expect(el.querySelector('.top .pills')?.textContent ?? '').toContain('发帖库 · 读不到')

    failBoard = false
    failPool = false
    failWork = false
    const retryBoardBtn = el.querySelector('.hot-panel .refresh-stale button') as HTMLButtonElement
    act(() => { retryBoardBtn.click() })
    await settle()
    expect(el.querySelectorAll('.hot-panel .refresh-stale')).toHaveLength(0)
    expect(el.querySelectorAll('.news-panel .refresh-stale')).toHaveLength(0)
    const retryWorkBtn = el.querySelector('.worklog .refresh-stale button') as HTMLButtonElement
    act(() => { retryWorkBtn.click() })
    await settle()
    expect(el.querySelector('.worklog .refresh-stale')).toBeNull()
  })

  it('刷新单飞：在途时新事件只记一次尾随，不并发；回来后最多补一次', async () => {
    let hold = false
    let active = 0
    let maxActive = 0
    let boardCalls = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    let emit: (() => void) | undefined
    const enter = async (): Promise<void> => {
      active += 1
      maxActive = Math.max(maxActive, active)
      if (hold) await gate
      active -= 1
    }
    const client: NewsroomReadClient = {
      listBoard: async () => { boardCalls += 1; await enter(); return { state: 'available', rows: [publishedA], counts: { drafting: 0, ready: 0, published: 1 } } },
      postDetail: async () => sourceOf(publishedA, { bodyText: '已发正文' }),
      listRuntime: async () => { await enter(); return { state: 'available', orders: [] } },
      candidateBoard: async () => { await enter(); return { state: 'available', board: { pools: { material: { items: [], counts: { writable: 0, total: 0 } }, view: { items: [], counts: { writable: 0, total: 0 } } }, gateStrip: [], recentDecision: null } } },
      listWorkLogs: async () => { await enter(); return { state: 'available', items: [] } },
      subscribeEvents: (handler) => { emit = handler; return () => { emit = undefined } }
    }
    const el = renderPage(client)
    await settle()
    expect(boardCalls).toBe(1)
    maxActive = 0
    hold = true
    act(() => { emit?.() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(boardCalls).toBe(2)
    expect(maxActive).toBeLessThanOrEqual(5)
    // 在途期间再来事件：只记尾随，不启动第二次并发刷新。
    act(() => { emit?.() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(boardCalls).toBe(2)
    // 第一次回来 → 补一次尾随刷新，仍不并发。
    hold = false
    release?.()
    await settle()
    expect(boardCalls).toBe(3)
    expect(el.querySelectorAll('.loading-state')).toHaveLength(0)
  })

  it('右详情只在选中变化或该行数据确实变化时重读，后台刷新不置 loading', async () => {
    let detailCalls = 0
    let rows: PostBoardListRow[] = [publishedA]
    let emit: (() => void) | undefined
    let gate: (() => void) | undefined
    let holdDetail = false
    const waitGate = new Promise<void>((resolve) => { gate = resolve })
    const client: NewsroomReadClient = {
      listBoard: async () => ({ state: 'available', rows, counts: { drafting: 0, ready: 0, published: 1 } }),
      postDetail: async (postId) => {
        detailCalls += 1
        if (holdDetail) await waitGate
        const rowValue = rows.find((entry) => entry.postId === postId) ?? publishedA
        return sourceOf(rowValue, { bodyText: '已发正文' })
      },
      listRuntime: async () => ({ state: 'available', orders: [] }),
      candidateBoard: async () => ({ state: 'available', board: { pools: { material: { items: [], counts: { writable: 0, total: 0 } }, view: { items: [], counts: { writable: 0, total: 0 } } }, gateStrip: [], recentDecision: null } }),
      subscribeEvents: (handler) => { emit = handler; return () => { emit = undefined } }
    }
    const el = renderPage(client)
    await settle()
    expect(detailCalls).toBe(1)
    // 事件刷新但 board 数据未变：不重读详情、不置 loading。
    act(() => { emit?.() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(detailCalls).toBe(1)
    expect(el.querySelectorAll('.loading-state')).toHaveLength(0)

    // 选中行数据变化（updatedAt/title 变）：后台重读但保持旧内容不置 loading。
    rows = [{ ...publishedA, title: '新标题', updatedAt: '2026-12-25T09:00:00.000Z' }]
    holdDetail = true
    act(() => { emit?.() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(detailCalls).toBe(2)
    expect(el.querySelectorAll('.loading-state')).toHaveLength(0)
    expect(el.querySelector('#detail h3')?.textContent).toBe('已发标题 A')
    holdDetail = false
    gate?.()
    await settle()
    expect(el.querySelector('#detail h3')?.textContent).toBe('新标题')
  })

  it('右详情后台重读失败保留旧内容并显示 stale 行，重试静默成功后清提示', async () => {
    let failDetail = false
    let rows: PostBoardListRow[] = [publishedA]
    let emit: (() => void) | undefined
    const client: NewsroomReadClient = {
      listBoard: async () => ({ state: 'available', rows, counts: { drafting: 0, ready: 0, published: 1 } }),
      postDetail: async (postId) => {
        if (failDetail) throw new Error('detail down')
        const rowValue = rows.find((entry) => entry.postId === postId) ?? publishedA
        return sourceOf(rowValue, { bodyText: '已发正文' })
      },
      listRuntime: async () => ({ state: 'available', orders: [] }),
      candidateBoard: async () => ({ state: 'available', board: { pools: { material: { items: [], counts: { writable: 0, total: 0 } }, view: { items: [], counts: { writable: 0, total: 0 } } }, gateStrip: [], recentDecision: null } }),
      subscribeEvents: (handler) => { emit = handler; return () => { emit = undefined } }
    }
    const el = renderPage(client)
    await settle()
    expect(el.querySelector('#detail h3')?.textContent).toBe('已发标题 A')
    rows = [{ ...publishedA, title: '新标题', updatedAt: '2026-12-25T09:30:00.000Z' }]
    failDetail = true
    act(() => { emit?.() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(el.querySelector('#detail h3')?.textContent).toBe('已发标题 A')
    expect(el.querySelector('#detail .refresh-stale')?.textContent ?? '').toContain('没读到最新，显示的是上一次结果')
    expect(el.querySelector('#detail .loading-state')).toBeNull()

    failDetail = false
    act(() => { (el.querySelector('#detail .refresh-stale button') as HTMLButtonElement | null)?.click() })
    await settle()
    expect(el.querySelector('#detail h3')?.textContent).toBe('新标题')
    expect(el.querySelector('#detail .refresh-stale')).toBeNull()
  })

  it('静默刷新在途时右键起单触发两池单独刷新，不误扣单飞计数（不并发、只补一次尾随）', async () => {
    let hold = false
    let active = 0
    let maxActive = 0
    let boardCalls = 0
    let candidateCalls = 0
    let emit: (() => void) | undefined
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const enter = async (): Promise<void> => {
      active += 1
      maxActive = Math.max(maxActive, active)
      if (hold) await gate
      active -= 1
    }
    const client: NewsroomReadClient = {
      listBoard: async () => { boardCalls += 1; await enter(); return { state: 'available', rows: [publishedA], counts: { drafting: 0, ready: 0, published: 1 } } },
      postDetail: async () => sourceOf(publishedA, { bodyText: '已发正文' }),
      listRuntime: async () => { await enter(); return { state: 'available', orders: [] } },
      candidateBoard: async () => { candidateCalls += 1; await enter(); return boardOf([cand('cand-hold')]) },
      candidateDetail: async (id) => ({ state: 'available', candidate: { ...cand(id), decisions: [], recentDecision: null, scoreFresh: false, score: undefined } }),
      listWorkLogs: async () => { await enter(); return { state: 'available', items: [] } },
      postGenerationCandidate: async () => ({ ok: false, code: 'gone' }),
      subscribeEvents: (handler) => { emit = handler; return () => { emit = undefined } }
    }
    const el = renderPage(client)
    await settle()
    expect(boardCalls).toBe(1)
    maxActive = 0
    hold = true
    act(() => { emit?.() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(boardCalls).toBe(2)
    const beforePoolOnly = candidateCalls
    const card = el.querySelector('#matPool .cand') as HTMLButtonElement
    act(() => { card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 60 })) })
    const menuItem = document.querySelector<HTMLElement>('[data-context-menu] [role="menuitem"]')
    act(() => { menuItem?.click() })
    await settle()
    expect(candidateCalls).toBeGreaterThan(beforePoolOnly)
    expect(boardCalls).toBe(2)
    expect(el.querySelectorAll('.loading-state')).toHaveLength(0)
    // 在途期间再来事件：记尾随，不并发；两池单独刷新不得让单飞提前清零。
    act(() => { emit?.() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(boardCalls).toBe(2)
    hold = false
    release?.()
    await settle()
    expect(boardCalls).toBe(3)
    expect(el.querySelectorAll('.loading-state')).toHaveLength(0)
  })

  it('候选详情两宿主：kicker 固定在两列滚动区外，左右列各自是滚动容器（2026-12-25 用户）', async () => {
    const material = [cand('cand-scroll-a'), cand('cand-scroll-b')]
    const assertCandidateBody = (root: HTMLElement, text: string): void => {
      const detail = root.querySelector('#detail') as HTMLElement
      expect(detail.classList.contains('is-candidate')).toBe(true)
      const body = root.querySelector('#detail .cand-detail')!
      expect(body.querySelector('.kicker')?.parentElement).toBe(body)
      const cols = body.querySelector('.cd-cols')!
      expect(body.querySelector('.cd-cols .kicker')).toBeNull()
      const main = cols.querySelector('.cd-main')!
      const side = cols.querySelector('.cd-side')!
      expect(main.parentElement).toBe(cols)
      expect(side.parentElement).toBe(cols)
      expect(main.querySelector('.cd-text')?.textContent ?? '').toContain(text)
      expect(side.querySelector('.cd-grid')).not.toBeNull()
      expect(side.querySelector('.cd-intake')).not.toBeNull()
    }

    const page = renderPage(candidateClient({ rows: [], board: async () => boardOf(material) }).client)
    await settle()
    act(() => { (page.querySelector('#matPool .cand[data-i="0"]') as HTMLButtonElement).click() })
    await settle()
    assertCandidateBody(page, '候选 cand-scroll-a')

    resetRendered()
    const surface = renderElement(createElement(NewsroomSurface, {
      onClose: vi.fn(),
      client: candidateClient({ rows: [], board: async () => boardOf(material) }).client
    }))
    await settle()
    act(() => { (surface.querySelector('#matPool .cand[data-i="0"]') as HTMLButtonElement).click() })
    await settle()
    assertCandidateBody(surface, '候选 cand-scroll-a')
  })
})


describe('巳蛇 · 最近工作记录面板（真实 agentHall 数据）', () => {
  const screen = (client: NewsroomReadClient) => createElement(ShellTimeZoneProvider, {
    timeZone: 'Asia/Shanghai',
    children: createElement(NewsroomScreen, {
      resolveText: resolveZh,
      client,
      formatTime: (iso: string) => `FMT(${iso})`
    })
  })

  it('真实映射：时刻按读者时区、角色显示名、状态词芯片、标题不印键名、只读无假点击', async () => {
    vi.setSystemTime(new Date('2026-12-23T08:00:00.000Z'))
    const items = [
      { seq: 3, workKey: 'w3', occurredAt: '2026-12-23T07:00:00.000Z', actorKey: 'zodiac-snake', status: 'running', title: '巳蛇正在判一条素材' },
      { seq: 2, workKey: 'w2', occurredAt: '2026-12-23T06:30:00.000Z', actorKey: 'publish-writer-molin', status: 'succeeded', title: '墨鳞交了三候选' },
      { seq: 1, workKey: 'w1', occurredAt: '2026-12-22T15:00:00.000Z', actorKey: 'publish-material-canglin', status: 'failed', title: '苍鳞素材单失败' },
      { seq: 0, workKey: 'w0', occurredAt: '2026-12-22T14:00:00.000Z', actorKey: 'publish-writer-canglin', status: 'refused' }
    ]
    const el = renderElement(screen(clientOf({
      rows: [],
      listWorkLogs: async () => ({ state: 'available', items })
    })))
    await settle()
    expect(el.querySelector('#workLogPanel .worklog-h h2')?.textContent).toBe('最近工作记录')
    const rows = Array.from(el.querySelectorAll('#workLogPanel .worklog-row'))
    expect(rows).toHaveLength(4)
    expect(rows[0]!.querySelector('.wr-time')?.textContent).toBe('15:00')
    expect(rows[0]!.querySelector('.wr-who')?.textContent).toBe('巳蛇')
    expect(rows[0]!.querySelector('.wr-msg')?.textContent).toBe('巳蛇正在判一条素材')
    expect(rows[0]!.querySelector('.worklog-st.st-running')?.textContent).toBe('进行中')
    expect(rows[1]!.querySelector('.wr-time')?.textContent).toBe('14:30')
    expect(rows[1]!.querySelector('.wr-who')?.textContent).toBe('墨鳞')
    expect(rows[1]!.querySelector('.worklog-st.st-succeeded')?.textContent).toBe('已完成')
    expect(rows[2]!.querySelector('.wr-time')?.textContent).toBe('12-22 23:00')
    expect(rows[2]!.querySelector('.wr-who')?.textContent).toBe('苍鳞')
    expect(rows[2]!.querySelector('.worklog-st.st-failed')?.textContent).toBe('失败')
    expect(rows[3]!.querySelector('.wr-msg')?.textContent).toBe('—')
    expect(rows[3]!.querySelector('.worklog-st.st-refused')?.textContent).toBe('已拒绝')
    // 只读：行里没有按钮；不印文案键名。
    expect(el.querySelector('#workLogPanel .worklog-row button')).toBeNull()
    expect(el.querySelector('#workLogPanel')?.textContent ?? '').not.toContain('workLog.')
    expect(el.querySelector('#workLogPanel')?.textContent ?? '').not.toContain('role.')
  })

  it('空态与读不到分开；读不到有重试；事件到达合并重读工作记录', async () => {
    let fail = false
    let calls = 0
    let emit: (() => void) | undefined
    let boardCalls = 0
    let runtimeCalls = 0
    let candidateCalls = 0
    const client = clientOf({
      rows: [],
      board: async () => {
        boardCalls += 1
        return { state: 'available' as const, rows: [], counts: { drafting: 0, ready: 0, published: 0 } }
      },
      runtime: async () => {
        runtimeCalls += 1
        return { state: 'available' as const, orders: [] }
      },
      candidateBoard: async () => {
        candidateCalls += 1
        return {
          state: 'available' as const,
          board: {
            pools: {
              material: { items: [], counts: { writable: 0, total: 0 } },
              view: { items: [], counts: { writable: 0, total: 0 } }
            },
            gateStrip: [], recentDecision: null
          }
        }
      },
      listWorkLogs: async () => {
        calls += 1
        return fail
          ? { state: 'unavailable' as const, reasonCode: 'worklog-unavailable' }
          : { state: 'available' as const, items: [] }
      },
      subscribeEvents: (handler) => { emit = handler; return () => { emit = undefined } }
    })
    const el = renderPage(client)
    await settle()
    expect(el.querySelector('#workLogPanel .state-view[data-state="empty"]')?.textContent).toContain('还没有工作记录')
    expect(el.querySelector('#workLogPanel .state-view[data-state="error"]')).toBeNull()
    expect(calls).toBe(1)

    fail = true
    act(() => { emit?.() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(calls).toBe(2)
    expect(el.querySelector('#workLogPanel .state-view[data-state="error"]')?.textContent).toContain('这次没读到工作记录')
    const retry = el.querySelector('#workLogPanel .state-view__action') as HTMLElement | null
    expect(retry).not.toBeNull()
    const countsBeforeRetry = { board: boardCalls, runtime: runtimeCalls, candidate: candidateCalls }
    fail = false
    act(() => { retry?.click() })
    await settle()
    expect(calls).toBe(3)
    // 重试只重读工作记录：发帖列表/运行态/候选池调用次数不变。
    expect({ board: boardCalls, runtime: runtimeCalls, candidate: candidateCalls }).toEqual(countsBeforeRetry)
    expect(el.querySelector('#workLogPanel .state-view[data-state="empty"]')).not.toBeNull()
  })

  it('加载态用工作记录专属文案', async () => {
    const pending = new Promise<never>(() => {})
    const el = renderPage(clientOf({ rows: [], listWorkLogs: () => pending }))
    await settle()
    expect(el.querySelector('#workLogPanel .loading-state')?.textContent).toContain('正在读取工作记录…')
  })

  it('执行者取 payload.steps 最后一棒的实际经手人：actorKey=巳蛇但最后一棒是墨鳞/苍鳞时显示小弟名；无 steps 回落巳蛇', async () => {
    const items = [
      { seq: 3, workKey: 'w3', occurredAt: '2026-12-23T07:00:00.000Z', actorKey: 'zodiac-snake', executor: '墨鳞 · 观点评论', status: 'running', title: '墨鳞写了正文' },
      { seq: 2, workKey: 'w2', occurredAt: '2026-12-23T06:30:00.000Z', actorKey: 'zodiac-snake', executor: '苍鳞 · 素材', status: 'succeeded', title: '苍鳞交素材单' },
      { seq: 1, workKey: 'w1', occurredAt: '2026-12-23T06:00:00.000Z', actorKey: 'zodiac-snake', status: 'succeeded', title: '无步骤回落' }
    ]
    const el = renderElement(screen(clientOf({
      rows: [],
      listWorkLogs: async () => ({ state: 'available', items })
    })))
    await settle()
    const rows = Array.from(el.querySelectorAll('#workLogPanel .worklog-row'))
    expect(rows[0]!.querySelector('.wr-who')?.textContent).toBe('墨鳞')
    expect(rows[1]!.querySelector('.wr-who')?.textContent).toBe('苍鳞')
    expect(rows[2]!.querySelector('.wr-who')?.textContent).toBe('巳蛇')
    // 标题/状态/时刻不变。
    expect(rows[0]!.querySelector('.wr-msg')?.textContent).toBe('墨鳞写了正文')
    expect(rows[0]!.querySelector('.worklog-st')?.textContent).toBe('进行中')
  })
})

describe('帖子详情右上角「细节」→ 完整生成详情抽屉', () => {
  function genDetailOfWork(workKey: string): WorkLogDetail {
    return {
      workKey,
      bodyState: 'ok',
      items: [{
        seq: 1, workKey, revision: 1, actorKey: 'zodiac-snake', moduleId: null,
        eventKind: 'ai-action', status: 'succeeded', titleKey: '', titleParams: {},
        occurredAt: '2026-12-23T07:00:00.000Z', recordedAt: '2026-12-23T07:00:00.000Z',
        bodyState: 'ok', detailRef: { groupName: '巳蛇 · 生成帖子 · 某单' },
        payload: {
          kind: 'post-generation', schema: 2, ok: true, seconds: 12, detail: '完成',
          news: { title: '某单' },
          steps: [
            { index: 0, actor: '巳蛇 · 新闻编辑部', name: '初判', data: '能', at: '2026-12-23T07:00:00.000Z' },
            { index: 1, actor: '苍鳞 · 素材', name: '素材单', data: '素材单', at: '2026-12-23T07:01:00.000Z' }
          ],
          post: { title: '某标题', body: '某正文' },
          delivery: { state: 'none', channel: 'phone', at: null, reason: 'no-channel' }
        }
      }] as never
    }
  }
  const copyOk = async (_language: 'zh-CN' | 'en-US', keys: readonly string[]) => ({
    state: 'available' as const, texts: keys.map(() => '文案')
  })

  it('有生成记录的帖子显示细节按钮；点击打开平台 Drawer，复用旧八块（正文/过程/步骤可见），copy 按界面语言批量解析', async () => {
    const workKey = 'postgen:detail-1'
    const postRow = row({ postId: workKey, boardState: 'published', title: '已发标题', bodyChars: 4 })
    const detail = genDetailOfWork(workKey)
    const copyCalls: Array<{ language: string; keys: readonly string[] }> = []
    const el = renderPage(clientOf({
      rows: [postRow],
      details: new Map([[workKey, sourceOf(postRow, { bodyText: '已发正文' })]]),
      postGenDetail: {
        readDetail: async () => ({ state: 'available', detail }),
        resolveCopy: async (language, keys) => {
          copyCalls.push({ language, keys })
          return copyOk(language, keys)
        }
      }
    }))
    await settle()
    const trigger = el.querySelector('#detail .detail-head .detail-details') as HTMLButtonElement | null
    expect(trigger).not.toBeNull()
    expect(trigger?.textContent).toBe('细节')
    expect(trigger?.querySelector('svg.lucide[aria-hidden="true"]')).not.toBeNull()
    expect(trigger?.getAttribute('class')).toContain('detail-details')
    act(() => { trigger?.click() })
    await settle()
    await settle()
    const drawer = document.body.querySelector('#postGenDetailDrawer')
    expect(drawer).not.toBeNull()
    expect(document.body.querySelector('.drawer--large.drawer--modal')).not.toBeNull()
    expect(document.body.querySelector('.drawer__title')?.textContent).toBe('生成详情')
    expect(drawer?.querySelector('.post-run__post-title')?.textContent).toBe('某标题')
    expect((drawer?.querySelectorAll('.post-run__tl-row') ?? []).length).toBeGreaterThanOrEqual(2)
    expect(drawer?.textContent ?? '').toContain('素材单')
    expect(copyCalls).toHaveLength(1)
    expect(copyCalls[0]!.language).toBe('zh-CN')
    expect(copyCalls[0]!.keys.length).toBeLessThanOrEqual(200)
    expect(copyCalls[0]!.keys).toEqual([...POST_GEN_DETAIL_COPY_KEYS])
    expect(copyCalls[0]!.keys).toContain(POST_RUN_TEXT.group.material)
    expect(drawer?.textContent ?? '').not.toContain('pages.intelligence.')
    // 关闭后回到原文章，原详情按钮仍在（抽屉内容卸载）。
    const close = document.body.querySelector('.drawer__header-actions button') as HTMLButtonElement | null
    expect(close).not.toBeNull()
    act(() => { close?.click() })
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    await settle()
    expect(document.body.querySelector('#postGenDetailDrawer')).toBeNull()
    expect(el.querySelector('#detail h3')?.textContent).toBe('已发标题')
    expect(el.querySelector('#detail .detail-head .detail-details')).not.toBeNull()
    expect(document.activeElement).toBe(el.querySelector('#detail .detail-head .detail-details'))
  })

  it('旧 pub- 单不显示细节入口；生成帖按 postgen 键显示（无记录由抽屉空态承接）', async () => {
    const oldRow = row({ postId: 'pub-old-1', boardState: 'published', title: '旧帖', bodyChars: 2 })
    let oldReads = 0
    const oldEl = renderPage(clientOf({
      rows: [oldRow],
      details: new Map([[oldRow.postId, sourceOf(oldRow, { bodyText: '旧正文' })]]),
      postGenDetail: {
        readDetail: async () => { oldReads += 1; return { state: 'available', detail: genDetailOfWork(oldRow.postId) } },
        resolveCopy: copyOk
      }
    }))
    await settle()
    expect(oldEl.querySelector('#detail .detail-head .detail-details')).toBeNull()
    expect(oldReads).toBe(0)
    resetRendered()

    const missingRow = row({ postId: 'postgen:missing-1', boardState: 'published', title: '无记录', bodyChars: 2 })
    const el = renderPage(clientOf({
      rows: [missingRow],
      details: new Map([[missingRow.postId, sourceOf(missingRow, { bodyText: '正文' })]]),
      postGenDetail: {
        readDetail: async () => ({ state: 'available', detail: { workKey: missingRow.postId, bodyState: 'ok', items: [] } as never }),
        resolveCopy: copyOk
      }
    }))
    await settle()
    expect(el.querySelector('#detail .detail-head .detail-details')).not.toBeNull()
  })

  it('抽屉三态：加载 → 读不到可重试 → copy 失败可重试 → 成功；无记录时显示空态不拿错误顶', async () => {
    const workKey = 'postgen:states-1'
    const postRow = row({ postId: workKey, boardState: 'published', title: '状态帖', bodyChars: 2 })
    let resolvePending: ((value: { state: 'unavailable'; reasonCode: string }) => void) | undefined
    let readCalls = 0
    let copyCalls = 0
    let copyFail = true
    const detail = genDetailOfWork(workKey)
    const el = renderPage(clientOf({
      rows: [postRow],
      details: new Map([[workKey, sourceOf(postRow, { bodyText: '正文' })]]),
      postGenDetail: {
        readDetail: async () => {
          readCalls += 1
          if (readCalls === 1) {
            return await new Promise<{ state: 'unavailable'; reasonCode: string }>((resolve) => { resolvePending = resolve })
          }
          return { state: 'available', detail }
        },
        resolveCopy: async (language, keys) => {
          copyCalls += 1
          return copyFail
            ? { state: 'unavailable' as const, reasonCode: 'agent-hall-copy-unconfigured' }
            : copyOk(language, keys)
        }
      }
    }))
    await settle()
    act(() => { (el.querySelector('#detail .detail-head .detail-details') as HTMLButtonElement).click() })
    await settle()
    expect(document.body.querySelector('#postGenDetailDrawer .loading-state')?.textContent).toContain('正在读取生成详情…')

    act(() => { resolvePending?.({ state: 'unavailable', reasonCode: 'agent-hall-unreadable' }) })
    await settle()
    expect(document.body.querySelector('#postGenDetailDrawer .state-view[data-state="error"]')?.textContent).toContain('这次没读到这一单的生成详情')
    act(() => { (document.body.querySelector('#postGenDetailDrawer .state-view__action') as HTMLElement).click() })
    await settle()
    expect(copyCalls).toBe(1)
    expect(document.body.querySelector('#postGenDetailDrawer .state-view[data-state="error"]')).not.toBeNull()
    copyFail = false
    act(() => { (document.body.querySelector('#postGenDetailDrawer .state-view__action') as HTMLElement).click() })
    await settle()
    expect(copyCalls).toBe(2)
    expect(document.body.querySelector('#postGenDetailDrawer .post-run__post-title')?.textContent).toBe('某标题')

    // 无记录：读到空 items → 空态（不是错误）。
    act(() => { root?.unmount() })
    root = null
    host?.remove()
    host = null
    const emptyRow = row({ postId: 'postgen:empty-1', boardState: 'published', title: '空记录', bodyChars: 2 })
    const el2 = renderPage(clientOf({
      rows: [emptyRow],
      details: new Map([[emptyRow.postId, sourceOf(emptyRow, { bodyText: '正文' })]]),
      postGenDetail: {
        readDetail: async () => ({
          state: 'available' as const,
          detail: { workKey: emptyRow.postId, bodyState: 'ok', items: [] }
        }),
        resolveCopy: copyOk
      }
    }))
    await settle()
    act(() => { (el2.querySelector('#detail .detail-head .detail-details') as HTMLButtonElement).click() })
    await settle()
    expect(document.body.querySelector('#postGenDetailDrawer .state-view[data-state="empty"]')?.textContent).toContain('这一单没有生成记录')
    expect(document.body.querySelector('#postGenDetailDrawer .state-view[data-state="error"]')).toBeNull()
  })
})

afterEach(() => {
  if (root !== null) {
    act(() => { root?.unmount() })
    root = null
  }
  host?.remove()
  host = null
  vi.useRealTimers()
  window.matchMedia = originalMatchMedia
  HTMLCanvasElement.prototype.getContext = originalGetContext
  Reflect.deleteProperty(window as unknown as Record<string, unknown>, 'platform')
})

describe('巳蛇 · 新闻编辑部 S1 真实态', () => {
  it('首屏加载用平台 LoadingState，不先画 IDLE/BUSY、不写 0', async () => {
    const pending = new Promise<never>(() => {})
    const el = renderElement(createElement(NewsroomScreen, {
      resolveText: resolveZh,
      client: {
        listBoard: () => pending,
        postDetail: () => pending,
        listRuntime: () => pending
      }
    }))
    await settle()
    expect(el.querySelectorAll('#writingGrid .loading-state')).toHaveLength(1)
    expect(el.querySelectorAll('#pubList .loading-state')).toHaveLength(1)
    expect(el.querySelectorAll('#detail .loading-state')).toHaveLength(1)
    expect(el.querySelector('#detail')?.textContent ?? '').not.toContain('点选在编订单或已发成帖')
    expect(el.querySelectorAll('.top .loading-spinner')).toHaveLength(2)
    expect(el.textContent ?? '').not.toContain('IDLE')
    expect(el.textContent ?? '').not.toContain('BUSY')
    expect(el.querySelector('.top')?.textContent ?? '').not.toContain('0 已发')
  })

  it('运行状态加载中：班组头是加载中、工位不假忙', async () => {
    const pending = new Promise<never>(() => {})
    const el = renderElement(createElement(NewsroomScreen, {
      resolveText: resolveZh,
      client: {
        listBoard: () => pending,
        postDetail: () => pending,
        listRuntime: () => pending
      }
    }))
    await settle()
    expect(el.querySelector('.crew-live')?.getAttribute('aria-label')).toBe('加载中…')
    expect(el.querySelectorAll('.ws.is-busy')).toHaveLength(0)
    expect(Array.from(el.querySelectorAll('.ws .stt')).map((node) => node.textContent)).toEqual(Array(6).fill('加载中…'))
    expect(Array.from(el.querySelectorAll('.ws')).every((node) => !(node.textContent ?? '').includes('待命'))).toBe(true)
  })

  it('真实两列 + 默认选最新已发 + 详情字段 + 候选真实空态 + 6 蛇形头像', async () => {
    const { rows, details } = detailedRows()
    const client = clientOf({ rows, details })
    const el = renderPage(client)
    await settle()

    expect(el.querySelectorAll('.top .pill')).toHaveLength(2)
    expect(el.querySelector('.brand h1')?.textContent).toContain('巳蛇 · 新闻编辑部')
    expect(el.querySelector('.top .pills')?.textContent ?? '').toContain('IDLE · 班组待命')
    expect(el.querySelector('.top .pills')?.textContent ?? '').toContain('发帖库 · 2 在编 / 0 成稿 / 2 已发')
    expect(el.querySelector('.top .pills')?.textContent ?? '').not.toMatch(/\d{2}:\d{2}:\d{2}/)

    expect(el.querySelectorAll('#writingGrid .hot-card')).toHaveLength(2)
    expect(el.querySelector('#writingGrid .hot-card .kind')?.textContent).toBe('drafting')
    expect(el.querySelector('#writingGrid .hot-card .title')?.textContent).toBe('（标题尚未写出）')
    expect(el.querySelectorAll('#pubList .news-item')).toHaveLength(2)
    expect(el.querySelector('#pubList .news-item.active .ttl')?.textContent).toBe('已发标题 A')
    expect(el.querySelector('#pubList')?.textContent ?? '').not.toContain('申猴')
    expect(el.querySelector('#pubList')?.textContent ?? '').toContain('已发标题 A')

    expect(el.querySelector('#detail .kicker')?.textContent).toBe('已发成帖 · published')
    expect(el.querySelector('#detail h3')?.textContent).toBe('已发标题 A')
    expect(el.querySelector('#detail pre')?.textContent).toBe('已发正文')
    expect(el.querySelector('#detail')?.textContent ?? '').toContain('记录写手：墨鳞')
    expect(el.querySelector('#detail')?.textContent ?? '').toContain('FMT(2026-12-22T12:00:00.000Z)')
    expect(el.querySelector('#detail')?.textContent ?? '').toContain('4 字')
    expect(el.querySelector('#detail .flow')).toBeNull()
    expect(el.querySelector('#detail')?.textContent ?? '').not.toContain('一单 9 棒')

    // 候选池：只显示真实读口；真实为空显示平台空态，不再有示例/演示数据。
    expect(el.querySelectorAll('.cand-panel')).toHaveLength(2)
    expect(el.querySelectorAll('.cand')).toHaveLength(0)
    expect(el.querySelectorAll('.cand-note')).toHaveLength(0)
    expect(el.querySelector('#matPool .state-view[data-state="empty"]')?.textContent).toContain('还没有候选素材')
    expect(el.querySelector('#viewPool .state-view[data-state="empty"]')?.textContent).toContain('还没有候选观点')
    expect(el.querySelector('.mat-panel .panel-h .meta')?.textContent).toBe('')
    expect(el.querySelector('.view-panel .panel-h .meta')?.textContent).toBe('')
    expect(el.querySelector('.cand-row')?.textContent ?? '').not.toContain('演示数据')
    expect(el.querySelector('.cand-row')?.textContent ?? '').not.toContain('示例')
    expect(el.querySelector('.cand-row .state-view__action')).toBeNull()

    // 6 工位状态真实：无单全待命；头像为蛇形内联 SVG（currentColor、aria-hidden、mask id 唯一）。
    const stations = Array.from(el.querySelectorAll('.ws'))
    expect(stations).toHaveLength(6)
    expect(stations.every((station) => station.textContent?.includes('待命'))).toBe(true)
    expect(el.querySelectorAll('.ws.is-busy')).toHaveLength(0)
    expect(el.querySelectorAll('.ws.on-chain')).toHaveLength(0)
    expect(el.querySelector('.crew-live')?.textContent).toBe('待命中')
    expect(el.querySelector('.handoff')).toBeNull()
    expect(el.querySelector('.editor-status button')).toBeNull()
    const svgs = Array.from(el.querySelectorAll('.ws .glyph svg.zodiac-svg'))
    expect(svgs).toHaveLength(6)
    expect(svgs.every((svg) => svg.getAttribute('aria-hidden') === 'true' && svg.getAttribute('focusable') === 'false')).toBe(true)
    expect(svgs.every((svg) => svg.getAttribute('fill') === 'currentColor' && svg.getAttribute('viewBox') === '0 0 100 100')).toBe(true)
    const maskIds = svgs.map((svg) => svg.querySelector('mask')?.getAttribute('id'))
    expect(maskIds.every((id) => typeof id === 'string' && id.startsWith('eyeMask-snake-'))).toBe(true)
    expect(new Set(maskIds).size).toBe(6)
    expect(el.querySelectorAll('.ws .glyph').length).toBe(6)
    expect(Array.from(el.querySelectorAll('.ws .glyph')).every((glyph) => (glyph.textContent ?? '') === '')).toBe(true)

    expect(el.textContent ?? '').not.toContain('全员在忙')
    expect(el.textContent ?? '').not.toContain('设计演示')
    expect(el.textContent ?? '').not.toContain('当前忙碌动画所据帖')
  })

  it('在编空稿/仅正文空/仅标题空分开，不编造；写手空如实；申猴群名整枚隐藏', async () => {
    const titleOnlyEmpty = row({ postId: 'post-title-empty', boardState: 'drafting', title: '', bodyChars: 2, updatedAt: '2026-12-22T08:00:00.000Z' })
    const rows = [draftEmpty, draftBody, titleOnlyEmpty]
    const details = new Map<string, PostRunSource>([
      [draftEmpty.postId, sourceOf(draftEmpty, {})],
      [draftBody.postId, sourceOf(draftBody, { bodyText: '' })],
      [titleOnlyEmpty.postId, sourceOf(titleOnlyEmpty, { bodyText: '只有正文' })]
    ])
    const el = renderPage(clientOf({ rows, details }))
    await settle()

    // 没有已发：不自动选中，显示点选提示。
    expect(el.querySelector('#detail .state-view')?.getAttribute('data-state')).toBe('empty')
    expect(el.querySelector('#detail .state-view')?.textContent ?? '').toContain('点选候选素材、候选观点、在编订单或成稿/已发帖子，查看详情')
    expect(el.querySelector('#pubList .state-view')?.getAttribute('data-state')).toBe('empty')
    expect(el.querySelector('#pubList')?.textContent ?? '').toContain('还没有成稿或已发成帖')

    const cards = Array.from(el.querySelectorAll('#writingGrid .hot-card')) as HTMLButtonElement[]
    act(() => { cards[0]!.click() })
    await settle()
    expect(el.querySelector('#detail .kicker')?.textContent).toBe('在编订单 · drafting')
    expect(el.querySelector('#detail h3')?.textContent).toBe('标题尚未写出')
    expect(el.querySelector('#detail .muted')?.textContent).toBe('这一单的标题和正文都还没有，只显示状态与 id。')
    expect(el.querySelector('#detail')?.textContent ?? '').toContain('这一单没有记录写手。')
    expect(el.querySelector('#detail .detail-chips')?.textContent ?? '').toContain('drafting')
    expect(el.querySelector('#detail .detail-chips')?.textContent ?? '').not.toContain('writing')

    act(() => { cards[1]!.click() })
    await settle()
    expect(el.querySelector('#detail h3')?.textContent).toBe('在编标题')
    expect(el.querySelector('#detail .muted')?.textContent).toBe('这一单还没有正文。')

    act(() => { cards[2]!.click() })
    await settle()
    expect(el.querySelector('#detail h3')?.textContent).toBe('标题尚未写出')
    expect(el.querySelector('#detail .muted')?.textContent).toBe('只有正文')
  })

  it('候选池无示例：真实为空显示平台空态，不出现演示数据/示例字样', async () => {
    const { rows, details } = detailedRows()
    const el = renderPage(clientOf({ rows, details }))
    await settle()
    expect(el.querySelectorAll('.cand')).toHaveLength(0)
    expect(el.querySelectorAll('.cand-note')).toHaveLength(0)
    expect(el.querySelector('#matPool .state-view[data-state="empty"]')?.textContent).toContain('还没有候选素材')
    expect(el.querySelector('#viewPool .state-view[data-state="empty"]')?.textContent).toContain('还没有候选观点')
    expect(el.textContent ?? '').not.toContain('演示数据')
    expect(el.textContent ?? '').not.toContain('示例 · 入库')
    expect(el.textContent ?? '').not.toContain('Sample data')
    expect(el.querySelector('#detail .flow')).toBeNull()
    expect(el.querySelector('#detail')?.textContent ?? '').toContain('已发成帖 · published')
  })

  it('有运行单且当前棒已记录：BUSY、交接卡/调度行、苍墨忙态；详情不含步骤流程', async () => {
    const runningDraft = row({ postId: 'postgen:run-1', boardState: 'drafting', title: '', bodyChars: 0, updatedAt: '2026-12-22T14:00:00.000Z' })
    const order: NewsroomRunningOrder = {
      workKey: 'postgen:run-1', occurredAt: '2026-12-22T13:00:00.000Z', title: '运行单真实标题',
      currentStep: { index: 2, name: '三候选' }, schema: 4
    }
    const el = renderPage(clientOf({
      rows: [runningDraft],
      details: new Map([[runningDraft.postId, sourceOf(runningDraft)]]),
      runtime: { state: 'available', orders: [order] }
    }))
    await settle()
    expect(el.querySelector('.top .pills')?.textContent ?? '').toContain('BUSY · 1 单在跑')
    // 有在编但无已发：不自动选中，舞台仍按运行单显示。
    expect(el.querySelector('.handoff .hc-title')?.textContent).toBe('运行单真实标题')
    expect(el.querySelector('.handoff .hc-step')?.textContent).toBe('【三候选】3/8')
    expect(el.querySelector('#snakeStatus')?.textContent ?? '').toContain('盯单 墨鳞【三候选】')
    expect(el.querySelector('#dispatch')?.textContent ?? '').toContain('调度中')
    expect(el.querySelector('.crew-live')?.textContent).toBe('1 个工位在忙')
    expect(el.querySelectorAll('.ws.is-busy')).toHaveLength(1)
    expect(el.querySelectorAll('.ws.on-chain')).toHaveLength(1)
    const busy = el.querySelector('.ws[data-id="mo"]')
    expect(busy?.getAttribute('data-busy')).toBe('true')
    expect(busy?.classList.contains('on-chain')).toBe(true)
    expect(busy?.textContent ?? '').toContain('忙')
    expect(busy?.querySelector('.ws-top')).not.toBeNull()
    expect(busy?.querySelector('.ws-lines, .meter')).toBeNull()
    expect(el.querySelector('.ws[data-id="mo"]')?.textContent ?? '').toContain('本单 8 棒')
    expect(el.querySelector('.ws[data-id="cang"]')?.getAttribute('data-busy')).toBe('false')
    expect(el.querySelector('.ws[data-id="cang"]')?.classList.contains('on-chain')).toBe(false)
    expect(el.querySelector('.ws[data-id="cang"]')?.textContent ?? '').toContain('待命')
    expect(el.querySelector('.ws[data-id="cang"]')?.textContent ?? '').toContain('本单 8 棒')
    expect(el.querySelector('.ws[data-id="bai"]')?.textContent ?? '').not.toContain('本单 8 棒')
    expect(el.querySelectorAll('.ws-lines, .ws .meter')).toHaveLength(0)
    for (const station of Array.from(el.querySelectorAll('.ws'))) {
      expect(station.children).toHaveLength(1)
      expect(station.firstElementChild?.classList.contains('ws-top')).toBe(true)
    }
    expect(el.querySelector('#detail .flow')).toBeNull()

    const card = el.querySelector('#writingGrid .hot-card') as HTMLButtonElement
    act(() => { card.click() })
    await settle()
    expect(el.querySelector('#detail .flow')).toBeNull()
    expect(el.querySelector('#detail')?.textContent ?? '').not.toContain('一单 8 棒')
    expect(el.querySelector('.handoff .card')?.className).not.toContain('pass-')
    expect(el.querySelector('.editor-status button')).toBeNull()
  })

  it('巳蛇自己的棒：6 工位全待命、0 个在忙、无 on-chain；链后缀留在苍鳞/墨鳞', async () => {
    const order: NewsroomRunningOrder = {
      workKey: 'postgen:run-snake', occurredAt: '2026-12-22T13:00:00.000Z', title: '运行单标题',
      currentStep: { index: 7, name: '终审' }, schema: 4
    }
    const el = renderPage(clientOf({ rows: [], runtime: { state: 'available', orders: [order] } }))
    await settle()
    expect(el.querySelector('.crew-live')?.textContent).toBe('0 个工位在忙')
    expect(el.querySelectorAll('.ws.is-busy')).toHaveLength(0)
    expect(el.querySelectorAll('.ws.on-chain')).toHaveLength(0)
    expect(Array.from(el.querySelectorAll('.ws')).every((node) => (node.textContent ?? '').includes('待命'))).toBe(true)
    expect(Array.from(el.querySelectorAll('.ws[data-id="cang"], .ws[data-id="mo"]')).every((node) => (node.textContent ?? '').includes('本单 8 棒'))).toBe(true)
  })

  it('有运行单但当前棒未记录：仍 BUSY，不猜、不显示交接卡，苍墨可带链后缀', async () => {
    const order: NewsroomRunningOrder = { workKey: 'postgen:run-2', occurredAt: '2026-12-22T13:00:00.000Z', title: '运行单标题', schema: 4 }
    const el = renderPage(clientOf({ rows: [], runtime: { state: 'available', orders: [order] } }))
    await settle()
    expect(el.querySelector('.top .pills')?.textContent ?? '').toContain('BUSY · 1 单在跑')
    expect(el.querySelector('#snakeStatus')?.textContent).toBe('有运行中的单 · 当前棒未记录')
    expect(el.querySelector('.handoff')).toBeNull()
    expect(el.querySelector('#dispatch')?.textContent ?? '').toContain('调度中 · 当前棒未记录')
    expect(el.querySelector('.crew-live')?.textContent).toBe('0 个工位在忙')
    expect(el.querySelectorAll('.ws.is-busy')).toHaveLength(0)
    expect(el.querySelectorAll('.ws.on-chain')).toHaveLength(0)
    expect(Array.from(el.querySelectorAll('.ws[data-id="cang"], .ws[data-id="mo"]')).every((node) => (node.textContent ?? '').includes('本单 8 棒'))).toBe(true)
    expect(el.querySelectorAll('.ws .glyph svg.zodiac-svg')).toHaveLength(6)
  })

  it('运行状态读不到：单独态，不写待命/没有/BUSY，不高亮、不显示交接卡', async () => {
    let runtimeCalls = 0
    let boardCalls = 0
    const board = vi.fn(async () => {
      boardCalls += 1
      return { state: 'available' as const, rows: [publishedA], counts: { drafting: 0, ready: 0, published: 1 } }
    })
    const runtime = vi.fn(async () => {
      runtimeCalls += 1
      return runtimeCalls === 1
        ? { state: 'unavailable' as const, reasonCode: 'runtime-unavailable' }
        : { state: 'available' as const, orders: [] }
    })
    const el = renderPage({
      listBoard: board,
      postDetail: async () => sourceOf(publishedA, { bodyText: '已发正文' }),
      listRuntime: runtime
    })
    await settle()
    const statusText = el.querySelector('#snakeStatus')?.textContent ?? ''
    expect(el.querySelector('.top .pills')?.textContent ?? '').toContain('运行状态读不到')
    expect(statusText).toBe('读不到运行记录')
    expect(el.querySelector('#dispatch')?.textContent ?? '').toContain('状态读不到')
    expect(el.querySelector('#dispatch')?.textContent ?? '').toContain('读不到调度记录')
    expect(el.querySelector('.crew-live')?.textContent).toBe('状态读不到')
    expect(el.querySelector('.handoff')).toBeNull()
    expect(el.querySelectorAll('.ws.is-busy')).toHaveLength(0)
    expect(el.querySelectorAll('.ws.on-chain')).toHaveLength(0)
    expect(Array.from(el.querySelectorAll('.ws .stt')).map((node) => node.textContent)).toEqual(Array(6).fill('状态读不到'))
    expect(Array.from(el.querySelectorAll('.ws')).every((node) => !(node.textContent ?? '').includes('待命'))).toBe(true)
    expect(el.querySelector('#detail .flow')).toBeNull()
    const bodyText = el.querySelector('.stage-panel')?.textContent ?? ''
    expect(bodyText).not.toContain('待命中 · 没有运行中的单')
    expect(bodyText).not.toContain('IDLE')
    expect(bodyText).not.toContain('BUSY')
    const retry = el.querySelector('.editor-status button') as HTMLButtonElement | null
    expect(retry).not.toBeNull()
    expect(retry?.textContent).toBe('重试')
    expect(retry?.getAttribute('aria-label')).toBe('重试读取运行状态')
    const beforeDetail = el.querySelector('#detail')?.textContent
    act(() => { retry!.click() })
    await settle()
    expect(runtimeCalls).toBe(2)
    expect(boardCalls).toBe(1)
    expect(el.querySelector('.top .pills')?.textContent ?? '').toContain('IDLE · 班组待命')
    expect(el.querySelector('.editor-status button')).toBeNull()
    expect(el.querySelector('#detail')?.textContent).toBe(beforeDetail)
  })

  it('S2 真实候选优先：池头真实入库数、无演示标注；点真实卡进底部真实详情', async () => {
    const realRow: CandidateBoardRow = {
      id: 'cand-real-1', pool: 'material', contentKind: 'text', text: '真实素材正文',
      sourceKind: 'news', sourceRef: 'news-1', sourceLabel: 'Binance', sourceState: 'ok', providerKind: 'agent', providerId: 'zodiac-monkey',
      providerLabel: '新闻模块', enteredAt: 1_767_000_000_000, status: 'pooled', canWrite: 'writable',
      validityKind: 'duration', validityHours: 24, validUntil: 1_767_300_000_000, judgedAt: 1_767_000_000_000,
      imageState: 'none', writable: true, validityState: 'ok', createdAt: 1_767_000_000_000, updatedAt: 1_767_000_000_000
    }
    const viewRow: CandidateBoardRow = {
      ...realRow, id: 'cand-real-v', pool: 'view', text: '真实观点正文', sourceKind: 'external', sourceRef: 'x-post:p1',
      userRequest: '别写太猛',
      status: 'pooled', canWrite: 'writable', validityKind: 'none', validUntil: undefined, writable: true, validityState: 'ok'
    }
    const boardFor = (pool?: string) => ({
      state: 'available' as const,
      board: {
        pools: {
          material: { items: pool === 'view' ? [] : [realRow], counts: { writable: pool === 'view' ? 0 : 1, total: pool === 'view' ? 0 : 1 } },
          view: { items: pool === 'material' ? [] : [viewRow], counts: { writable: pool === 'material' ? 0 : 1, total: pool === 'material' ? 0 : 1 } }
        },
        gateStrip: [], recentDecision: null
      }
    })
    const detail: CandidateDetail = {
      ...realRow, decisions: [
        { id: 1, candidateId: realRow.id, kind: 'gate', outcome: 'accept', canWrite: 'writable', validityKind: 'duration', validityHours: 24, validUntil: 1_767_300_000_000, reason: '值得写', decidedByKind: 'agent', decidedBy: 'zodiac-snake', decidedAt: 1_767_000_000_000 }
      ],
      recentDecision: { id: 1, candidateId: realRow.id, kind: 'gate', outcome: 'accept', canWrite: 'writable', validityKind: 'duration', validityHours: 24, validUntil: 1_767_300_000_000, reason: '值得写', decidedByKind: 'agent', decidedBy: 'zodiac-snake', decidedAt: 1_767_000_000_000 },
      scoreFresh: false,
      score: undefined
    }
    const viewDetail: CandidateDetail = { ...viewRow, decisions: [], recentDecision: null, scoreFresh: false, score: undefined }
    const candidateBoard = vi.fn(async (input?: { pool?: string }) => boardFor(input?.pool))
    const el = renderPage(clientOf({
      rows: [], candidateBoard,
      candidateDetail: async (id) => id === realRow.id
        ? { state: 'available', candidate: detail }
        : id === viewRow.id ? { state: 'available', candidate: viewDetail } : { state: 'available', candidate: null }
    }))
    await settle()
    expect(candidateBoard).toHaveBeenCalledWith({ pool: 'material' })
    expect(candidateBoard).toHaveBeenCalledWith({ pool: 'view' })
    expect(el.querySelector('.mat-panel .panel-h .meta')?.textContent).toBe('入库 1')
    expect(el.querySelector('.view-panel .panel-h .meta')?.textContent).toBe('入库 1')
    expect(el.querySelectorAll('.cand-note')).toHaveLength(0)
    expect(el.querySelectorAll('#matPool .cand')).toHaveLength(1)
    expect(el.querySelector('#matPool .cand .cand-text')?.textContent).toBe('真实素材正文')
    // 精简卡：只留编号、申猴渠道标签、状态词、正文、有则 userRequest；旧字段全不上卡。
    expect(el.querySelector('#matPool .cand .cand-channel')?.textContent).toBe('舆情')
    expect(el.querySelector('#matPool .cand .cand-st')?.textContent).toBe('待选用')
    expect(el.querySelector('#matPool .cand')) .not.toBeNull()
    expect(el.querySelector('#matPool .cand .cand-by')).toBeNull()
    expect(el.querySelector('#matPool .cand .kind-tag')).toBeNull()
    expect(el.querySelector('#matPool .cand .cand-intake')).toBeNull()
    expect(el.querySelector('#matPool .cand .cand-src')).toBeNull()
    expect(el.querySelector('#matPool .cand .cand-meta')).toBeNull()
    expect(el.querySelector('#matPool .cand')?.textContent ?? '').not.toContain('新闻模块')
    expect(el.querySelector('#matPool .cand')?.textContent ?? '').not.toContain('Binance')
    expect(el.querySelector('#viewPool .cand.rejected')).toBeNull()
    expect(el.querySelector('#viewPool .cand .cand-text')?.textContent).toBe('真实观点正文')
    expect(el.querySelector('#viewPool .cand .cand-channel')?.textContent).toBe('X')
    expect(el.querySelector('#viewPool .cand .cand-st')?.textContent).toBe('待巳蛇选')
    expect(el.querySelector('#viewPool .cand-ureq .v')?.textContent).toBe('别写太猛')
    expect(el.querySelector('#matPool .cand-ureq')).toBeNull()
    const card = el.querySelector('#matPool .cand') as HTMLButtonElement
    act(() => { card.click() })
    await settle()
    expect(el.querySelector('#detail .cand-detail')).not.toBeNull()
    expect(el.querySelector('#detail .cd-demo')).toBeNull()
    expect(el.querySelector('#detail .cd-intake')?.textContent ?? '').toContain('初读时刻')
    expect(el.querySelector('#detail .cd-intake')?.textContent ?? '').toContain('理由')
    expect(el.querySelector('#detail .cd-intake')?.textContent ?? '').toContain('值得写')
    expect(el.querySelector('#detail .flow')).toBeNull()
    expect(el.querySelector('#detail .cd-ureq')).toBeNull()
    act(() => { (el.querySelector('#viewPool .cand') as HTMLButtonElement).click() })
    await settle()
    expect(el.querySelector('#detail .cd-ureq')?.textContent ?? '').toContain('别写太猛')
  })

  it('S2 来源状态卡面与详情同源：unavailable 显示来源读不到、absent 显示来源未记录、ok 显示 label', async () => {
    const base = {
      contentKind: 'text' as const, text: '来源候选', sourceKind: 'news' as const, providerKind: 'module' as const,
      providerId: 'module:news', providerLabel: '新闻模块', enteredAt: 1_767_000_000_000, status: 'pooled' as const,
      canWrite: 'writable' as const, validityKind: 'none' as const, imageState: 'none' as const,
      writable: true, validityState: 'ok' as const, createdAt: 1_767_000_000_000, updatedAt: 1_767_000_000_000
    }
    const unavailableRow = { ...base, id: 'c-unavailable', pool: 'material' as const, sourceRef: 'news-1', sourceState: 'unavailable' as const } as CandidateBoardRow
    const absentRow = { ...base, id: 'c-absent', pool: 'view' as const, sourceState: 'absent' as const, text: '无来源观点' } as CandidateBoardRow
    const okRow = { ...base, id: 'c-ok', pool: 'material' as const, sourceLabel: 'Binance', sourceState: 'ok' as const, text: '有来源素材' } as CandidateBoardRow
    const board = {
      state: 'available' as const,
      board: {
        pools: {
          material: { items: [unavailableRow, okRow], counts: { writable: 2, total: 2 } },
          view: { items: [absentRow], counts: { writable: 1, total: 1 } }
        }, gateStrip: [], recentDecision: null
      }
    }
    const details = new Map<string, CandidateDetail>([
      [unavailableRow.id, { ...unavailableRow, decisions: [], recentDecision: null, scoreFresh: false, score: undefined }],
      [absentRow.id, { ...absentRow, decisions: [], recentDecision: null, scoreFresh: false, score: undefined }]
    ])
    const el = renderPage(clientOf({
      rows: [],
      candidateBoard: async () => board,
      candidateDetail: async (id) => ({ state: 'available', candidate: details.get(id) ?? null })
    }))
    await settle()
    expect(el.querySelector('#matPool .cand .cand-src')).toBeNull()
    expect(el.querySelector('#matPool .cand .cand-channel')).toBeNull()
    expect(el.querySelector('#viewPool .cand .cand-channel')).toBeNull()
    act(() => { (el.querySelector('#matPool .cand[data-i="0"]') as HTMLButtonElement).click() })
    await settle()
    expect(el.querySelector('#detail .cd-side .cd-kv:nth-child(3) .v')?.textContent).toBe('来源读不到')
    act(() => { (el.querySelector('#viewPool .cand') as HTMLButtonElement).click() })
    await settle()
    expect(el.querySelector('#detail .cd-side .cd-kv:nth-child(3) .v')?.textContent).toBe('来源未记录')
  })

  it('S2 候选按池独立：素材读不到显示错误+重试，另一池真实为空显示空态；重试后素材变空态', async () => {
    let materialCalls = 0
    const candidateBoard = vi.fn(async (input?: { pool?: string }) => {
      if (input?.pool === 'material') {
        materialCalls += 1
        return materialCalls === 1
          ? { state: 'unavailable' as const, reasonCode: 'candidate-board-unreadable' }
          : { state: 'available' as const, board: {
            pools: {
              material: { items: [], counts: { writable: 0, total: 0 } },
              view: { items: [], counts: { writable: 0, total: 0 } }
            }, gateStrip: [], recentDecision: null } }
      }
      return { state: 'available' as const, board: {
        pools: {
          material: { items: [], counts: { writable: 0, total: 0 } },
          view: { items: [], counts: { writable: 0, total: 0 } }
        }, gateStrip: [], recentDecision: null } }
    })
    const el = renderPage(clientOf({ rows: [], candidateBoard }))
    await settle()
    expect(el.querySelector('#matPool .state-view[data-state="error"]')?.textContent ?? '').toContain('这次没读到候选素材')
    expect(el.querySelectorAll('#matPool .cand')).toHaveLength(0)
    expect(el.querySelectorAll('#viewPool .cand')).toHaveLength(0)
    expect(el.querySelector('#viewPool .state-view[data-state="empty"]')?.textContent).toContain('还没有候选观点')
    expect(el.querySelector('.view-panel .panel-h .meta')?.textContent).toBe('')
    const retry = el.querySelector('#matPool .state-view__action') as HTMLButtonElement
    act(() => { retry.click() })
    await settle()
    expect(materialCalls).toBe(2)
    expect(el.querySelector('#matPool .state-view[data-state="empty"]')?.textContent).toContain('还没有候选素材')
    expect(el.querySelector('.mat-panel .panel-h .meta')?.textContent).toBe('')
  })

  it('列表读不到（错误+重试，不画空），详情读不到同样错误+重试，重试成功显示真值', async () => {
    let boardCalls = 0
    let detailCalls = 0
    const rows = [publishedA]
    const details = new Map<string, PostRunSource | null | 'throw'>([[publishedA.postId, 'throw']])
    const client: NewsroomReadClient = {
      listBoard: async () => {
        boardCalls += 1
        return boardCalls === 1
          ? { state: 'unavailable', reasonCode: 'post-board-list-unavailable' }
          : { state: 'available', rows, counts: { drafting: 0, ready: 0, published: 1 } }
      },
      postDetail: async () => {
        detailCalls += 1
        if (detailCalls === 1) return null
        return sourceOf(publishedA, { bodyText: '已发正文' })
      },
      listRuntime: async () => ({ state: 'available', orders: [] })
    }
    const el = renderPage(client)
    await settle()
    expect(el.querySelectorAll('#writingGrid .state-view[data-state="error"]')).toHaveLength(1)
    expect(el.querySelectorAll('#pubList .state-view[data-state="error"]')).toHaveLength(1)
    expect(el.querySelector('#writingGrid')?.textContent ?? '').toContain('这次没读到发帖记录')
    expect(el.querySelector('#pubList')?.textContent ?? '').toContain('这次没读到发帖记录')
    expect(el.querySelector('#writingGrid')?.textContent ?? '').not.toContain('当前没有 drafting 单')
    expect(el.querySelector('#pubList')?.textContent ?? '').not.toContain('还没有已发成帖')
    expect(el.querySelector('.top .pills')?.textContent ?? '').toContain('发帖库 · 读不到')
    expect(el.querySelector('.top .pills')?.textContent ?? '').not.toContain('0 已发')

    const retry = el.querySelector('#writingGrid .state-view__action') as HTMLButtonElement
    expect(retry).not.toBeNull()
    act(() => { retry.click() })
    await settle()
    expect(el.querySelector('#detail .detail-body')).not.toBeNull()
    expect(el.querySelector('#detail')?.textContent ?? '').toContain('这一单的详情这次没读到')
    expect(el.querySelector('#detail')?.textContent ?? '').not.toContain('（无标题）')
    const detailRetry = el.querySelector('#detail .state-view__action') as HTMLButtonElement
    act(() => { detailRetry.click() })
    await settle()
    expect(el.querySelector('#detail pre')?.textContent).toBe('已发正文')
    expect(el.querySelector('.top .pills')?.textContent ?? '').toContain('发帖库 · 0 在编 / 0 成稿 / 1 已发')
  })

  it('无运行单静止：无 3.6s 步进与时钟；15 秒内无变化；卸载后无残留', async () => {
    const el = renderPage(clientOf({ rows: [], runtime: { state: 'available', orders: [] } }))
    await settle()
    expect(el.querySelector('.handoff')).toBeNull()
    expect(el.querySelector('#snakeStatus')?.textContent).toBe('待命中 · 没有运行中的单')
    expect(el.querySelector('#dispatch')?.textContent ?? '').toContain('待命中 · 没有运行中的单')
    expect(el.querySelector('.crew-live')?.textContent).toBe('待命中')
    expect(el.querySelectorAll('.ws.is-busy')).toHaveLength(0)
    const before = el.textContent
    act(() => { vi.advanceTimersByTime(15_000) })
    await settle()
    expect(el.querySelector('.handoff')).toBeNull()
    expect(el.querySelector('.crew-live')?.textContent).toBe('待命中')
    expect(el.textContent).toBe(before)
    act(() => { root?.unmount() })
    root = null
    expect(vi.getTimerCount()).toBe(0)
  })

  it('NewsroomSurface 壳仍由 SideDrawer 承载，顶栏进 headerSlot、正文同一份真实体', async () => {
    const onClose = vi.fn()
    const target = document.createElement('button')
    document.body.appendChild(target)
    const el = renderElement(createElement(NewsroomSurface, { onClose, returnFocusTo: target, client: clientOf({ rows: [] }) }))
    await settle()
    expect(el.querySelector('.we-newsroom--surface')).not.toBeNull()
    expect(el.querySelector('.side-drawer')).not.toBeNull()
    expect(el.querySelector('.side-drawer__body > .we-nr-body .main')).not.toBeNull()
    expect(el.querySelectorAll('.cand-panel')).toHaveLength(2)
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(onClose).toHaveBeenCalledTimes(1)
    act(() => { root?.unmount() })
    root = null
    expect(vi.getTimerCount()).toBe(0)
    target.remove()
  })

  it('顶栏右上角生成帖子按钮：两宿主都有、9 态新文案、各 code 出状态，不替换两药丸', async () => {
    const dsh = { postGeneration: vi.fn(async () => ({ ok: true, code: 'handed' })) }
    ;(window as unknown as { platform?: unknown }).platform = { dsh }
    const el = renderPage(clientOf({ rows: [] }))
    await settle()
    const pills = el.querySelector('.top .pills')!
    expect(pills.querySelectorAll('.pill')).toHaveLength(2)
    const btn = (): HTMLButtonElement => el.querySelector('.top .pills .ant-btn') as HTMLButtonElement
    expect(btn()).not.toBeNull()
    expect(btn().textContent).toContain('生成帖子')
    expect(btn().disabled).toBe(false)

    let resolve!: (value: { ok: boolean; code: string }) => void
    dsh.postGeneration.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    await act(async () => { btn().click() })
    expect(btn().textContent).toContain('正在按评分生成')
    expect(btn().classList.contains('ant-btn-loading')).toBe(true)
    await act(async () => { resolve({ ok: true, code: 'handed' }) })
    await settle()
    expect(btn().textContent).toContain('已开始生成')
    expect(pills.querySelector('[role="status"]')?.textContent).toBe('已开始生成')
    await act(async () => { vi.advanceTimersByTime(4_000) })
    await settle()

    const cases: Array<[string, string, number]> = [
      ['scoring', '候选还在评分，稍后再试', 3_000],
      ['empty', '现在没有可选的素材', 4_000],
      ['unreadable', '读不到候选池，稍后再试', 3_000],
      ['busy', '上一单还在处理，稍后再试', 4_000],
      ['failed', '没开始生成，稍后再试', 3_000]
    ]
    for (const [code, expected, ms] of cases) {
      dsh.postGeneration.mockResolvedValueOnce({ ok: false, code })
      await act(async () => { btn().click() })
      await settle()
      expect(btn().textContent).toContain(expected)
      expect(pills.querySelector('[role="status"]')?.textContent).toBe(expected)
      await act(async () => { vi.advanceTimersByTime(ms) })
    }
    dsh.postGeneration.mockResolvedValueOnce({ ok: false, code: 'not-wired' })
    await act(async () => { btn().click() })
    await settle()
    expect(btn().disabled).toBe(true)
    expect(btn().getAttribute('aria-label')).toBe('生成帖子（未接线：主进程桥没连上）')
    resetRendered()

    const surface = renderElement(createElement(NewsroomSurface, { onClose: vi.fn(), client: clientOf({ rows: [] }) }))
    await settle()
    expect(surface.querySelector('.we-nr-top .top .pills .ant-btn')?.textContent).toContain('生成帖子')
    expect(surface.querySelectorAll('.we-nr-top .top .pills .pill')).toHaveLength(2)
    resetRendered()

    const en = renderElement(createElement(NewsroomScreen, {
      resolveText: (key, params) => resolveNewsroomKeyText('en-US', key, params),
      client: clientOf({ rows: [] }),
      formatTime: (iso: string) => `FMT(${iso})`
    }))
    await settle()
    expect(en.querySelector('.top .pills .ant-btn')?.textContent).toContain('Generate post')
    expect(en.querySelectorAll('.top .pills .pill')).toHaveLength(2)
  })
})


describe('在编标题未产出时显示群名称（界面口径）', () => {
  it('在编卡片/详情标题为空时显示群名；有标题显示标题；申猴群名/非群名回落占位；已发空标题不拿群名当标题', async () => {
    const noTitleWithGroup = row({
      postId: 'postgen:巳蛇 · 生成帖子 · Binance 监控标签 08:39:32@2026-12-25T00:39:32.000Z',
      boardState: 'drafting', title: '', groupName: '巳蛇 · 生成帖子 · Binance 监控标签 08:39:32', bodyChars: 0, updatedAt: '2026-12-25T00:40:00.000Z'
    })
    const noTitleMonkey = row({
      postId: 'postgen:发稿·申猴重点舆情 08:39:32@2026-12-25T00:39:32.000Z',
      boardState: 'drafting', title: '', groupName: '发稿·申猴重点舆情 08:39:32', bodyChars: 0, updatedAt: '2026-12-25T00:39:00.000Z'
    })
    const titledWithGroup = row({
      postId: 'postgen:正式标题单@2026-12-25T00:30:00.000Z',
      boardState: 'drafting', title: '正式标题已经写出来了', groupName: '巳蛇 · 生成帖子 · 正式标题单 08:30:00', bodyChars: 5, updatedAt: '2026-12-25T00:35:00.000Z'
    })
    const publishedUntitled = row({
      postId: 'postgen:已发无标题单@2026-12-25T00:20:00.000Z',
      boardState: 'published', title: '', groupName: '巳蛇 · 生成帖子 · 已发无标题单 08:20:00', bodyChars: 0, updatedAt: '2026-12-25T00:25:00.000Z'
    })
    const rows = [noTitleWithGroup, noTitleMonkey, titledWithGroup, publishedUntitled]
    const details = new Map<string, PostRunSource>([
      [noTitleWithGroup.postId, sourceOf(noTitleWithGroup, { bodyText: '' })],
      [noTitleMonkey.postId, sourceOf(noTitleMonkey, { bodyText: '' })],
      [titledWithGroup.postId, sourceOf(titledWithGroup, { bodyText: '正文' })],
      [publishedUntitled.postId, sourceOf(publishedUntitled, { bodyText: '' })]
    ])
    const el = renderPage(clientOf({ rows, details }))
    await settle()
    const cards = Array.from(el.querySelectorAll('#writingGrid .hot-card'))
    const cardTitleOf = (postId: string): string => {
      const card = Array.from(el.querySelectorAll<HTMLButtonElement>('#writingGrid .hot-card'))
        .find((node) => node.textContent?.includes(postId.slice(0, 18)) || node.querySelector('.title') !== null)
      return card?.querySelector('.title')?.textContent ?? ''
    }
    // 顺序按 updatedAt 倒序：Bearer 群名、申猴、正式标题。
    expect(cards[0]?.querySelector('.title')?.textContent).toBe('巳蛇 · 生成帖子 · Binance 监控标签 08:39:32')
    expect(cards[1]?.querySelector('.title')?.textContent).toBe('（标题尚未写出）')
    expect(cards[2]?.querySelector('.title')?.textContent).toBe('正式标题已经写出来了')

    // 点无标题在编卡：详情 h3 同一群名。
    act(() => { (cards[0] as HTMLButtonElement).click() })
    await settle()
    expect(el.querySelector('#detail h3')?.textContent).toBe('巳蛇 · 生成帖子 · Binance 监控标签 08:39:32')
    // 有正式标题的卡：显示正式标题。
    act(() => { (cards[2] as HTMLButtonElement).click() })
    await settle()
    expect(el.querySelector('#detail h3')?.textContent).toBe('正式标题已经写出来了')
    // 已发空标题仍按已发占位，不拿群名。
    expect(el.querySelector('#pubList .news-item .ttl')?.textContent).toBe('（无标题）')
    void cardTitleOf
  })

  it('群名只隐藏申猴自己的群：巳蛇生成群话题含申猴时仍显示群名作在编标题', async () => {
    const hotGroup = '巳蛇 · 生成帖子 · 申猴 新上榜热点 2 条 11:12:03'
    const hotPost = row({
      postId: `postgen:${hotGroup}@2026-12-25T03:12:03.000Z`,
      boardState: 'drafting', title: '', groupName: hotGroup, bodyChars: 0, updatedAt: '2026-12-25T03:12:10.000Z'
    })
    const el = renderPage(clientOf({
      rows: [hotPost],
      details: new Map([[hotPost.postId, sourceOf(hotPost, { bodyText: '' })]])
    }))
    await settle()
    expect(el.querySelector('#writingGrid .hot-card .title')?.textContent).toBe(hotGroup)
    act(() => { (el.querySelector('#writingGrid .hot-card') as HTMLButtonElement).click() })
    await settle()
    expect(el.querySelector('#detail h3')?.textContent).toBe(hotGroup)
  })
})


describe('§9.34 成稿与已发：列表/详情/发送按钮', () => {
  it('成稿行有发送、已发行无按钮；详情成稿无发送；点发送成功变已发并重排/计数更新', async () => {
    const readyRow = row({ postId: 'post-ready-ui', boardState: 'ready', title: '成稿标题', bodyChars: 220, updatedAt: '2026-12-22T14:00:00.000Z', createdAt: '2026-12-22T13:00:00.000Z' })
    const pubRow = row({ postId: 'post-pub-ui', boardState: 'published', title: '已发标题', bodyChars: 100, updatedAt: '2026-12-22T12:00:00.000Z', createdAt: '2026-12-22T11:00:00.000Z' })
    const rows: PostBoardListRow[] = [readyRow, pubRow]
    const details = new Map<string, PostRunSource>([
      [readyRow.postId, sourceOf(readyRow, { bodyText: '成稿正文' })],
      [pubRow.postId, sourceOf(pubRow, { bodyText: '已发正文' })]
    ])
    const calls: string[] = []
    let resolveSend!: (value: unknown) => void
    const client = clientOf({
      rows, details,
      sendPost: async (postId) => { calls.push(postId); return await new Promise((resolve) => { resolveSend = resolve as never }) as never }
    })
    const el = renderPage(client)
    await settle()
    // 成稿与已发混排；默认选中最新成稿；成稿金色 chip + 发送，已发无按钮。
    const items = [...el.querySelectorAll('#pubList .news-item')]
    expect(items).toHaveLength(2)
    expect(items[0]!.querySelector('.badge-pol.ready')?.textContent).toBe('成稿')
    expect(items[0]!.querySelector('.news-send')?.textContent).toBe('发送')
    expect(items[1]!.querySelector('.news-send')).toBeNull()
    expect(el.querySelector('#pubList .news-item.active .ttl')?.textContent).toBe('成稿标题')
    expect(el.querySelector('#detail .kicker')?.textContent).toBe('成稿 · ready')
    expect(el.querySelector('#detail .detail-chips .chip.ready')?.textContent).toBe('成稿')
    expect(el.querySelector('#detail .news-send')).toBeNull()
    expect(el.querySelector('.top .pills')?.textContent ?? '').toContain('发帖库 · 0 在编 / 1 成稿 / 1 已发')
    const sendButton = items[0]!.querySelector('.news-send') as HTMLButtonElement
    act(() => { sendButton.click() })
    expect(calls).toEqual(['post-ready-ui'])
    expect(sendButton.disabled).toBe(true)
    expect(sendButton.getAttribute('aria-busy')).toBe('true')
    expect(sendButton.querySelector('.loading-spinner, .loading-state')).not.toBeNull()
    act(() => { sendButton.click() })
    expect(calls).toHaveLength(1)

    const updated = row({ postId: 'post-ready-ui', boardState: 'published', title: '成稿标题', bodyChars: 220, updatedAt: '2026-12-22T15:00:00.000Z', createdAt: '2026-12-22T13:00:00.000Z' })
    rows.splice(0, rows.length, updated, pubRow)
    details.set(readyRow.postId, sourceOf(updated, { bodyText: '成稿正文' }))
    act(() => { resolveSend({ ok: true, state: 'published', confirmed: true }) })
    await settle()
    const after = [...el.querySelectorAll('#pubList .news-item')]
    expect(after[0]!.querySelector('.badge-pol.published')?.textContent).toBe('已发')
    expect(after[0]!.querySelector('.news-send')).toBeNull()
    expect(el.querySelector('#detail .kicker')?.textContent).toBe('已发成帖 · published')
    expect(el.querySelector('.top .pills')?.textContent ?? '').toContain('发帖库 · 0 在编 / 0 成稿 / 2 已发')
  })

  it('发送本地失败：保持成稿、按钮恢复、行内一行 role=status 错误，再点可重试', async () => {
    const readyRow = row({ postId: 'post-send-fail-ui', boardState: 'ready', title: '失败重试标题', bodyChars: 220, updatedAt: '2026-12-22T14:00:00.000Z' })
    const details = new Map<string, PostRunSource>([[readyRow.postId, sourceOf(readyRow, { bodyText: '正文' })]])
    let fail = true
    const calls: string[] = []
    const client = clientOf({
      rows: [readyRow], details,
      sendPost: async (postId) => {
        calls.push(postId)
        return fail
          ? ({ ok: false, code: 'failed', state: 'ready' } as never)
          : ({ ok: true, state: 'published', confirmed: true } as never)
      }
    })
    const el = renderPage(client)
    await settle()
    const button = el.querySelector('#pubList .news-send') as HTMLButtonElement
    act(() => { button.click() })
    await settle()
    expect(calls).toEqual(['post-send-fail-ui'])
    expect(el.querySelector('#pubList .badge-pol.ready')?.textContent).toBe('成稿')
    expect(el.querySelector('#pubList .news-send-error')?.getAttribute('role')).toBe('status')
    expect(el.querySelector('#pubList .news-send-error')?.textContent).toBe('没标成已发，再试一次')
    expect((el.querySelector('#pubList .news-send') as HTMLButtonElement).disabled).toBe(false)
    fail = false
    act(() => { (el.querySelector('#pubList .news-send') as HTMLButtonElement).click() })
    await settle()
    expect(calls).toEqual(['post-send-fail-ui', 'post-send-fail-ui'])
  })

  it('详情无发送按钮（殿/整页同组件）；帖子详情已发 chip 文案为「已发」', async () => {
    const pubRow = row({ postId: 'post-pub-only', boardState: 'published', title: '已发标题', bodyChars: 10, updatedAt: '2026-12-22T12:00:00.000Z' })
    const details = new Map<string, PostRunSource>([[pubRow.postId, sourceOf(pubRow, { bodyText: '已发正文' })]])
    const el = renderPage(clientOf({ rows: [pubRow], details }))
    await settle()
    expect(el.querySelector('#detail .detail-chips .chip')?.textContent).toBe('已发')
    expect(el.querySelector('#detail .news-send')).toBeNull()
  })
})
