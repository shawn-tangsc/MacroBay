// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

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
    expect(host.querySelector('.zodiac-hall__dutybar'), '读不到时不许画半截').toBeNull()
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
 * 小弟名单的读口（Chief 2026-12-10 判据①②）：
 * ① 主进程 2 个在用 + 1 个归档 → 渲染层组内 2 条 + 归档区 1 条（在 IPC/容器层过滤归档即红）；
 * ② 读失败 → 「读取失败」，不是「还没有小弟」（合并即红）。
 */
describe('殿容器：小弟名单的只读读口', () => {
  const realText = (key: string, params: Record<string, string | number> = {}): string =>
    resolveProductTextKey('zh-CN', key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
  const createdAt = '2026-12-10T00:00:00.000Z'
  const live = (memberId: string, name: string) =>
    createOxDivisionMember({ memberId, name, duty: '补时刻', createdAt, status: 'idle' })
  const archived = createOxDivisionMember({ memberId: 'm-old', name: '归档的', duty: '补共识', createdAt,
    status: 'archived', archivedAt: '2026-12-10T01:00:00.000Z' })

  const basePorts = () => ({
    list: async () => page([]),
    subscribe: () => () => undefined,
    subscribeActivity: () => () => undefined,
    activity: async () => ({ revision: 1, items: [] }),
    statusSummary: async () => []
  })

  it('① 2 个在用 + 1 个归档：都用得上——组内 2 条，归档区 1 条', async () => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(createElement(ZodiacHallContainer, {
        ports: { ...basePorts(), divisionMembers: async () => [live('m-1', '甲'), live('m-2', '乙'), archived] },
        resolveText: realText,
        timeOf: () => '09:00'
      }))
    })
    await flush()
    const division = host.querySelector('[data-division="ox"]')!
    const liveRows = [...division.querySelectorAll('.zodiac-hall__member')]
      .filter((row) => !row.classList.contains('zodiac-hall__member--archived'))
    expect(liveRows.map((row) => row.getAttribute('data-member'))).toEqual(['m-1', 'm-2'])
    // 归档的那条没有被读口/容器过滤掉：它就在归档区里。
    expect(division.querySelector('[data-archived="ox"] [data-member="m-old"]')).not.toBeNull()
  })

  it('② 读失败：写「读取失败」，不写「还没有小弟」', async () => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(createElement(ZodiacHallContainer, {
        ports: { ...basePorts(), divisionMembers: async () => { throw new Error('ipc-unavailable') } },
        resolveText: realText,
        timeOf: () => '09:00'
      }))
    })
    await flush()
    const division = host.querySelector('[data-division="ox"]')!
    expect(division.querySelector('[data-members-state="unreadable"]')?.textContent)
      .toBe(realText(HALL_TEXT_KEYS.oxDivisionMembersUnreadable))
    expect(division.textContent).not.toContain(realText(HALL_TEXT_KEYS.oxDivisionNoMembers))
  })

  it('真的一条都没有（读到了空名单）才写「还没有小弟」', async () => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(createElement(ZodiacHallContainer, {
        ports: { ...basePorts(), divisionMembers: async () => [] },
        resolveText: realText,
        timeOf: () => '09:00'
      }))
    })
    await flush()
    const division = host.querySelector('[data-division="ox"]')!
    expect(division.textContent).toContain(realText(HALL_TEXT_KEYS.oxDivisionNoMembers))
    expect(division.querySelector('[data-members-state="unreadable"]')).toBeNull()
  })
})
