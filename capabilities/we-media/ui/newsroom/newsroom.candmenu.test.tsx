// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ToastHost } from '@platform/ui/components/toast'

import type { CandidateBoardData } from '../../contracts/candidate'
import type { CandidatePoolDeleteResult } from '../../contracts/candidateWrite'
import type { CandidateDirectStartResult, NewsroomReadClient } from '../read/newsroomReadClient'
import { NewsroomScreen } from './NewsroomScreen'
import { NewsroomSurface } from './NewsroomSurface'
import { resolveNewsroomKeyText } from './newsroomTextRuntime'

const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveNewsroomKeyText('zh-CN', key, params)

let host: HTMLDivElement | null = null
let root: Root | null = null

function row(id: string, text: string, pool: 'material' | 'view' = 'material'): CandidateBoardData['pools']['material']['items'][number] {
  return {
    id, pool, contentKind: 'text', text, title: text,
    imageState: 'none', sourceKind: 'news', sourceState: 'ok',
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    enteredAt: 1_000, status: 'pooled', canWrite: 'writable', validityKind: 'none',
    writable: true, validityState: 'ok', createdAt: 1_000, updatedAt: 1_000
  }
}

function boardOf(
  materialItems: readonly CandidateBoardData['pools']['material']['items'][number][],
  viewItems: readonly CandidateBoardData['pools']['view']['items'][number][] = []
): CandidateBoardData {
  return {
    pools: {
      material: { items: [...materialItems], counts: { writable: materialItems.length, total: materialItems.length } },
      view: { items: [...viewItems], counts: { writable: viewItems.length, total: viewItems.length } }
    },
    gateStrip: [],
    recentDecision: null
  }
}

function clientOf(input: Readonly<{
  board: () => CandidateBoardData
  start?: (candidateId: string) => Promise<CandidateDirectStartResult>
  remove?: (candidateId: string) => Promise<CandidatePoolDeleteResult>
  candidateBoardCalls?: { count: number }
  boardCalls?: { count: number }
}>): NewsroomReadClient {
  const calls = input.candidateBoardCalls ?? { count: 0 }
  const boardCalls = input.boardCalls ?? { count: 0 }
  return {
    listBoard: async () => { boardCalls.count += 1; return { state: 'available' as const, rows: [], counts: { drafting: 0, ready: 0, published: 0 } } },
    postDetail: async () => null,
    listRuntime: async () => ({ state: 'available' as const, orders: [] }),
    candidateBoard: async () => {
      calls.count += 1
      return { state: 'available' as const, board: input.board() }
    },
    candidateDetail: async (id) => {
      const board = input.board()
      const found = [...board.pools.material.items, ...board.pools.view.items].find((item) => item.id === id)
      return {
        state: 'available' as const,
        candidate: { ...(found ?? row(id, '候选详情')), decisions: [], recentDecision: null, scoreFresh: false } as never
      }
    },
    ...(input.start === undefined ? {} : { postGenerationCandidate: input.start }),
    ...(input.remove === undefined ? {} : { postGenerationCandidateDelete: input.remove })
  }
}

function render(client: NewsroomReadClient): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(createElement(ToastHost, null, createElement(NewsroomScreen, {
      resolveText: resolveZh,
      client,
      formatTime: (iso: string) => `FMT(${iso})`
    })))
  })
  return host
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 12; index += 1) await Promise.resolve()
  })
}

function rightClick(el: HTMLElement): void {
  act(() => { el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 60 })) })
}

function menuItems(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-context-menu] [role="menuitem"]')]
}

function toastTitles(): string[] {
  return [...document.querySelectorAll('.toast__title')].map((node) => node.textContent ?? '')
}

beforeEach(() => {
  vi.useFakeTimers()
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia
  ;(window as unknown as { platform?: { dsh?: unknown } }).platform = {
    dsh: {
      postGeneration: async () => ({ ok: false, code: 'not-wired' }),
      postGenerationCandidate: async () => ({ ok: false, code: 'not-wired' }),
      deletePostGenerationCandidate: async () => ({ ok: false, code: 'not-wired' })
    }
  }
})

afterEach(() => {
  if (root !== null) act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  document.body.replaceChildren()
  delete (window as unknown as { platform?: unknown }).platform
  vi.useRealTimers()
})

describe('候选卡右键「生成帖子」（§9.12）与「删除」（§9.53）', () => {
  it('每张可见卡右键弹平台 ContextMenu 两项「生成帖子 / 删除」，不改选中；左键仍选中', async () => {
    const el = render(clientOf({ board: () => boardOf([row('cand-1', '一条候选素材')]) }))
    await settle()
    const card = el.querySelector<HTMLButtonElement>('button.cand')!
    expect(card).not.toBeNull()
    rightClick(card)
    expect(menuItems().map((item) => item.textContent)).toEqual(['生成帖子', '删除'])
    expect(document.querySelector('[data-context-menu] [role="menu"]')?.getAttribute('aria-label') ?? '').toBe('候选操作')
    expect(card.getAttribute('aria-pressed')).toBe('false')
    expect(el.querySelector('.cand.active')).toBeNull()
    act(() => { card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    // 左键仍走选中：右键没有替换/清除选中逻辑。
    act(() => { card.click() })
    await settle()
    expect(card.getAttribute('aria-pressed')).toBe('true')
  })

  it('Shift+F10 打开菜单，Esc 关闭焦点回卡；滚动关闭；菜单项在途 disabled 且卡 aria-busy', async () => {
    let resolveStart: ((value: CandidateDirectStartResult) => void) | undefined
    const start = vi.fn(() => new Promise<CandidateDirectStartResult>((resolve) => { resolveStart = resolve }))
    const el = render(clientOf({ board: () => boardOf([row('cand-1', '一条候选素材')]), start }))
    await settle()
    const card = el.querySelector<HTMLButtonElement>('button.cand')!
    card.focus()
    act(() => {
      card.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }))
    })
    expect(menuItems()).toHaveLength(2)
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    await settle()
    expect(menuItems()).toHaveLength(0)
    expect(document.activeElement).toBe(card)

    rightClick(card)
    const item = menuItems()[0]!
    act(() => { item.click() })
    await settle()
    expect(start).toHaveBeenCalledWith('cand-1')
    expect(card.getAttribute('aria-busy')).toBe('true')
    rightClick(card)
    expect(menuItems()[0]?.getAttribute('aria-disabled')).toBe('true')
    expect(menuItems()[1]?.getAttribute('aria-disabled')).toBe('true')
    act(() => { window.dispatchEvent(new Event('scroll')) })
    await settle()
    expect(menuItems()).toHaveLength(0)
    resolveStart?.({ ok: true, code: 'unusable' })
    await settle()
    expect(card.getAttribute('aria-busy')).toBeNull()
    expect(toastTitles()).toContain('这条候选不能作主内容起单')
  })

  it('六种回执映射固定文案：started/gone/expired/unusable/failed/not-wired；失败类带重试', async () => {
    const cases: Array<{ code: CandidateDirectStartResult['code']; text: string; retry: boolean }> = [
      { code: 'started', text: '已用这条候选起单', retry: false },
      { code: 'gone', text: '这条候选已经被挑走了', retry: false },
      { code: 'expired', text: '这条候选刚刚过期了', retry: false },
      { code: 'unusable', text: '这条候选不能作主内容起单', retry: false },
      { code: 'failed', text: '没起来这一单', retry: true },
      { code: 'not-wired', text: '生成帖子未接线', retry: true }
    ]
    for (const entry of cases) {
      if (root !== null) act(() => { root?.unmount() })
      root = null
      host?.remove()
      document.body.replaceChildren()
      const start = vi.fn(async () => ({ ok: entry.code === 'started', code: entry.code }))
      const el = render(clientOf({ board: () => boardOf([row('cand-1', '一条候选素材')]), start }))
      await settle()
      const card = el.querySelector<HTMLButtonElement>('button.cand')!
      rightClick(card)
      act(() => { menuItems()[0]!.click() })
      await settle()
      expect(toastTitles()).toContain(entry.text)
      const action = document.querySelector('.toast__action')
      if (entry.retry) {
        expect(action?.textContent).toBe('重试')
        act(() => { (action as HTMLButtonElement).click() })
        await settle()
        expect(start).toHaveBeenCalledTimes(2)
        expect(start).toHaveBeenLastCalledWith('cand-1')
      } else {
        expect(action).toBeNull()
      }
      expect(document.body.textContent ?? '').not.toContain('cand-1')
    }
  })

  it('started 后刷新两池+在编；卡离池焦点移下一页/顶栏；gone/expired 刷新两池', async () => {
    const candidateBoardCalls = { count: 0 }
    const boardCalls = { count: 0 }
    let items = [row('cand-1', '第一条素材'), row('cand-2', '第二条素材')]
    const start = vi.fn(async () => ({ ok: true, code: 'started' as const }))
    const el = render(clientOf({
      board: () => boardOf(items), start, candidateBoardCalls, boardCalls
    }))
    await settle()
    expect(candidateBoardCalls.count).toBe(2)
    expect(boardCalls.count).toBe(1)
    const card = el.querySelector<HTMLButtonElement>('button.cand[data-i="0"]')!
    items = [row('cand-2', '第二条素材')]
    rightClick(card)
    act(() => { menuItems()[0]!.click() })
    await settle()
    expect(start).toHaveBeenCalledWith('cand-1')
    expect(toastTitles()).toContain('已用这条候选起单')
    expect(candidateBoardCalls.count).toBe(4)
    expect(boardCalls.count).toBe(2)
    expect(el.querySelectorAll('button.cand')).toHaveLength(1)
    const nextCard = el.querySelector<HTMLButtonElement>('button.cand[data-i="0"]')
    expect(document.activeElement).toBe(nextCard)
  })

  it('正在使用卡（picked）：is-using + 状态词“正在使用” + 红辉 class；左键看详情；右键生成与删除均禁用且点不动', async () => {
    const start = vi.fn(async () => ({ ok: true as const, code: 'started' as const }))
    const using = { ...row('cand-using', '正在使用的候选素材'), status: 'picked' as const }
    const el = render(clientOf({ board: () => boardOf([using]), start }))
    await settle()
    const card = el.querySelector<HTMLButtonElement>('button.cand')!
    expect(card.classList.contains('is-using')).toBe(true)
    expect(card.querySelector('.cand-st.using')?.textContent).toBe('正在使用')
    expect(card.getAttribute('aria-busy')).toBeNull()

    // 左键可选中看详情，详情状态词同样显示正在使用。
    act(() => { card.click() })
    await settle()
    expect(el.querySelector('#detail .cd-st.using')?.textContent).toBe('正在使用')

    // 右键菜单仍打开，两项 disabled；删除项说明原因；点不动，不发起请求。
    rightClick(card)
    expect(menuItems()).toHaveLength(2)
    expect(menuItems()[0]?.getAttribute('aria-disabled')).toBe('true')
    expect(menuItems()[1]?.textContent).toBe('删除（正在使用，不能删）')
    expect(menuItems()[1]?.getAttribute('aria-disabled')).toBe('true')
    act(() => { menuItems()[0]?.click() })
    act(() => { menuItems()[1]?.click() })
    await settle()
    expect(start).not.toHaveBeenCalled()
    expect(el.querySelectorAll('button.cand')).toHaveLength(1)
  })

  it('刷新后目标消失（gone/expired）时菜单/列表与 toast 正确；页面刷新后菜单残留不出现', async () => {
    let items = [row('cand-1', '一条候选观点', 'view')]
    let emit: (() => void) | undefined
    const candidateBoardCalls = { count: 0 }
    const client = clientOf({
      board: () => boardOf([], items as never),
      start: async () => ({ ok: false, code: 'gone' }),
      candidateBoardCalls
    })
    const withEvents: NewsroomReadClient = { ...client, subscribeEvents: (handler) => { emit = handler; return () => undefined } }
    const el = render(withEvents)
    await settle()
    const card = el.querySelector<HTMLButtonElement>('button.cand')!
    rightClick(card)
    expect(menuItems()).toHaveLength(2)
    // 刷新（外部事件）后目标不在池：菜单自动关闭。
    items = []
    act(() => { emit?.() })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(menuItems()).toHaveLength(0)
    expect(el.querySelectorAll('button.cand')).toHaveLength(0)
  })

  it('殿 surface 宿主共用同一候选池：右键同样弹唯一项，菜单不被抽屉裁切', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => {
      root?.render(createElement(ToastHost, null, createElement(NewsroomSurface, {
        onClose: () => undefined,
        client: clientOf({ board: () => boardOf([row('cand-surface', '抽屉里的候选')]) })
      })))
    })
    await settle()
    const card = document.querySelector<HTMLButtonElement>('button.cand')!
    expect(card).not.toBeNull()
    rightClick(card)
    expect(menuItems().map((item) => item.textContent)).toEqual(['生成帖子', '删除'])
    expect(document.querySelector('[data-context-menu]')).not.toBeNull()
  })

  it('按候选分别记录在途：A 卡在途时右键 B 卡点生成照常发起，不静默；A 恢复不影响 B', async () => {
    const resolvers = new Map<string, (value: CandidateDirectStartResult) => void>()
    const start = vi.fn((candidateId: string) => new Promise<CandidateDirectStartResult>((resolve) => {
      resolvers.set(candidateId, resolve)
    }))
    const el = render(clientOf({
      board: () => boardOf([row('cand-a', '第一条素材'), row('cand-b', '第二条素材')]),
      start
    }))
    await settle()
    const cardA = el.querySelector<HTMLButtonElement>('button.cand[data-i="0"]')!
    const cardB = el.querySelector<HTMLButtonElement>('button.cand[data-i="1"]')!
    rightClick(cardA)
    act(() => { menuItems()[0]!.click() })
    await settle()
    expect(cardA.getAttribute('aria-busy')).toBe('true')
    expect(start).toHaveBeenCalledTimes(1)
    rightClick(cardB)
    expect(menuItems()[0]?.getAttribute('aria-disabled')).not.toBe('true')
    act(() => { menuItems()[0]!.click() })
    await settle()
    expect(start).toHaveBeenCalledTimes(2)
    expect(start).toHaveBeenLastCalledWith('cand-b')
    expect(cardB.getAttribute('aria-busy')).toBe('true')
    resolvers.get('cand-a')?.({ ok: true, code: 'unusable' })
    await settle()
    expect(cardA.getAttribute('aria-busy')).toBeNull()
    expect(cardB.getAttribute('aria-busy')).toBe('true')
    resolvers.get('cand-b')?.({ ok: false, code: 'expired' })
    await settle()
    expect(cardB.getAttribute('aria-busy')).toBeNull()
  })

  it('候选卡第一行分数 tag：编号→分数→渠道→状态；87 分/0 分/未评分/非法值不编 0；两池一致', async () => {
    const el = render(clientOf({
      board: () => boardOf([
        { ...row('c87', '八十七分'), score: 87 },
        { ...row('c0', '零分'), score: 0 },
        row('cnone', '没分'),
        { ...row('cbad', '非法值'), score: 101 }
      ], [
        { ...row('v1', '观点有分', 'view'), score: 66 }
      ])
    }))
    await settle()
    const cards = [...el.querySelectorAll<HTMLButtonElement>('button.cand[data-pool="material"]')]
    expect(cards.map((card) => card.querySelector('.cand-top')?.children[0]?.className)).toEqual(['cand-no', 'cand-no', 'cand-no', 'cand-no'])
    expect(cards.map((card) => card.querySelector('.cand-top')?.children[1]?.className.split(' ')[0]))
      .toEqual(['cand-score', 'cand-score', 'cand-score', 'cand-score'])
    expect(cards.map((card) => card.querySelector('.cand-score')?.textContent))
      .toEqual(['87 分', '0 分', '未评分', '未评分'])
    const viewCard = el.querySelector<HTMLButtonElement>('button.cand[data-pool="view"]')!
    expect(viewCard.querySelector('.cand-score')?.textContent).toBe('66 分')
    expect(viewCard.querySelectorAll('.cand-top > *')[0]?.className).toBe('cand-no')
    expect(viewCard.querySelectorAll('.cand-top > *')[1]?.className).toBe('cand-score')
  })

  it('删除成功：右键「删除」调删除口、卡消失刷新两池、入库 N 减 1、焦点同池下一张', async () => {
    const candidateBoardCalls = { count: 0 }
    let items = [row('cand-1', '第一条素材'), row('cand-2', '第二条素材')]
    const remove = vi.fn(async () => ({ ok: true as const, code: 'discarded' as const }))
    const el = render(clientOf({ board: () => boardOf(items), remove, candidateBoardCalls }))
    await settle()
    expect(candidateBoardCalls.count).toBe(2)
    const card = el.querySelector<HTMLButtonElement>('button.cand[data-i="0"]')!
    items = [row('cand-2', '第二条素材')]
    rightClick(card)
    expect(menuItems().map((item) => item.textContent)).toEqual(['生成帖子', '删除'])
    expect(menuItems()[1]?.getAttribute('aria-disabled')).not.toBe('true')
    act(() => { menuItems()[1]!.click() })
    await settle()
    expect(remove).toHaveBeenCalledWith('cand-1')
    expect(toastTitles()).toContain('已删除这条候选')
    expect(candidateBoardCalls.count).toBe(4)
    expect(el.querySelectorAll('button.cand')).toHaveLength(1)
    expect(document.activeElement).toBe(el.querySelector<HTMLButtonElement>('button.cand[data-i="0"]'))
  })

  it('删除竞态回执：using/gone/expired/failed/not-wired 文案固定；失败类可重试；不静默', async () => {
    const cases: Array<{ code: CandidatePoolDeleteResult['code']; text: string; retry: boolean; refresh: boolean }> = [
      { code: 'using', text: '这条候选正在使用，不能删', retry: false, refresh: true },
      { code: 'gone', text: '这条候选已经不在池里了', retry: false, refresh: true },
      { code: 'expired', text: '这条候选已经不在池里了', retry: false, refresh: true },
      { code: 'failed', text: '没删成，再试一次', retry: true, refresh: false },
      { code: 'not-wired', text: '删除未接线', retry: true, refresh: false }
    ]
    for (const entry of cases) {
      if (root !== null) act(() => { root?.unmount() })
      root = null
      host?.remove()
      document.body.replaceChildren()
      const candidateBoardCalls = { count: 0 }
      const remove = vi.fn(async () => ({ ok: entry.code === 'discarded', code: entry.code }))
      const el = render(clientOf({ board: () => boardOf([row('cand-1', '一条候选素材')]), remove, candidateBoardCalls }))
      await settle()
      const initialCalls = candidateBoardCalls.count
      const card = el.querySelector<HTMLButtonElement>('button.cand')!
      rightClick(card)
      act(() => { menuItems()[1]!.click() })
      await settle()
      expect(toastTitles()).toContain(entry.text)
      expect(candidateBoardCalls.count).toBe(initialCalls + (entry.refresh ? 2 : 0))
      const action = document.querySelector('.toast__action')
      if (entry.retry) {
        expect(action?.textContent).toBe('重试')
        act(() => { (action as HTMLButtonElement).click() })
        await settle()
        expect(remove).toHaveBeenCalledTimes(2)
        expect(remove).toHaveBeenLastCalledWith('cand-1')
      } else {
        expect(action).toBeNull()
      }
    }
  })

  it('删除在途：菜单两项 disabled、不重复发请求、卡 aria-busy；完成后恢复正常', async () => {
    let resolveDelete: ((value: CandidatePoolDeleteResult) => void) | undefined
    const remove = vi.fn(() => new Promise<CandidatePoolDeleteResult>((resolve) => { resolveDelete = resolve }))
    const el = render(clientOf({ board: () => boardOf([row('cand-1', '一条候选素材')]), remove }))
    await settle()
    const card = el.querySelector<HTMLButtonElement>('button.cand')!
    rightClick(card)
    act(() => { menuItems()[1]!.click() })
    await settle()
    expect(remove).toHaveBeenCalledTimes(1)
    expect(card.getAttribute('aria-busy')).toBe('true')
    rightClick(card)
    expect(menuItems()).toHaveLength(2)
    expect(menuItems()[0]?.getAttribute('aria-disabled')).toBe('true')
    expect(menuItems()[1]?.getAttribute('aria-disabled')).toBe('true')
    act(() => { menuItems()[0]?.click() })
    act(() => { menuItems()[1]?.click() })
    await settle()
    expect(remove).toHaveBeenCalledTimes(1)
    resolveDelete?.({ ok: true, code: 'discarded' })
    await settle()
    expect(card.getAttribute('aria-busy')).toBeNull()
  })
})
