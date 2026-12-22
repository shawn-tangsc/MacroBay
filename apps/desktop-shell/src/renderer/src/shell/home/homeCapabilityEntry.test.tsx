// @vitest-environment happy-dom
/**
 * 首页能力入口（能力页不进左侧主菜单，首页十二生肖图点击角色打开该能力的隐藏页或 surface 抽屉）。
 *
 * 判据：
 *  - 名册里带 `capabilityId` 且壳查得到落点的角色节点是真实 `button`，有可访问名，点击回调带该能力 id 与触发节点；
 *  - 查不到落点的角色节点保持普通 `div`（不假点击、不挂按钮语义）；
 *  - 固定席位没有 `capabilityId`，永远是普通节点。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogListItem, WorkLogPage } from '@platform/agent-hall/read/workLogShapes'
import type { WorkLogActorStatus } from '@platform/agent-hall/contracts/workLog'
import type { HallLine } from '@platform/agent-hall/runtime/hallStreamLog'

import { platformText } from '../../i18n/platformText'
import type { AgentHallLivePorts } from '../agent-hall/agentHallClient'
import { HomeLiveMount } from './HomeLiveMount'

vi.mock('../bootModules', () => ({ loadRendererBootModules: async () => undefined }))

const T = '2026-12-22T10:00:00.000Z'
const title = (zh: string, en: string) => ({ 'zh-CN': zh, 'en-US': en })

const projection: AgentHallProjection = {
  roster: [
    { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead', title: title('甲', 'A'), roleTitle: title('岗位甲', 'Role A'), order: 1 },
    { agentId: 'lead-b', capabilityId: 'cap-b', role: 'lead', title: title('乙', 'B'), roleTitle: title('岗位乙', 'Role B'), order: 2 }
  ],
  fixedRoles: [{ agentId: 'chief', seat: 'coordinator', title: title('中枢', 'Chief') }],
  declarations: [],
  duty: null
}

function pageOf(items: readonly WorkLogListItem[]): WorkLogPage {
  return {
    items,
    nextAfterSeq: items.length === 0 ? null : Math.max(...items.map((item) => item.seq)),
    nextBeforeSeq: null,
    oldestSeq: items.length === 0 ? null : Math.min(...items.map((item) => item.seq)),
    hasMore: false,
    cursorExpired: false
  }
}

function ports(): AgentHallLivePorts {
  return {
    projection: async () => projection,
    statusSummary: async () => [] as readonly WorkLogActorStatus[],
    list: async () => pageOf([]),
    detail: async () => ({ workKey: 'none', items: [], bodyState: 'ok' as const }),
    stream: async () => [] as readonly HallLine[],
    copy: async (input) => input.requests.map(() => null),
    subscribeAppended: () => () => undefined,
    subscribeStream: () => () => undefined,
    subscribeActivity: () => () => undefined
  }
}

const rectOf = (width: number, height: number): DOMRect =>
  ({ x: 0, y: 0, top: 0, left: 0, width, height, right: width, bottom: height, toJSON: () => ({}) }) as DOMRect

let container: HTMLDivElement | undefined
let root: Root | undefined

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('mbh-stage') ? rectOf(1024, 768) : rectOf(0, 0)
  })
})

afterEach(async () => {
  if (root !== undefined) {
    const current = root
    root = undefined
    await act(async () => { current.unmount() })
  }
  container = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

async function waitForRoot(): Promise<HTMLDivElement> {
  const deadline = Date.now() + 15000
  while (container !== undefined && container.querySelector('.mbh-root') === null && Date.now() < deadline) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  }
  return container!
}

function nodeByName(dom: HTMLElement, name: string): HTMLElement | undefined {
  return [...dom.querySelectorAll<HTMLElement>('.mbh-node')]
    .find((node) => node.querySelector('.mbh-name')?.textContent === name)
}

describe('首页能力节点入口', () => {
  it('查得到隐藏页的角色节点是真实 button（有可访问名、点击带 capabilityId）；查不到或固定席位保持普通节点', async () => {
    const clicked: Array<Readonly<{ capabilityId: string; trigger: HTMLElement | null | undefined }>> = []
    await act(async () => {
      root?.render(createElement(HomeLiveMount, {
        language: 'zh-CN',
        timeZone: 'UTC',
        ports: ports(),
        canOpenCapability: (capabilityId: string) => capabilityId === 'cap-a',
        onOpenCapability: (capabilityId: string, trigger?: HTMLElement | null) => {
          clicked.push({ capabilityId, trigger })
        }
      }))
    })
    const dom = await waitForRoot()

    const openable = nodeByName(dom, '甲')
    expect(openable?.tagName).toBe('BUTTON')
    expect(openable?.getAttribute('type')).toBe('button')
    expect(openable?.classList.contains('mbh-node--clickable')).toBe(true)
    expect(openable?.getAttribute('aria-label')).toBe(
      platformText['zh-CN'].home.panels.openCapability.replace('{name}', '甲')
    )
    await act(async () => { openable?.click() })
    expect(clicked).toEqual([{ capabilityId: 'cap-a', trigger: openable }])
    expect(clicked[0]?.trigger?.dataset.homeRole).toBe('lead-a')

    const notOpenable = nodeByName(dom, '乙')
    expect(notOpenable?.tagName).toBe('DIV')
    expect(notOpenable?.classList.contains('mbh-node--clickable')).toBe(false)
    expect(notOpenable?.getAttribute('aria-label')).toBeNull()
    await act(async () => { notOpenable?.click() })
    expect(clicked).toHaveLength(1)

    const fixed = nodeByName(dom, '中枢')
    expect(fixed?.tagName).toBe('DIV')
    expect(fixed?.getAttribute('aria-label')).toBeNull()
  })
})
