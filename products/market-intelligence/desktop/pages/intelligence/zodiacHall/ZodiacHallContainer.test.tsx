// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { WorkLogPage } from '../../../../service/intelligence/store/workLogStore'
import { ZodiacHallContainer } from './ZodiacHallContainer'
import { HALL_TEXT_KEYS } from './ZodiacHall'
import { createOxDivisionMember } from '../../../../contracts/oxDivision'
import { resolveProductTextKey } from '../../../shared/i18n/productTextKey'

/**
 * 容器：读者滚下去以后，新记录**不许把视口顶走**——只浮一条可点的提示；点它才回到最新。
 *
 * jsdom/happy-dom 没有真布局，`scrollTop` 是普通可写属性；这里断的正是「代码有没有去写它」。
 */
beforeEach(() => { globalThis.localStorage?.clear() })

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
})

const at = '2026-12-09T05:00:00.000Z'
function item(seq: number) {
  return {
    seq, workKey: `run:${seq}`, revision: 1, actorKey: 'zodiac-rat' as const, moduleId: 'market-state',
    eventKind: 'ai-action' as const, status: 'succeeded' as const, titleKey: 'k', titleParams: {},
    occurredAt: at, recordedAt: at, bodyState: 'ok' as const, detailRef: {}
  }
}
function page(seqs: readonly number[]): WorkLogPage {
  return { items: seqs.map(item), nextAfterSeq: seqs.length === 0 ? 0 : Math.max(...seqs), nextBeforeSeq: null, oldestSeq: 1, hasMore: false, cursorExpired: false }
}

const text = (key: string, params: Record<string, string | number> = {}): string => {
  const raw = key === HALL_TEXT_KEYS.newRecords ? '{count} 条新记录' : key
  return raw.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
}

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

describe('值班条：首挂取一次，列表增量时顺带刷新，读不到整条不显示', () => {
  const dutyText = (key: string, params: Record<string, string | number> = {}): string => {
    if (key === HALL_TEXT_KEYS.duty) return `祖师爷值班：今日 ${params.today} 条，最近 ${params.last}，失败 ${params.failed} 条`
    return text(key, params)
  }

  it('有数 → 渲染三个数；无数据 → 整条不显示', async () => {
    const ports = { list: async () => page([1]), subscribe: () => () => undefined, subscribeActivity: () => () => undefined, activity: async () => ({ revision: 1, items: [] }), statusSummary: async () => [] }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    let calls = 0
    await act(async () => {
      root!.render(createElement(ZodiacHallContainer, {
        ports, resolveText: dutyText, timeOf: () => '09:00',
        dutyOf: async () => { calls += 1; return { state: 'available' as const, duty: { today: 7, lastAt: null, failed: 2 } } }
      }))
    })
    await flush()
    expect(calls).toBe(1)
    const bar = host.querySelector('.zodiac-hall__dutybar')
    expect(bar, '有数时值班条必须出现').not.toBeNull()
    expect(bar!.textContent).toContain('今日 7 条')
    expect(bar!.textContent).toContain('失败 2 条')

    act(() => root?.unmount()); host.remove(); root = undefined
    host = document.createElement('div'); document.body.append(host); root = createRoot(host)
    await act(async () => {
      root!.render(createElement(ZodiacHallContainer, {
        ports, resolveText: dutyText, timeOf: () => '09:00',
        dutyOf: async () => ({ state: 'unavailable' as const, reasonCode: 'simulated' })
      }))
    })
    await flush()
    expect(host.textContent, '读不到时给兜底句').toContain(HALL_TEXT_KEYS.dutyUnreadable)
  })
})

describe('殿容器：滚动时不动视口', () => {
  it('已在下面时来新记录：scrollTop 不变、浮「N 条新记录」；点它才回顶部', async () => {
    let handler: ((payload: unknown) => void) | undefined
    let calls = 0
    const ports = {
      list: async () => (++calls === 1 ? page([5, 4, 3]) : page([6])),
      subscribe: (next: (payload: unknown) => void) => { handler = next; return () => { handler = undefined } },
      subscribeActivity: () => () => undefined,
      activity: async () => ({ revision: 1, items: [] }),
      statusSummary: async () => []
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(createElement(ZodiacHallContainer, {
        ports,
        detailOf: async () => ({ workKey: 'run:6', items: [], bodyState: 'ok' as const }),
        resolveText: text,
        timeOf: () => '09:00'
      }))
    })
    await flush()

    const scroller = host.querySelector('.zodiac-hall__scroll') as HTMLDivElement
    scroller.scrollTop = 120

    await act(async () => { handler?.({ maxSeq: 6 }) })
    // 事件先进 250ms 合并窗口（设计 §7.3.1）：窗口关了才会去拉、才会计数。
    // 这里等过窗口再断言，断的是"浮条会不会出现"，不是窗口有多快。
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })
    await flush()

    expect(scroller.scrollTop).toBe(120)
    const banner = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('条新记录'))
    expect(banner).toBeDefined()

    await act(async () => { banner!.click() })
    expect(scroller.scrollTop).toBe(0)
  })
})

/**
 * 滚到底自动加载（用户 2026-12-14）：哨兵进视口就取更早一页；到底（hasMore=false）后不再请求。
 *
 * happy-dom 里没有 IntersectionObserver → `useElementInViewport` 按「可见」处理（宁可多拉），
 * 所以这里断的正是「首屏有 hasMore 时会自动取下一批」，以及「到底了会不会继续拉」。
 */
describe('滚到底自动加载：一批 10 条，到底就停', () => {
  it('首屏 10 条 hasMore=true → 自动取第二批；到底后不再请求', async () => {
    const calls: Array<{ afterSeq?: number; beforeSeq?: number; limit?: number }> = []
    const first = Array.from({ length: 10 }, (_, index) => item(100 - index))
    const older = Array.from({ length: 10 }, (_, index) => item(90 - index))
    const ports = {
      list: async (input: { afterSeq?: number; beforeSeq?: number; limit?: number }) => {
        calls.push(input)
        if (input.afterSeq !== undefined) return { ...page([]), hasMore: false }
        if (input.beforeSeq === undefined) return { ...page(first.map((entry) => entry.seq)), hasMore: true }
        return { ...page(older.map((entry) => entry.seq)), hasMore: false }
      },
      subscribe: () => () => undefined,
      subscribeActivity: () => () => undefined,
      activity: async () => ({ revision: 1, items: [] }),
      statusSummary: async () => []
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(createElement(ZodiacHallContainer, { ports, resolveText: text, timeOf: () => '09:00' }))
    })
    await flush()
    // 首屏 + 自动补读的一页：两次 list，第二批带 beforeSeq（本屏最旧那条 = 91）。
    expect(calls.filter((call) => call.afterSeq === undefined)).toHaveLength(2)
    expect(calls[1]).toMatchObject({ beforeSeq: 91, limit: 10, reportableOnly: true })
    expect(host.querySelectorAll('li[data-actor="zodiac-rat"]').length).toBeGreaterThan(10)
    // 第二批 hasMore=false（到底）→ 不再请求；「加载更早」也不该再画。
    expect(host.querySelector('.zodiac-hall__earlier')).toBeNull()
  })
})
