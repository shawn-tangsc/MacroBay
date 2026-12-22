// @vitest-environment happy-dom
/**
 * 壳层殿容器（B2b-2c，迁自旧产品容器用例）：
 *  - 值班条读平台投影（有数画三个数；读不到给兜底句 + 重试，不拼半截字）；
 *  - 读者滚下去以后来新记录：不动视口、只浮「N 条新记录」，点它才回顶部；
 *  - 滚到底自动取更早一页（哨兵进视口即拉），到底就停、不再请求。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, describe, expect, it } from 'vitest'

import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogListItem, WorkLogPage } from '@platform/agent-hall/read/workLogShapes'
import { registerHallSurfacesPort, resetHallSurfacesPortForTests } from '@platform/agent-hall/contracts/surfaces'
import type { AgentHallClient } from './agentHallClient'
import type { AgentHallFeedPorts } from './agentHallFeed'

import { AgentHallContainer } from './AgentHallContainer'

const T = '2026-12-17T10:00:00.000Z'

const roster = [
  { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead' as const, title: { 'zh-CN': '甲 · 场所A', 'en-US': 'A' }, order: 1 }
]
const declarations = [
  {
    actorKey: 'lead-a', enabled: true, payloadSchemaVersion: 1,
    eventKinds: ['work' as const], titleKeys: ['title.key'], detailRef: [], payload: { fields: [] }
  }
]

const text = (key: string): string => key

function itemOf(seq: number): WorkLogListItem {
  return {
    seq, workKey: `run:${seq}`, revision: 1, actorKey: 'lead-a', moduleId: null, eventKind: 'work',
    status: 'succeeded', titleKey: 'title.key', titleParams: {}, occurredAt: T, recordedAt: T,
    bodyState: 'ok', detailRef: {}
  }
}

function pageOf(seqs: readonly number[], overrides: Partial<WorkLogPage> = {}): WorkLogPage {
  const items = seqs.map(itemOf)
  return {
    items,
    nextAfterSeq: seqs.length === 0 ? null : Math.max(...seqs),
    nextBeforeSeq: seqs.length === 0 ? null : Math.min(...seqs),
    oldestSeq: seqs.length === 0 ? null : Math.min(...seqs),
    hasMore: false,
    cursorExpired: false,
    ...overrides
  }
}

function clientOf(projection: AgentHallProjection, overrides: Partial<AgentHallClient> = {}): AgentHallClient {
  return {
    list: async () => pageOf([]),
    detail: async (workKey) => ({ workKey, items: [], bodyState: 'ok' as const }),
    activity: async () => ({ revision: 1, items: [] }),
    statusSummary: async () => [],
    completeness: async () => ({ cutoff: T, historical: 0, byActor: [] }),
    projection: async () => projection,
    stream: async () => [],
    copy: async (input) => input.requests.map(() => null),
    ...overrides
  }
}

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  document.body.innerHTML = ''
  resetHallSurfacesPortForTests()
})

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

async function mount(props: Parameters<typeof AgentHallContainer>[0]): Promise<HTMLDivElement> {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(createElement(AgentHallContainer, props)))
  await flush()
  return host
}

describe('值班条：投影有数画数，读不到给兜底句', () => {
  it('有数 → 今日/失败三个数；投影 duty 为 null → 兜底句 + 重试', async () => {
    const withDuty: AgentHallProjection = { roster, fixedRoles: [], declarations, duty: { today: 7, lastAt: null, failed: 2 } }
    const el = await mount({ resolveText: text, client: clientOf(withDuty), projection: withDuty })
    const bar = el.querySelector('.agent-hall__dutybar')
    expect(bar).not.toBeNull()
    expect(bar!.textContent).toContain('今日 7 条')
    expect(bar!.textContent).toContain('失败 2 条')

    await act(async () => root?.unmount())
    host!.remove()
    const noDuty: AgentHallProjection = { roster, fixedRoles: [], declarations, duty: null }
    const el2 = await mount({ resolveText: text, client: clientOf(noDuty), projection: noDuty })
    expect(el2.querySelector('.agent-hall__duty')?.textContent).toContain('值班数据读不到')
  })
})

describe('殿容器：滚动时不动视口', () => {
  it('已在下面时来新记录：scrollTop 不变、浮「N 条新记录」；点它才回顶部', async () => {
    let handler: ((payload: unknown) => void) | undefined
    let calls = 0
    const projection: AgentHallProjection = { roster, fixedRoles: [], declarations, duty: null }
    const ports: AgentHallFeedPorts = {
      list: async () => (++calls === 1 ? pageOf([5, 4, 3]) : pageOf([6])),
      subscribe: (next) => { handler = next; return () => { handler = undefined } },
      subscribeActivity: () => () => undefined,
      activity: async () => ({ revision: 1, items: [] })
    }
    const client = clientOf(projection, {
      list: ports.list as AgentHallClient['list'],
      detail: async () => ({ workKey: 'run:6', items: [], bodyState: 'ok' as const })
    })
    const el = await mount({ resolveText: text, client, ports, projection })
    const scroller = el.querySelector('.agent-hall__scroll') as HTMLDivElement
    expect(scroller).not.toBeNull()
    scroller.scrollTop = 120
    await act(async () => handler?.({ maxSeq: 6 }))
    // 事件先进 250ms 合并窗口：窗口关了才会去拉、才会计数。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    await flush()
    expect(scroller.scrollTop).toBe(120)
    const banner = [...el.querySelectorAll('button')].find((button) => button.textContent?.includes('条新记录'))
    expect(banner).toBeDefined()
    await act(async () => banner!.click())
    expect(scroller.scrollTop).toBe(0)
  })
})

describe('滚到底自动加载：一批 10 条，到底就停', () => {
  it('首屏 10 条 + 更旧哨兵 hasMore=true → 自动取第二批用读口 nextBeforeSeq（不被哨兵拉旧），到底后不再请求', async () => {
    const calls: Array<Record<string, unknown> | undefined> = []
    const first = [...Array.from({ length: 10 }, (_, index) => 100 - index), 5]
    const older = Array.from({ length: 10 }, (_, index) => 90 - index)
    const projection: AgentHallProjection = { roster, fixedRoles: [], declarations, duty: null }
    const ports: AgentHallFeedPorts = {
      list: async (input) => {
        calls.push(input as Record<string, unknown> | undefined)
        if (input.afterSeq !== undefined) return pageOf([], { hasMore: false })
        if (input.beforeSeq === undefined) return pageOf(first, { hasMore: true, nextBeforeSeq: 91 })
        return pageOf(older, { hasMore: false })
      },
      subscribe: () => () => undefined,
      subscribeActivity: () => () => undefined,
      activity: async () => ({ revision: 1, items: [] })
    }
    const client = clientOf(projection, { list: ports.list as AgentHallClient['list'] })
    const el = await mount({ resolveText: text, client, ports, projection })
    await flush()
    expect(calls.filter((call) => call?.afterSeq === undefined)).toHaveLength(2)
    expect(calls[1]).toMatchObject({ beforeSeq: 91, limit: 10, reportableOnly: true })
    expect(el.querySelectorAll('.agent-hall__card').length).toBeGreaterThan(10)
    expect(el.querySelector('.agent-hall__earlier')).toBeNull()
  })
})

describe('C7-2 壳层殿打开能力表面', () => {
  it('clicking the lead avatar lazy-loads the declared surface and renders it', async () => {
    registerHallSurfacesPort({
      surfacesOf: (capabilityId) => (capabilityId === 'cap-a'
        ? [{
          id: 'demo-surface',
          capabilityId: 'cap-a',
          kind: 'drawer' as const,
          title: { 'zh-CN': '演示入口', 'en-US': 'Demo surface' },
          component: { module: './ui/DemoSurface', export: 'DemoSurface' }
        }]
        : [])
    })
    const projection: AgentHallProjection = { roster, fixedRoles: [], declarations, duty: null }
    const Demo = () => createElement('div', { 'data-demo-surface': 'opened' }, 'opened')
    const el = await mount({
      resolveText: text,
      client: clientOf(projection),
      projection,
      surfaceLoaders: { 'cap-a/demo-surface': async () => Demo }
    })
    const avatar = el.querySelector('.agent-hall__actor[data-actor="lead-a"]') as HTMLButtonElement
    expect(avatar.getAttribute('data-surface-state')).toBe('open')
    await act(async () => avatar.click())
    await flush()
    expect(el.querySelector('[data-demo-surface="opened"]')).not.toBeNull()
  })
})
