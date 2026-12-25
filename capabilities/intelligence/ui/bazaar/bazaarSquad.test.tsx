// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'
import type { MonkeySquadMember, MonkeySquadStatusResult, MonkeySquadTaskKind } from '../../contracts/monkeySquadStatus'
import type { NewsSentimentAutoAnalysisView } from '../../news-sentiment/newsSentimentAutoAnalysis'
import { bazaarFixtureSnapshot } from './bazaarFixtureData'
import { createBazaarFixtureClients, defaultSquadMembers } from './bazaar.fixtures'
import { BazaarPage, BazaarScreen } from './BazaarScreen'
import { resolveBazaarKeyText } from './bazaarTextRuntime'
import { makeBazaarTime } from './bazaarTime'

const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveBazaarKeyText('zh-CN', key, params)
const timeUtc = makeBazaarTime('UTC', 'zh-CN')

const originalMatchMedia = (globalThis as unknown as { matchMedia?: unknown }).matchMedia
const originalGetContext = HTMLCanvasElement.prototype.getContext
let host: HTMLDivElement | null = null
let root: Root | null = null

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

function stubMatchMedia(): void {
  ;(globalThis as unknown as { matchMedia: unknown }).matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false
  }))
}

async function renderElement(element: ReturnType<typeof createElement>): Promise<HTMLDivElement> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(element) })
  await flush()
  return host
}

function member(overrides: Partial<MonkeySquadMember> & Pick<MonkeySquadMember, 'agentId'>): MonkeySquadMember {
  return {
    zodiacKey: `deputy-${overrides.agentId}`,
    role: 'deputy',
    ownerAgentId: 'zodiac-monkey',
    name: { 'zh-CN': overrides.agentId, 'en-US': overrides.agentId },
    roleTitle: { 'zh-CN': '新闻分析', 'en-US': 'News analysis' },
    order: '0900',
    tone: 'mo',
    status: 'idle',
    ...overrides
  }
}

function squadAvailable(
  members: readonly MonkeySquadMember[],
  overrides?: Partial<Extract<MonkeySquadStatusResult, { state: 'available' }>>
): MonkeySquadStatusResult {
  return {
    state: 'available',
    asOf: '2026-12-25T04:00:00.000Z',
    members,
    sources: { analysisRuns: 'available', taskRegistry: 'available' },
    ...(overrides ?? {})
  }
}

async function renderPage(options: Parameters<typeof createBazaarFixtureClients>[0] = {}): Promise<HTMLDivElement> {
  const fixture = createBazaarFixtureClients(options)
  return renderElement(createElement(BazaarPage, {
    client: fixture.client,
    boardClient: fixture.boardClient,
    bloggerClient: fixture.bloggerClient,
    squadClient: fixture.squadClient,
    sourceHealthClient: fixture.sourceHealthClient,
    resolveText: resolveZh,
    time: timeUtc
  }))
}

beforeEach(() => {
  vi.useFakeTimers()
  stubMatchMedia()
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
})

afterEach(() => {
  if (root !== null) {
    act(() => { root?.unmount() })
    root = null
  }
  host?.remove()
  host = null
  vi.useRealTimers()
  ;(globalThis as unknown as { matchMedia: unknown }).matchMedia = originalMatchMedia
  HTMLCanvasElement.prototype.getContext = originalGetContext
})

describe('申猴班组动态名单与真实状态（bazaar 班组卡）', () => {
  it('按读口动态渲染全部小弟（2/4/6 人都不固定），每卡自己的名字/岗位/状态/任务；不含申猴、无按钮/假进度', async () => {
    const members: readonly MonkeySquadMember[] = [
      member({
        agentId: 'zodiac-monkey-fetch', tone: 'qing', name: { 'zh-CN': '青尾', 'en-US': 'Qingwei' },
        roleTitle: { 'zh-CN': '取数', 'en-US': 'Fetch' }, order: '0901', status: 'running',
        task: { kind: 'hot-topics', label: 'classify', startedAt: '2026-12-25T11:58:00.000Z' }
      }),
      member({
        agentId: 'zodiac-monkey-digest', name: { 'zh-CN': '墨尾', 'en-US': 'Mowei' },
        roleTitle: { 'zh-CN': '提炼', 'en-US': 'Distill' }, order: '0902', status: 'running',
        task: { kind: 'news-analysis', title: '墨尾自己的任务标题', runId: 'run-mo' }
      }),
      member({
        agentId: 'zodiac-monkey-news-a', name: { 'zh-CN': '白尾', 'en-US': 'Baiwei' },
        roleTitle: { 'zh-CN': '新闻分析', 'en-US': 'News analysis' }, order: '0903', status: 'running',
        task: { kind: 'news-analysis', title: '白尾正在分析的新闻', runId: 'run-a' }
      }),
      member({
        agentId: 'zodiac-monkey-news-b', name: { 'zh-CN': '朱尾', 'en-US': 'Zhuwei' },
        roleTitle: { 'zh-CN': '新闻分析', 'en-US': 'News analysis' }, order: '0904', status: 'queued',
        task: { kind: 'news-analysis', title: '朱尾排队中的新闻', runId: 'run-b', queuedAt: '2026-12-25T04:00:00.000Z' }
      }),
      member({
        agentId: 'zodiac-monkey-extra-a', name: { 'zh-CN': '灰尾', 'en-US': 'Huiwei' },
        roleTitle: { 'zh-CN': '新闻分析', 'en-US': 'News analysis' }, order: '0905', status: 'idle',
        task: { kind: 'news-analysis', title: '空闲不应显示任务' }
      }),
      member({
        agentId: 'zodiac-monkey-extra-b', name: { 'zh-CN': '褐尾', 'en-US': 'Hewei' },
        roleTitle: { 'zh-CN': '新闻分析', 'en-US': 'News analysis' }, order: '0906', status: 'unknown',
        task: { kind: 'news-analysis', title: '未知也不应显示任务' }, unknownReason: 'analysis-runs-unavailable'
      })
    ]
    const el = await renderPage({ squadStatus: squadAvailable(members) })
    const crew = el.querySelector('.deputies')!
    expect(crew).not.toBeNull()
    const cards = [...crew.querySelectorAll('.dep')]
    expect(cards).toHaveLength(6)
    expect(crew.textContent).not.toContain('申猴')
    expect(cards.map((card) => card.querySelector('.name')?.textContent)).toEqual(['青尾', '墨尾', '白尾', '朱尾', '灰尾', '褐尾'])
    expect(cards.map((card) => card.querySelector('.r')?.textContent)).toEqual(['取数', '提炼', '新闻分析', '新闻分析', '新闻分析', '新闻分析'])
    expect(cards.map((card) => card.querySelector('.st')?.textContent)).toEqual([
      '运行中', '运行中', '运行中', '排队中', '空闲', '状态未知'
    ])
    // 只有 running 有状态点/动画类；queued/idle/unknown 静止
    expect(cards.map((card) => card.querySelector('.st .dot') !== null)).toEqual([true, true, true, false, false, false])
    expect(cards.map((card) => card.classList.contains('is-running'))).toEqual([true, true, true, false, false, false])
    // 每卡只显示自己的真实任务标题；非新闻只给 label 不编标题；queued 显示；idle/unknown 留空
    expect(cards.map((card) => card.querySelector('.dep-title')?.textContent)).toEqual([
      '热点分类', '墨尾自己的任务标题', '白尾正在分析的新闻', '朱尾排队中的新闻', '', ''
    ])
    expect(crew.querySelectorAll('.meter')).toHaveLength(0)
    expect(crew.querySelectorAll('button, [tabindex], [role="button"], [aria-live]')).toHaveLength(0)
  })

  it('轮播切换不改变班组卡：每张卡任务/状态不跟当前 deck 标题变', async () => {
    const el = await renderPage({
      squadMembers: defaultSquadMembers.map((row) => row.agentId === 'zodiac-monkey-news-a'
        ? { ...row, status: 'running' as const, task: { kind: 'news-analysis' as const, title: '白尾的任务', runId: 'run-a' } }
        : row)
    })
    const before = [...el.querySelectorAll('.dep')]
    const titlesBefore = before.map((card) => card.querySelector('.dep-title')?.textContent)
    act(() => { vi.advanceTimersByTime(3400) })
    await flush()
    const after = [...el.querySelectorAll('.dep')]
    expect(after.map((card) => card.querySelector('.dep-title')?.textContent)).toEqual(titlesBefore)
    expect(after.map((card) => card.querySelector('.st')?.textContent)).toEqual(
      before.map((card) => card.querySelector('.st')?.textContent)
    )
    expect(after[2]?.querySelector('.dep-title')?.textContent).toBe('白尾的任务')
  })

  it('青尾/墨尾主职责任务按真实 label 映射可读任务名（不印内部 token），direct/其它回落处理中；idle/unknown 留空', async () => {
    const cases: readonly { kind: MonkeySquadTaskKind; label: string; status: 'running' | 'queued'; expected: string }[] = [
      { kind: 'hot-topics', label: 'classify', status: 'running', expected: '热点分类' },
      { kind: 'hot-topics', label: 'patrol', status: 'running', expected: '热点盯榜' },
      { kind: 'hot-topics', label: 'summary', status: 'queued', expected: '热点综述' },
      { kind: 'blogger-lead', label: 'lead', status: 'running', expected: '观点研判' },
      { kind: 'blogger-value', label: 'value', status: 'running', expected: '信息价值判定' },
      { kind: 'hot-topics', label: 'direct', status: 'running', expected: '处理中' },
      { kind: 'blogger-lead', label: 'unknown-label', status: 'queued', expected: '处理中' }
    ]
    for (const entry of cases) {
      const memberRow = entry.kind === 'hot-topics'
        ? member({
          agentId: 'zodiac-monkey-fetch', tone: 'qing', name: { 'zh-CN': '青尾', 'en-US': 'Qingwei' },
          roleTitle: { 'zh-CN': '取数', 'en-US': 'Fetch' }, status: entry.status,
          task: { kind: entry.kind, label: entry.label }
        })
        : member({
          agentId: 'zodiac-monkey-digest', name: { 'zh-CN': '墨尾', 'en-US': 'Mowei' },
          roleTitle: { 'zh-CN': '提炼', 'en-US': 'Distill' }, status: entry.status,
          task: { kind: entry.kind, label: entry.label }
        })
      const el = await renderPage({ squadStatus: squadAvailable([memberRow]) })
      const card = el.querySelector('.dep')!
      expect(card.querySelector('.dep-title')?.textContent, `${entry.kind}:${entry.label}`).toBe(entry.expected)
      expect(card.textContent).not.toContain(entry.label === 'unknown-label' ? 'unknown-label' : entry.label)
      act(() => { root?.unmount() }); root = null; host?.remove(); host = null
    }
    // 新闻 run 真实标题优先于任何映射；无标题不编
    const newsEl = await renderPage({
      squadStatus: squadAvailable([
        member({
          agentId: 'zodiac-monkey-fetch', tone: 'qing', status: 'running',
          task: { kind: 'news-analysis', title: '这条新闻的真实标题', label: 'classify' }
        }),
        member({
          agentId: 'zodiac-monkey-digest', status: 'running',
          task: { kind: 'news-analysis' }
        }),
        member({
          agentId: 'zodiac-monkey-news-a', status: 'idle',
          task: { kind: 'hot-topics', label: 'classify' }
        }),
        member({
          agentId: 'zodiac-monkey-news-b', status: 'unknown',
          task: { kind: 'blogger-value', label: 'value' }
        })
      ])
    })
    expect([...newsEl.querySelectorAll('.dep-title')].map((node) => node.textContent)).toEqual([
      '这条新闻的真实标题', '', '', ''
    ])
  })

  it('5 人以上仍全量渲染卡片（内部滚动由 CSS 承担），0 人时不渲染班组区', async () => {
    const five = [
      ...defaultSquadMembers,
      member({ agentId: 'zodiac-monkey-extra', name: { 'zh-CN': '灰尾', 'en-US': 'Huiwei' }, order: '0905' })
    ]
    const el = await renderPage({ squadStatus: squadAvailable(five) })
    expect(el.querySelectorAll('.dep')).toHaveLength(5)
    act(() => { root?.unmount() }); root = null; host?.remove(); host = null

    const empty = await renderPage({ squadStatus: squadAvailable([]) })
    expect(empty.querySelectorAll('.dep')).toHaveLength(0)
    expect(empty.querySelector('.deputies')).toBeNull()
  })

  it('整体 unavailable 走平台错误态并可重试；重试成功后显示名单', async () => {
    let calls = 0
    const client = {
      getStatus: async (): Promise<MonkeySquadStatusResult> => {
        calls += 1
        return calls === 1
          ? { state: 'unavailable', reason: 'squad-status-runtime-unavailable' }
          : squadAvailable(defaultSquadMembers)
      }
    }
    const fixture = createBazaarFixtureClients()
    const el = await renderElement(createElement(BazaarPage, {
      client: fixture.client, boardClient: fixture.boardClient, bloggerClient: fixture.bloggerClient,
      squadClient: client, resolveText: resolveZh, time: timeUtc
    }))
    expect(el.querySelector('.deputies .state-view')).not.toBeNull()
    expect(el.querySelectorAll('.dep')).toHaveLength(0)
    expect(el.querySelector('.deputies')?.textContent).toContain('班组状态没有读出来')
    const retry = el.querySelector<HTMLButtonElement>('.deputies .state-view button')
    expect(retry).not.toBeNull()
    act(() => { retry!.click() })
    await flush()
    expect(calls).toBe(2)
    expect(el.querySelectorAll('.dep')).toHaveLength(4)
    expect(el.querySelector('.deputies .state-view')).toBeNull()
  })

  it('单成员源不可用落 unknown 且任务名留空；读失败清掉上次 running，不沿用旧状态', async () => {
    let current: MonkeySquadStatusResult = squadAvailable(defaultSquadMembers.map((row) =>
      row.agentId === 'zodiac-monkey-news-a'
        ? { ...row, status: 'running' as const, task: { kind: 'news-analysis' as const, title: '正在跑', runId: 'run-a' } }
        : row))
    const client = { getStatus: async (): Promise<MonkeySquadStatusResult> => current }
    const fixture = createBazaarFixtureClients()
    const el = await renderElement(createElement(BazaarPage, {
      client: fixture.client, boardClient: fixture.boardClient, bloggerClient: fixture.bloggerClient,
      squadClient: client, resolveText: resolveZh, time: timeUtc
    }))
    expect(el.querySelectorAll('.dep')[2]?.querySelector('.dep-title')?.textContent).toBe('正在跑')

    current = squadAvailable(defaultSquadMembers.map((row) =>
      row.agentId === 'zodiac-monkey-news-a'
        ? { ...row, status: 'unknown' as const, unknownReason: 'analysis-runs-unavailable' as const }
        : row), {
      state: 'available',
      sources: { analysisRuns: 'unavailable', taskRegistry: 'available' }
    })
    act(() => { vi.advanceTimersByTime(15_000) })
    await flush()
    const card = el.querySelectorAll('.dep')[2]!
    expect(card.className).toContain('is-unknown')
    expect(card.querySelector('.st')?.textContent).toBe('状态未知')
    expect(card.querySelector('.dep-title')?.textContent).toBe('')
    expect(card.querySelector('.st .dot')).toBeNull()

    // 下一轮读取整体失败：不保留上次的 running/任务，落错误态
    act(() => { root?.unmount() }); root = null; host?.remove(); host = null
    let calls = 0
    const flaky = {
      getStatus: async (): Promise<MonkeySquadStatusResult> => {
        calls += 1
        if (calls === 1) return squadAvailable(defaultSquadMembers.map((row) => row.agentId === 'zodiac-monkey-fetch'
          ? { ...row, status: 'running' as const, task: { kind: 'hot-topics' as const, label: 'classify' } }
          : row))
        throw new Error('ipc down')
      }
    }
    const flakyEl = await renderElement(createElement(BazaarPage, {
      client: fixture.client, boardClient: fixture.boardClient, bloggerClient: fixture.bloggerClient,
      squadClient: flaky, resolveText: resolveZh, time: timeUtc
    }))
    expect(flakyEl.querySelectorAll('.dep')[0]?.querySelector('.st')?.textContent).toBe('运行中')
    act(() => { vi.advanceTimersByTime(15_000) })
    await flush()
    expect(flakyEl.querySelector('.deputies .state-view')).not.toBeNull()
    expect(flakyEl.querySelectorAll('.dep')).toHaveLength(0)
    expect(flakyEl.querySelector('.deputies')?.textContent).not.toContain('运行中')
  })
})

describe('共享 15s 轮询（仅 bazaar 可见且 active，一次取全部，失活即停）', () => {
  it('进入时取一次；轮播 3.4s 不重读；15s 再取一次；失活停止轮询与清状态，切回恢复', async () => {
    const calls: number[] = []
    const client = {
      getStatus: async (): Promise<MonkeySquadStatusResult> => {
        calls.push(Date.now())
        return squadAvailable(defaultSquadMembers)
      }
    }
    const fixture = createBazaarFixtureClients()
    const screen = (active: boolean) => createElement(PageActivationProvider, {
      active,
      children: createElement(BazaarScreen, {
        client: fixture.client, boardClient: fixture.boardClient, bloggerClient: fixture.bloggerClient,
        squadClient: client, resolveText: resolveZh, time: timeUtc
      })
    })
    const el = await renderElement(screen(true))
    expect(calls).toHaveLength(1)
    expect(el.querySelectorAll('.dep')).toHaveLength(4)
    // 轮播 3.4s 只换 deck，不触发班组重读
    act(() => { vi.advanceTimersByTime(3400) })
    await flush()
    expect(calls).toHaveLength(1)
    act(() => { vi.advanceTimersByTime(15_000) })
    await flush()
    expect(calls).toHaveLength(2)
    // 失活（页签不活动）：停轮询、清掉上次状态；再走 30s 不再调用
    act(() => { root?.render(screen(false)) })
    await flush()
    act(() => { vi.advanceTimersByTime(30_000) })
    await flush()
    expect(calls).toHaveLength(2)
    expect(el.querySelectorAll('.dep')).toHaveLength(0)
    // 切回 active：立刻重新取一次
    act(() => { root?.render(screen(true)) })
    await flush()
    expect(calls).toHaveLength(3)
    expect(el.querySelectorAll('.dep')).toHaveLength(4)
    act(() => { root?.unmount() })
    root = null
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('顶栏当前 running 新闻药丸按实际作者（角色表顺序去重，不挂申猴）', () => {
  it('多个 running 作者按角色表顺序去重连接；作者未知只显示通用状态词', async () => {
    const authors = new Map<string, NewsSentimentAutoAnalysisView>([
      ['zodiac-monkey-news-b', {
        state: 'pending', runStatus: 'running',
        authorAgentId: 'zodiac-monkey-news-b', authorName: { 'zh-CN': '朱尾', 'en-US': 'Zhuwei' }
      }],
      ['zodiac-monkey-news-a', {
        state: 'pending', runStatus: 'running',
        authorAgentId: 'zodiac-monkey-news-a', authorName: { 'zh-CN': '白尾', 'en-US': 'Baiwei' }
      }],
      ['zodiac-monkey-fetch', {
        state: 'pending', runStatus: 'running',
        authorAgentId: 'zodiac-monkey-fetch', authorName: { 'zh-CN': '青尾', 'en-US': 'Qingwei' }
      }]
    ])
    const ids = [...authors.keys()]
    const snapshot = {
      ...bazaarFixtureSnapshot,
      news: bazaarFixtureSnapshot.news.map((item, index) => index < ids.length
        ? { ...item, autoAnalysis: authors.get(ids[index]!) }
        : item)
    }
    const el = await renderPage({ snapshot })
    // 角色表顺序：青尾(0901) → 白尾(0903) → 朱尾(0904)
    expect(el.querySelector('.top .pill')?.textContent).toBe('青尾、白尾、朱尾 · 正在分析')
    act(() => { root?.unmount() }); root = null; host?.remove(); host = null

    const unknownSnapshot = {
      ...bazaarFixtureSnapshot,
      news: bazaarFixtureSnapshot.news.map((item, index) => index === 0
        ? { ...item, autoAnalysis: { state: 'pending' as const, runStatus: 'running' } }
        : item)
    }
    const unknownEl = await renderPage({ snapshot: unknownSnapshot })
    expect(unknownEl.querySelector('.top .pill')?.textContent).toBe('正在分析')
    act(() => { root?.unmount() }); root = null; (host as HTMLDivElement | null)?.remove(); host = null

    // 已知作者 + 未知作者混合 running：不冒充具体作者，整体用通用状态词
    const mixedSnapshot = {
      ...bazaarFixtureSnapshot,
      news: bazaarFixtureSnapshot.news.map((item, index) => index === 0
        ? {
          ...item,
          autoAnalysis: {
            state: 'pending' as const, runStatus: 'running',
            authorAgentId: 'zodiac-monkey-news-a', authorName: { 'zh-CN': '白尾', 'en-US': 'Baiwei' }
          }
        }
        : index === 1
          ? { ...item, autoAnalysis: { state: 'pending' as const, runStatus: 'running' } }
          : item)
    }
    const mixedEl = await renderPage({ snapshot: mixedSnapshot })
    expect(mixedEl.querySelector('.top .pill')?.textContent).toBe('正在分析')
  })
})
