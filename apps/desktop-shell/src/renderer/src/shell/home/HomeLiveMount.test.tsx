// @vitest-environment happy-dom
/**
 * 首页真实模式容器（§11.1.3）：
 *  - 三态：首载 loading、读失败 error（可重试，不降级示例）、成功即首页；
 *  - 只走注入的 agentHall 端口（真生产走 window.platform.agentHall.*），不依赖静态快照；
 *  - 事件：onAppended 带 afterSeq 拉增量、onStream 重拉流水；翻更早带 beforeSeq；
 *  - 空数据：各区块空态，zsh 空缓冲显示「本次运行还没有动作」；
 *  - 文案端口解不出回 null → 不印键名（退状态词）。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogActorStatus } from '@platform/agent-hall/contracts/workLog'
import type { WorkLogListItem, WorkLogPage } from '@platform/agent-hall/read/workLogShapes'
import type { HallLine } from '@platform/agent-hall/runtime/hallStreamLog'
import { registerAgentAvatarUrls, resetAgentAvatarUrlsForTests } from '@platform/agent-hall/desktop/avatarUrls'
import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'

import type { AgentHallLivePorts } from '../agent-hall/agentHallClient'
import { HomeLiveMount } from './HomeLiveMount'
import { mountHomeScene } from './homeScene'
import { platformText } from '../../i18n/platformText'

// 首页容器自己的逻辑；产品渲染层启动模块（全量能力 UI 动态图）的加载由启动路径单独负责，
// 不让它的模块求值耗时和首页状态机用例耦合（同 homeCapabilityEntry / homeCapabilitySurface /
// homeReturnFocus 的现有写法）。
vi.mock('../bootModules', () => ({ loadRendererBootModules: async () => undefined }))

vi.mock('./homeScene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./homeScene')>()
  return { ...actual, mountHomeScene: vi.fn(actual.mountHomeScene) }
})

const T = '2026-12-17T10:00:00.000Z'
const title = (zh: string, en: string) => ({ 'zh-CN': zh, 'en-US': en })

const projection: AgentHallProjection = {
  roster: [
    { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead', title: title('甲', 'A'), roleTitle: title('岗位甲', 'Role A'), order: 1 }
  ],
  fixedRoles: [{ agentId: 'chief', seat: 'coordinator', title: title('小主', 'Chief') }],
  declarations: [
    { actorKey: 'lead-a', enabled: true, payloadSchemaVersion: 1, eventKinds: ['work'], titleKeys: [], detailRef: [], payload: { fields: [] } }
  ],
  duty: { today: 3, lastAt: T, failed: 0 }
}

function itemOf(seq: number, over: Partial<WorkLogListItem> = {}): WorkLogListItem {
  return {
    seq, workKey: `w:${seq}`, revision: 1, actorKey: 'lead-a', moduleId: null, eventKind: 'work',
    status: 'succeeded', titleKey: 'title.key', titleParams: { object: '对象' }, occurredAt: T, recordedAt: T,
    bodyState: 'ok', detailRef: {}, ...over
  }
}

function streamLineOf(seq: number, text = `line-${seq}`, over: Partial<HallLine> = {}): HallLine {
  return { seq, at: T, text, ...over }
}

function streamPageOf(
  lines: readonly HallLine[],
  over: Partial<{ nextBeforeSeq: number | null; nextAfterSeq: number | null; hasMoreBefore: boolean; hasMoreAfter: boolean }> = {}
) {
  return {
    lines,
    nextBeforeSeq: null,
    nextAfterSeq: null,
    hasMoreBefore: false,
    hasMoreAfter: false,
    ...over
  }
}

function pageOf(items: readonly WorkLogListItem[], over: Partial<WorkLogPage> = {}): WorkLogPage {
  return {
    items,
    nextAfterSeq: items.length === 0 ? null : Math.max(...items.map((item) => item.seq)),
    nextBeforeSeq: items.length === 0 ? null : Math.min(...items.map((item) => item.seq)),
    oldestSeq: items.length === 0 ? null : Math.min(...items.map((item) => item.seq)),
    hasMore: false,
    cursorExpired: false,
    ...over
  }
}

function fakeLive(over: Partial<AgentHallLivePorts> = {}) {
  const calls: Array<{ method: string; input?: unknown }> = []
  let appended: ((payload: unknown) => void) | undefined
  let streamListener: ((payload: unknown) => void) | undefined
  let activityListener: ((payload: unknown) => void) | undefined
  const state = {
    projection: async () => {
      calls.push({ method: 'projection' })
      return projection
    },
    statusSummary: async () => {
      calls.push({ method: 'statusSummary' })
      return [] as readonly WorkLogActorStatus[]
    },
    list: async (input?: unknown) => {
      calls.push({ method: 'list', input })
      return pageOf([itemOf(1)])
    },
    detail: async (workKey: string) => {
      calls.push({ method: 'detail', input: workKey })
      return {
        workKey,
        items: [itemOf(1)],
        bodyState: 'ok' as const
      }
    },
    stream: async () => {
      calls.push({ method: 'stream' })
      return [] as readonly HallLine[]
    },
    copy: async (input: { requests: readonly { key: string }[] }) => {
      calls.push({ method: 'copy', input })
      return input.requests.map(() => null)
    },
    subscribeAppended: (handler: (payload: unknown) => void) => {
      appended = handler
      return () => {
        appended = undefined
      }
    },
    subscribeStream: (handler: (payload: unknown) => void) => {
      streamListener = handler
      return () => {
        streamListener = undefined
      }
    },
    subscribeActivity: (handler: (payload: unknown) => void) => {
      activityListener = handler
      return () => {
        activityListener = undefined
      }
    }
  }
  const ports: AgentHallLivePorts = { ...state, ...over }
  return {
    ports,
    calls,
    emitAppended: (payload: unknown) => appended?.(payload),
    emitStream: (payload?: unknown) => streamListener?.(payload ?? { maxSeq: 1 }),
    emitActivity: (payload?: unknown) => activityListener?.(payload ?? { revision: 1 })
  }
}

let container: HTMLDivElement | undefined
let root: Root | undefined

const rectOf = (width: number, height: number): DOMRect =>
  ({ x: 0, y: 0, top: 0, left: 0, width, height, right: width, bottom: height, toJSON: () => ({}) }) as DOMRect

/** 可手动驱动的 IntersectionObserver：首页哨兵何时进视口由用例决定。 */
function stubViewportObserver(): { emit: (isIntersecting: boolean) => void } {
  const callbacks: Array<(entries: IntersectionObserverEntry[]) => void> = []
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: IntersectionObserverEntry[]) => void) {
      callbacks.push((entries) => callback(entries))
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  })
  return {
    emit: (isIntersecting: boolean) => {
      for (const callback of [...callbacks]) callback([{ isIntersecting } as IntersectionObserverEntry])
    }
  }
}

async function settleHome(ms = 300): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  // happy-dom 没有布局引擎；首页按真实可见舞台尺寸（非 0）挂载。
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('mbh-stage') ? rectOf(1024, 768) : rectOf(0, 0)
  })
  // 首页 zsh 滚动区几何：每行 20px、可视高 100px；短列表可触发“不足一屏继续取更早”的检查。
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) { return this.classList.contains('mbh-term') ? this.children.length * 20 : 0 }
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) { return this.classList.contains('mbh-term') ? 100 : 0 }
  })
})

afterEach(async () => {
  if (root !== undefined) {
    const current = root
    root = undefined
    await act(async () => {
      current.unmount()
    })
  }
  container = undefined
  document.body.replaceChildren()
  resetAgentAvatarUrlsForTests()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function waitForRoot(): Promise<HTMLDivElement> {
  // 首页加载态会等产品渲染层启动模块求值完；轮询到正文或错误态出现（本机首次动态加载约 7.5s）。
  const deadline = Date.now() + 15000
  while (
    container !== undefined &&
    container.querySelector('.mbh-root') === null &&
    container.querySelector('[data-state="error"]') === null &&
    Date.now() < deadline
  ) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
  }
  return container!
}

async function render(ports: AgentHallLivePorts): Promise<HTMLDivElement> {
  await act(async () => {
    root?.render(createElement(HomeLiveMount, { language: 'zh-CN', timeZone: 'UTC', ports }))
  })
  return waitForRoot()
}

describe('首页真实模式：三态与数据', () => {
  it('首载 loading（StateView 加载态）；读失败 error 且可重试，不降级示例', async () => {
    let resolveProjection!: (value: AgentHallProjection) => void
    const pending = fakeLive({
      projection: () => new Promise<AgentHallProjection>((resolve) => { resolveProjection = resolve })
    })
    await act(async () => {
      root?.render(createElement(HomeLiveMount, { language: 'zh-CN', ports: pending.ports }))
    })
    expect(container?.querySelector('.loading-state')).not.toBeNull()

    let projectionCalls = 0
    const failing = fakeLive({
      projection: async () => {
        projectionCalls += 1
        throw new Error('projection failed')
      }
    })
    const err = await render(failing.ports)
    expect(err.querySelector('[data-state="error"]')).not.toBeNull()
    expect(err.textContent).toContain('projection failed')
    expect(err.querySelector('.mbh-root')).toBeNull()
    // 重试：再拉一次 projection。
    const retry = [...err.querySelectorAll('button')].find((button) => button.textContent?.includes('重试') || button.getAttribute('aria-label')?.includes('重试'))
    const before = projectionCalls
    if (retry !== undefined) {
      await act(async () => retry.click())
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(projectionCalls).toBeGreaterThan(before)
    }
    expect(resolveProjection).toBeDefined()
  })

  it('成功：角色/记录/流水都来自端口；不出现静态三条样例行、不出现「示例」；文案 null 不印键名', async () => {
    const fake = fakeLive({
      list: async (input?: unknown) => {
        fake.calls.push({ method: 'list', input })
        return pageOf([itemOf(1, { titleKey: 'title.key', statusChip: { labelKey: 'chip.key', tone: 'ok' } })])
      },
      stream: async () => {
        fake.calls.push({ method: 'stream' })
        return [{ seq: 1, at: T, text: 'real stream line' }]
      }
    })
    const dom = await render(fake.ports)
    expect(dom.querySelector('.mbh-root')).not.toBeNull()
    expect(dom.textContent).toContain('甲')
    expect(dom.textContent).toContain('岗位甲')
    expect(dom.textContent).toContain('real stream line')
    // 文案端口解不出：不出现键名，退状态词。
    expect(dom.textContent).not.toContain('title.key')
    expect(dom.textContent).not.toContain('chip.key')
    expect(dom.textContent).toContain('已完成')
    // 真实模式：ACTIVE 药丸保留，不出现「示例」；不出现静态三条样例行。
    expect(dom.querySelector('.mbh-pill.is-live')?.textContent).toBe(platformText['zh-CN'].home.pills.live)
    expect(dom.textContent).not.toContain('READY 小道童调配中枢在线')
    expect(dom.textContent).not.toContain('READY 祖师爷对外频道待命')
    // 列表读取参数与殿同源：reportableOnly + homeSentinels + limit。
    expect(fake.calls.find((call) => call.method === 'list')?.input).toEqual({
      limit: 20, reportableOnly: true, homeSentinels: true
    })
  })

  it('不占格的角色记录也有名字与头像：zodiac-rat 行显示「子鼠 · 行情观察台」并出 <img>，不占角色卡', async () => {
    registerAgentAvatarUrls({ 'zodiac-rat': '/asset/zodiac-rat.png' })
    const withDirectory: AgentHallProjection = {
      ...projection,
      directory: [{
        agentId: 'zodiac-rat',
        title: title('子鼠', 'Rat'),
        roleTitle: title('行情观察台', 'Market watch'),
        color: 'sky'
      }]
    }
    const fake = fakeLive({
      projection: async () => withDirectory,
      list: async () => pageOf([itemOf(1, { actorKey: 'zodiac-rat' })])
    })
    const dom = await render(fake.ports)
    expect(dom.textContent).toContain('子鼠 · 行情观察台')
    expect(dom.textContent).not.toContain('未知角色')
    const task = dom.querySelector('.mbh-task')
    expect(task?.querySelector<HTMLImageElement>('.mbh-tav')?.getAttribute('src')).toBe('/asset/zodiac-rat.png')
    // 角色卡/岗位格仍只有名册 lead 与固定角色，子鼠不占格。
    const cards = [...dom.querySelectorAll('.mbh-card')].map((node) => node.textContent ?? '')
    expect(cards.some((text) => text.includes('子鼠'))).toBe(false)
  })

  it('空数据：各区块空态，zsh 空缓冲显示「本次运行还没有动作」', async () => {
    const fake = fakeLive({
      projection: async () => {
        fake.calls.push({ method: 'projection' })
        return { roster: [], fixedRoles: [], declarations: [], duty: null }
      },
      list: async (input?: unknown) => {
        fake.calls.push({ method: 'list', input })
        return pageOf([])
      }
    })
    const dom = await render(fake.ports)
    expect(dom.querySelector('.mbh-root')).not.toBeNull()
    expect(dom.querySelectorAll('[data-state="empty"]').length).toBeGreaterThanOrEqual(2)
    expect(dom.textContent).toContain(platformText['zh-CN'].home.terminal.empty)
    expect(dom.textContent).toContain(platformText['zh-CN'].home.duty.unreadable)
    // 空态不是错误态、不降级示例。
    expect(dom.querySelector('[data-state="error"]')).toBeNull()
  })

  it('列表为空但读口报告隐藏了固定角色行：任务区显示一行说明，不画空态卡', async () => {
    const fake = fakeLive({
      list: async (input?: unknown) => {
        fake.calls.push({ method: 'list', input })
        return pageOf([], { hiddenFixedRoleCount: 2 })
      }
    })
    const dom = await render(fake.ports)
    expect(dom.querySelector('.mbh-tasks-fixed-role-note')?.textContent)
      .toBe(platformText['zh-CN'].home.panels.tasksFixedRoleOnly)
    expect(dom.querySelector('.mbh-tasks .state-view')).toBeNull()
  })

  it('读口单独返回的隐藏固定角色行：计入今日用量、进文案请求，但不进任务列表', async () => {
    const now = new Date().toISOString()
    const visible = itemOf(1, { occurredAt: now, tokens: { input: 100, output: 50 } })
    const hidden = itemOf(2, {
      actorKey: 'chief', occurredAt: now, workKey: 'chief:hidden',
      titleKey: 'fixed.key', tokens: { input: 200, output: 50 }
    })
    const fake = fakeLive({
      list: async (input?: unknown) => {
        fake.calls.push({ method: 'list', input })
        return pageOf([visible], { hiddenFixedRoleCount: 1, hiddenFixedRoleItems: [hidden] })
      }
    })
    const dom = await render(fake.ports)
    // 隐藏固定角色行不进任务列表；日期标题不再显示任务合计，旧端口缺 DSH 读口显示「读不到」。
    expect(dom.querySelector('.mbh-day-title')?.textContent).not.toContain('150 tok')
    expect(dom.querySelector('.mbh-day-title')?.textContent).not.toContain('400 tok')
    expect(dom.querySelector('.mbh-day-title')?.textContent).toContain('读不到')
    expect(dom.querySelector('.mbh-task .mbh-tok')?.textContent).toContain('150 tok')
    expect(dom.querySelectorAll('.mbh-task')).toHaveLength(1)
    expect(fake.calls.some((call) => call.method === 'copy' && JSON.stringify(call.input).includes('fixed.key'))).toBe(true)
  })

  it('事件：onAppended 带 afterSeq 拉增量并刷新状态/投影；onStream 重拉流水；翻更早带 beforeSeq', async () => {
    const listCalls: unknown[] = []
    const fake = fakeLive({
      list: async (input?: unknown) => {
        listCalls.push(input)
        if (typeof (input as { afterSeq?: number } | undefined)?.afterSeq === 'number') return pageOf([itemOf(2)])
        if (typeof (input as { beforeSeq?: number } | undefined)?.beforeSeq === 'number') return pageOf([itemOf(0)])
        return pageOf([itemOf(1)], { hasMore: true })
      },
      stream: async () => {
        fake.calls.push({ method: 'stream' })
        return [{ seq: 1, at: T, text: 'line-new' }]
      }
    })
    const observer = stubViewportObserver()
    const dom = await render(fake.ports)
    // 底部不再有手动「加载更早」按钮；哨兵进视口才自动取更早一页。
    expect([...dom.querySelectorAll('button')].some((button) => button.textContent?.includes(platformText['zh-CN'].home.panels.loadEarlier))).toBe(false)
    expect(listCalls).not.toContainEqual({ beforeSeq: 1, limit: 20, reportableOnly: true })
    observer.emit(true)
    await settleHome()
    await settleHome(0)
    expect(listCalls).toContainEqual({ beforeSeq: 1, limit: 20, reportableOnly: true })

    await act(async () => fake.emitAppended({ maxSeq: 2 }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(listCalls).toContainEqual({ afterSeq: 1, limit: 20, reportableOnly: true })

    // 流水推送 → 重拉 stream 并上屏。
    fake.emitStream({ maxSeq: 9 })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(dom.textContent).toContain('line-new')
  })

  it('首屏哨兵比常规页更旧时：「加载更早」用读口 nextBeforeSeq，不跳段且按 workKey 去重', async () => {
    const listCalls: Array<Record<string, unknown> | undefined> = []
    const fake = fakeLive({
      list: async (input?: unknown) => {
        listCalls.push(input as Record<string, unknown> | undefined)
        if (typeof (input as { beforeSeq?: number } | undefined)?.beforeSeq === 'number') {
          return pageOf([
            itemOf(18, { workKey: 'w:18' }),
            itemOf(17, { workKey: 'w:17' }),
            itemOf(5, { workKey: 'w:5' })
          ], { hasMore: false, nextBeforeSeq: 17 })
        }
        return pageOf([
          itemOf(20, { workKey: 'w:20' }),
          itemOf(19, { workKey: 'w:19' }),
          itemOf(5, { workKey: 'w:5' })
        ], { hasMore: true, nextBeforeSeq: 19 })
      }
    })
    const observer = stubViewportObserver()
    const dom = await render(fake.ports)
    // 首屏三项都在（含比常规页更旧的哨兵 w:5）。
    expect(dom.querySelectorAll('.mbh-task')).toHaveLength(3)
    expect([...dom.querySelectorAll('button')].some((button) => button.textContent?.includes(platformText['zh-CN'].home.panels.loadEarlier))).toBe(false)
    observer.emit(true)
    await settleHome()
    await settleHome(0)
    expect(listCalls).toContainEqual({ beforeSeq: 19, limit: 20, reportableOnly: true })
    // 接上被跳过的那段（18、17），哨兵 w:5 不重复出现。
    expect(dom.querySelectorAll('.mbh-task')).toHaveLength(5)
  })

  it('点首页一条任务：整行可点，按 workKey 加载详情并打开同一个抽屉；无业务详情时画壳通用默认块', async () => {
    const fake = fakeLive({
      detail: async (workKey: string) => {
        fake.calls.push({ method: 'detail', input: workKey })
        return {
          workKey,
          items: [{ ...itemOf(1), workKey, summary: '答题摘要', titleParams: { object: '真实对象' } }],
          bodyState: 'ok' as const
        }
      }
    })
    const dom = await render(fake.ports)
    const row = dom.querySelector<HTMLButtonElement>('button.mbh-task--clickable')
    expect(row).not.toBeNull()
    expect(row!.getAttribute('aria-label')).toContain('打开详情')
    expect(row!.getAttribute('aria-label')).toContain('已完成')
    expect(row!.getAttribute('aria-haspopup')).toBe('dialog')
    expect(row!.getAttribute('aria-expanded')).toBeNull()
    expect(row!.getAttribute('aria-current')).toBeNull()
    await act(async () => row!.click())
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(fake.calls).toContainEqual({ method: 'detail', input: 'w:1' })
    const drawer = document.body.querySelector('.agent-task-detail')
    expect(drawer).not.toBeNull()
    expect(drawer!.getAttribute('data-detail-work-key')).toBe('w:1')
    // 没有业务 override：退回壳的通用默认块（结论 / 对象），不留空槽。
    expect(document.body.querySelector('.agent-hall__detail-default')).not.toBeNull()
    expect(drawer!.textContent).toContain('答题摘要')
    expect(drawer!.textContent).toContain('真实对象')
    const selectedRow = dom.querySelector('button.mbh-task--clickable')
    expect(selectedRow?.getAttribute('aria-haspopup')).toBe('dialog')
    expect(selectedRow?.getAttribute('aria-expanded')).toBeNull()
    expect(selectedRow?.getAttribute('aria-current')).toBe('true')
  })

  it('首页投影随 appended / activity 事件刷新（值班条等派生数据跟上）', async () => {
    let round = 0
    const fake = fakeLive({
      projection: async () => {
        fake.calls.push({ method: 'projection' })
        round += 1
        return { ...projection, duty: { today: round, lastAt: T, failed: 0 } }
      },
      list: async (input?: unknown) => {
        fake.calls.push({ method: 'list', input })
        if (typeof (input as { afterSeq?: number } | undefined)?.afterSeq === 'number') return pageOf([itemOf(2)])
        return pageOf([itemOf(1)])
      }
    })
    const dom = await render(fake.ports)
    expect(dom.textContent).toContain('今日 1 条')
    expect(fake.calls.filter((call) => call.method === 'projection')).toHaveLength(1)

    await act(async () => fake.emitActivity({ revision: 2 }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(fake.calls.filter((call) => call.method === 'projection')).toHaveLength(2)
    expect(dom.textContent).toContain('今日 2 条')

    await act(async () => fake.emitAppended({ maxSeq: 2 }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(fake.calls.filter((call) => call.method === 'projection').length).toBeGreaterThanOrEqual(3)
    expect(dom.textContent).toContain('今日 3 条')
  })

  it('14 席（2 固定 + 12 lead）在注册头像 URL 后都出 <img src>；未注册退化色环不编图', async () => {
    const twelve = Array.from({ length: 12 }, (_, index) => {
      const suffix = String.fromCharCode(97 + index)
      return {
        agentId: `zodiac-${suffix}`,
        capabilityId: `cap-${suffix}`,
        role: 'lead' as const,
        title: title(`生肖-${suffix}`, `Zodiac ${suffix}`),
        order: index + 1
      }
    })
    const projection14: AgentHallProjection = {
      roster: twelve,
      fixedRoles: [
        { agentId: 'chief', seat: 'coordinator', title: title('小道童', 'Chief') },
        { agentId: 'channel-bot', seat: 'external', title: title('祖师爷', 'Founder') }
      ],
      declarations: [],
      duty: null
    }
    const fake = fakeLive({ projection: async () => projection14 })
    // 未注册：节点里没有 <img>（色环退化）。
    const plain = await render(fake.ports)
    expect(plain.querySelectorAll('.mbh-node')).toHaveLength(14)
    expect(plain.querySelectorAll('.mbh-node img')).toHaveLength(0)
    // 退化色环占位：每个节点都有首字兜底，节点不自塌。
    expect(plain.querySelectorAll('.mbh-orb-fallback')).toHaveLength(14)

    const ids = ['chief', 'channel-bot', ...twelve.map((entry) => entry.agentId)]
    registerAgentAvatarUrls(Object.fromEntries(ids.map((id) => [id, `/asset/${id}.png`])))
    // 重新挂载（换一份组件状态），让构建器读到注册后的头像表。
    await act(async () => root?.unmount())
    root = undefined
    container = undefined
    document.body.replaceChildren()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    const mounted = await render(fake.ports)
    const images = [...mounted.querySelectorAll<HTMLImageElement>('.mbh-node img')]
    expect(images).toHaveLength(14)
    expect(images.map((image) => image.getAttribute('src'))).toEqual(ids.map((id) => `/asset/${id}.png`))
  })

  it('连续两次增量更新不重建场景：mountHomeScene 只调一次、节点复用、旋转不归零', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => true
    })))
    const mountSpy = vi.mocked(mountHomeScene)
    mountSpy.mockClear()
    let round = 0
    const fake = fakeLive({
      list: async (input?: unknown) => {
        fake.calls.push({ method: 'list', input })
        if (typeof (input as { afterSeq?: number } | undefined)?.afterSeq === 'number') {
          round += 1
          return pageOf([itemOf(1 + round)])
        }
        return pageOf([itemOf(1)])
      }
    })
    const dom = await render(fake.ports)
    expect(mountSpy).toHaveBeenCalledTimes(1)
    // 取一个不在旋转中心的成员节点（中枢固定在圆心，不随角度移动）。
    const node = dom.querySelectorAll<HTMLElement>('.mbh-node')[1]!
    const slotBefore = `${node.style.left}/${node.style.top}`
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40))
    })
    const spinning = `${node.style.left}/${node.style.top}`
    expect(spinning).not.toBe(slotBefore)

    await act(async () => fake.emitAppended({ maxSeq: 2 }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    await act(async () => fake.emitAppended({ maxSeq: 3 }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mountSpy).toHaveBeenCalledTimes(1)
    expect(dom.contains(node)).toBe(true)
    // 没有回到 0 秒槽位（重建就会归零）；继续自旋。
    const afterUpdates = `${node.style.left}/${node.style.top}`
    expect(afterUpdates).not.toBe(slotBefore)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40))
    })
    expect(`${node.style.left}/${node.style.top}`).not.toBe(afterUpdates)
  })

  it('隐藏期间漏掉 onStream：切回活动页签重读 stream，把新流水补进终端', async () => {
    let lines: readonly HallLine[] = [{ seq: 1, at: T, text: 'line-before' }]
    const fake = fakeLive({
      stream: async () => {
        fake.calls.push({ method: 'stream' })
        return lines
      }
    })
    await act(async () => {
      root?.render(createElement(PageActivationProvider, {
        active: false,
        children: createElement(HomeLiveMount, { language: 'zh-CN', timeZone: 'UTC', ports: fake.ports })
      }))
    })
    const dom = await waitForRoot()
    expect(dom.textContent).toContain('line-before')
    const streamCallsBefore = fake.calls.filter((call) => call.method === 'stream').length

    // 隐藏期间缓冲里多了新行，但 onStream 没有送达（模拟隐藏期漏事件）。
    lines = [{ seq: 1, at: T, text: 'line-before' }, { seq: 2, at: T, text: 'line-after' }]
    await act(async () => {
      root?.render(createElement(PageActivationProvider, {
        active: true,
        children: createElement(HomeLiveMount, { language: 'zh-CN', timeZone: 'UTC', ports: fake.ports })
      }))
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(fake.calls.filter((call) => call.method === 'stream').length).toBeGreaterThan(streamCallsBefore)
    expect(dom.textContent).toContain('line-after')
  })

  it('点角色卡按该角色重拉任务（actorKeys）并支持加载更早；取消筛选恢复原列表与游标；无任务走空态', async () => {
    const projectionAB: AgentHallProjection = {
      ...projection,
      roster: [
        ...projection.roster,
        { agentId: 'lead-b', capabilityId: 'cap-b', role: 'lead', title: title('乙', 'B'), roleTitle: title('岗位乙', 'Role B'), order: 2 }
      ],
      declarations: [
        ...projection.declarations,
        { actorKey: 'lead-b', enabled: true, payloadSchemaVersion: 1, eventKinds: ['work'], titleKeys: [], detailRef: [], payload: { fields: [] } }
      ]
    }
    const listCalls: Array<Record<string, unknown> | undefined> = []
    const fake = fakeLive({
      projection: async () => projectionAB,
      list: async (input) => {
        listCalls.push(input as Record<string, unknown> | undefined)
        const actorKeys = (input as { actorKeys?: readonly string[] } | undefined)?.actorKeys
        if (actorKeys?.includes('lead-b')) return pageOf([], { nextBeforeSeq: null })
        if (actorKeys?.includes('lead-a')) {
          if (typeof (input as { beforeSeq?: number } | undefined)?.beforeSeq === 'number') {
            return pageOf([itemOf(3, { actorKey: 'lead-a' })], { hasMore: false })
          }
          return pageOf([itemOf(10, { actorKey: 'lead-a' }), itemOf(9, { actorKey: 'lead-a' })], { hasMore: true, nextBeforeSeq: 9 })
        }
        return pageOf([itemOf(10, { actorKey: 'lead-a' }), itemOf(9, { actorKey: 'lead-b' })], { hasMore: false })
      }
    })
    const observer = stubViewportObserver()
    const dom = await render(fake.ports)
    expect(dom.querySelectorAll('.mbh-task')).toHaveLength(2)
    const roleCard = (name: string): HTMLButtonElement => {
      const card = [...dom.querySelectorAll<HTMLButtonElement>('.mbh-card')]
        .find((node) => node.querySelector('.mbh-cn')?.textContent === name)
      expect(card).toBeDefined()
      return card!
    }
    const cardA = roleCard('甲')
    expect(cardA.tagName).toBe('BUTTON')
    expect(cardA.getAttribute('aria-pressed')).toBe('false')
    expect(cardA.getAttribute('aria-label')).toBe('按角色筛选：甲')
    await act(async () => { cardA.click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(listCalls.some((call) => (call?.actorKeys as string[] | undefined)?.[0] === 'lead-a')).toBe(true)
    expect(roleCard('甲').getAttribute('aria-pressed')).toBe('true')
    expect([...dom.querySelectorAll('.mbh-whoname')].every((node) => (node.textContent ?? '').includes('甲'))).toBe(true)

    expect([...dom.querySelectorAll('button')].some((button) => button.textContent?.includes(platformText['zh-CN'].home.panels.loadEarlier))).toBe(false)
    expect(listCalls.some((call) => call?.beforeSeq === 9 && (call?.actorKeys as string[] | undefined)?.[0] === 'lead-a')).toBe(false)
    observer.emit(true)
    await settleHome()
    await settleHome(0)
    expect(listCalls.some((call) => call?.beforeSeq === 9 && (call?.actorKeys as string[] | undefined)?.[0] === 'lead-a')).toBe(true)
    expect(dom.querySelectorAll('.mbh-task')).toHaveLength(3)

    // 再点同一张角色卡取消筛选：恢复原列表（两条），不重新拉第一页。
    const callsBeforeCancel = listCalls.length
    await act(async () => { roleCard('甲').click() })
    expect(dom.querySelectorAll('.mbh-task')).toHaveLength(2)
    expect(roleCard('甲').getAttribute('aria-pressed')).toBe('false')
    expect(listCalls.length).toBe(callsBeforeCancel)

    // 无该角色任务：显示现有空态。
    await act(async () => { roleCard('乙').click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(dom.querySelector('.mbh-tasks .state-view[data-state="empty"]')).not.toBeNull()
    expect(dom.querySelectorAll('.mbh-task')).toHaveLength(0)
  })

  it('点角色卡（申猴类 lead）筛选任务时取自己 + 名下小弟，卡片 actor 归到老大', async () => {
    const projectionOwner: AgentHallProjection = {
      ...projection,
      roster: [
        ...projection.roster,
        { agentId: 'deputy-a', capabilityId: 'cap-a', role: 'deputy', ownerAgentId: 'lead-a', title: title('小甲', 'Dep A'), order: 2 },
        { agentId: 'lead-b', capabilityId: 'cap-b', role: 'lead', title: title('乙', 'B'), roleTitle: title('岗位乙', 'Role B'), order: 3 }
      ]
    }
    const listCalls: Array<Record<string, unknown> | undefined> = []
    const fake = fakeLive({
      projection: async () => projectionOwner,
      list: async (input) => {
        listCalls.push(input as Record<string, unknown> | undefined)
        const actorKeys = (input as { actorKeys?: readonly string[] } | undefined)?.actorKeys
        if (actorKeys?.includes('lead-a')) {
          return pageOf([itemOf(10, { actorKey: 'deputy-a' })], { hasMore: false })
        }
        return pageOf([itemOf(9, { actorKey: 'lead-b' })], { hasMore: false })
      }
    })
    const dom = await render(fake.ports)
    const roleCard = (name: string): HTMLButtonElement =>
      [...dom.querySelectorAll<HTMLButtonElement>('.mbh-card')]
        .find((node) => node.querySelector('.mbh-cn')?.textContent === name)!
    await act(async () => { roleCard('甲').click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    const filtered = listCalls.find((call) => Array.isArray(call?.actorKeys))
    expect((filtered?.actorKeys as readonly string[] | undefined)).toEqual(expect.arrayContaining(['lead-a', 'deputy-a']))
    expect((filtered?.actorKeys as readonly string[] | undefined)).not.toContain('lead-b')
    expect(dom.querySelectorAll('.mbh-task')).toHaveLength(1)
    expect(dom.querySelector('.mbh-whoname')?.textContent).toBe('甲 · 岗位甲')
    expect(dom.querySelector('.mbh-whoname')?.textContent).not.toContain('小甲')
  })

  it('点角色卡按 actorKey 筛选 zsh 流水，再点恢复全部；场景/值班条不因筛选改变', async () => {
    const projectionAB: AgentHallProjection = {
      ...projection,
      roster: [
        ...projection.roster,
        { agentId: 'lead-b', capabilityId: 'cap-b', role: 'lead', title: title('乙', 'B'), roleTitle: title('岗位乙', 'Role B'), order: 2 }
      ],
      declarations: [
        ...projection.declarations,
        { actorKey: 'lead-b', enabled: true, payloadSchemaVersion: 1, eventKinds: ['work'], titleKeys: [], detailRef: [], payload: { fields: [] } }
      ]
    }
    const lines: readonly HallLine[] = [
      { seq: 1, at: T, text: 'line-a', roleColor: 'sky', actorKey: 'lead-a' },
      { seq: 2, at: T, text: 'line-b', roleColor: 'gold', actorKey: 'lead-b' }
    ]
    const fake = fakeLive({
      projection: async () => projectionAB,
      stream: async () => lines,
      list: async () => pageOf([itemOf(10, { actorKey: 'lead-a' }), itemOf(9, { actorKey: 'lead-b' })])
    })
    const dom = await render(fake.ports)
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(2)
    const dutyBefore = dom.querySelector('.mbh-duty-strip')?.textContent
    const roleCard = (name: string): HTMLButtonElement =>
      [...dom.querySelectorAll<HTMLButtonElement>('.mbh-card')]
        .find((node) => node.querySelector('.mbh-cn')?.textContent === name)!
    await act(async () => { roleCard('甲').click() })
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(1)
    expect(dom.querySelector('.mbh-term')?.textContent).toContain('line-a')
    expect(dom.querySelector('.mbh-term')?.textContent).not.toContain('line-b')
    expect(dom.querySelector('.mbh-duty-strip')?.textContent).toBe(dutyBefore)
    await act(async () => { roleCard('甲').click() })
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(2)
    expect(dom.querySelector('.mbh-term')?.textContent).toContain('line-b')
  })

  it('§9.18 lead 角色卡聚合自己 + 名下小弟（按 leadOf）；actorKeys 服务端过滤；小弟不混入别的 lead', async () => {
    const projectionOwner: AgentHallProjection = {
      ...projection,
      roster: [
        ...projection.roster,
        { agentId: 'deputy-a', capabilityId: 'cap-a', role: 'deputy', ownerAgentId: 'lead-a', title: title('小甲', 'Dep A'), order: 2 },
        { agentId: 'lead-b', capabilityId: 'cap-b', role: 'lead', title: title('乙', 'B'), roleTitle: title('岗位乙', 'Role B'), order: 3 }
      ]
    }
    const allLines: readonly HallLine[] = [
      { seq: 1, at: T, text: 'line-lead-a', roleColor: 'sky', actorKey: 'lead-a' },
      { seq: 2, at: T, text: 'line-deputy-a', roleColor: 'sky', actorKey: 'deputy-a' },
      { seq: 3, at: T, text: 'line-lead-b', roleColor: 'gold', actorKey: 'lead-b' }
    ]
    const queries: Array<Record<string, unknown> | undefined> = []
    const fake = fakeLive({
      projection: async () => projectionOwner,
      streamPage: async (query?: unknown) => {
        queries.push(query as Record<string, unknown> | undefined)
        const actorKeys = (query as { actorKeys?: readonly string[] } | undefined)?.actorKeys
        const lines = actorKeys === undefined ? allLines : allLines.filter((line) => line.actorKey !== undefined && actorKeys.includes(line.actorKey))
        return streamPageOf(lines)
      }
    })
    const dom = await render(fake.ports)
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(3)
    const roleCard = (name: string): HTMLButtonElement =>
      [...dom.querySelectorAll<HTMLButtonElement>('.mbh-card')]
        .find((node) => node.querySelector('.mbh-cn')?.textContent === name)!
    await act(async () => { roleCard('甲').click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    const filteredQuery = queries.find((query) => Array.isArray((query as { actorKeys?: unknown } | undefined)?.actorKeys))
    expect((filteredQuery as { actorKeys?: readonly string[] } | undefined)?.actorKeys).toEqual(expect.arrayContaining(['lead-a', 'deputy-a']))
    expect((filteredQuery as { actorKeys?: readonly string[] } | undefined)?.actorKeys).not.toContain('lead-b')
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(2)
    expect(dom.querySelector('.mbh-term')?.textContent).toContain('line-lead-a')
    expect(dom.querySelector('.mbh-term')?.textContent).toContain('line-deputy-a')
    expect(dom.querySelector('.mbh-term')?.textContent).not.toContain('line-lead-b')
  })

  it('筛选视图里加载更早失败：错误态不自动重试、无手动按钮；重试重拉该角色第一页并恢复', async () => {
    const listCalls: Array<Record<string, unknown> | undefined> = []
    let olderAttempts = 0
    const fake = fakeLive({
      list: async (input) => {
        listCalls.push(input as Record<string, unknown> | undefined)
        const actorKeys = (input as { actorKeys?: readonly string[] } | undefined)?.actorKeys
        if (actorKeys?.includes('lead-a')) {
          if (typeof (input as { beforeSeq?: number } | undefined)?.beforeSeq === 'number') {
            olderAttempts += 1
            if (olderAttempts === 1) throw new Error('older failed')
            return pageOf([itemOf(3, { actorKey: 'lead-a' })], { hasMore: false })
          }
          return pageOf([itemOf(10, { actorKey: 'lead-a' })], { hasMore: true, nextBeforeSeq: 10 })
        }
        return pageOf([itemOf(10, { actorKey: 'lead-a' })])
      }
    })
    const observer = stubViewportObserver()
    const dom = await render(fake.ports)
    const roleCard = (): HTMLButtonElement =>
      [...dom.querySelectorAll<HTMLButtonElement>('.mbh-card')]
        .find((node) => node.querySelector('.mbh-cn')?.textContent === '甲')!
    const earlierButton = (): HTMLButtonElement | undefined =>
      [...dom.querySelectorAll<HTMLButtonElement>('button')]
        .find((button) => button.textContent?.includes(platformText['zh-CN'].home.panels.loadEarlier))
    await act(async () => { roleCard().click() })
    await settleHome(0)
    expect(earlierButton()).toBeUndefined()
    observer.emit(true)
    await settleHome()
    await settleHome(0)
    expect(olderAttempts).toBe(1)
    expect(dom.querySelector('.mbh-tasks [data-state="error"]')).not.toBeNull()
    expect(earlierButton()).toBeUndefined()
    // 错误态里哨兵离开再进入视口，也不自动重试。
    observer.emit(false)
    await settleHome()
    observer.emit(true)
    await settleHome()
    await settleHome(0)
    expect(olderAttempts).toBe(1)
    await act(async () => {
      const retry = [...dom.querySelectorAll<HTMLButtonElement>('.mbh-tasks button')]
        .find((button) => button.textContent?.includes('重试'))
      expect(retry).toBeDefined()
      retry!.click()
    })
    await settleHome(0)
    await settleHome(0)
    expect(dom.querySelector('.mbh-tasks [data-state="error"]')).toBeNull()
    expect(dom.querySelectorAll('.mbh-task')).toHaveLength(2)
    expect(listCalls.filter((call) => (call?.actorKeys as string[] | undefined)?.[0] === 'lead-a'
      && (call as { beforeSeq?: number } | undefined)?.beforeSeq === undefined).length).toBeGreaterThanOrEqual(2)
  })

  it('zsh 启动只渲染最近 100 行（最新在上），实时新行从顶部进入；角色筛选仍生效、取消恢复全部', async () => {
    const initial = Array.from({ length: 100 }, (_, index) => streamLineOf(
      index + 1,
      `old-${index + 1}`,
      { actorKey: index % 2 === 0 ? 'lead-a' : 'lead-b' }
    ))
    const pageCalls: Array<Record<string, unknown> | undefined> = []
    let allLines: readonly HallLine[] = initial
    let newLinesReady = false
    const fake = fakeLive({
      streamPage: async (query?: unknown) => {
        pageCalls.push(query as Record<string, unknown> | undefined)
        const afterSeq = (query as { afterSeq?: number } | undefined)?.afterSeq
        const actorKeys = (query as { actorKeys?: readonly string[] } | undefined)?.actorKeys
        if (afterSeq !== undefined && newLinesReady && !allLines.some((line) => line.seq === 101)) {
          allLines = [
            ...allLines,
            streamLineOf(101, 'new-101', { actorKey: 'lead-a' }),
            streamLineOf(102, 'new-102', { actorKey: 'lead-a' })
          ]
        }
        const filtered = actorKeys === undefined
          ? allLines
          : allLines.filter((line) => line.actorKey !== undefined && actorKeys.includes(line.actorKey))
        if (afterSeq !== undefined) return streamPageOf(filtered.filter((line) => line.seq > afterSeq))
        return streamPageOf(filtered, { nextBeforeSeq: 1, hasMoreBefore: false })
      }
    })
    const dom = await render(fake.ports)
    expect(pageCalls.some((call) => call === undefined || call.beforeSeq === undefined)).toBe(true)
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(100)
    expect(dom.querySelector('.mbh-term')?.firstElementChild?.textContent).toContain('old-100')
    expect(dom.querySelector('.mbh-term')?.lastElementChild?.textContent).toContain('old-1')

    newLinesReady = true
    await act(async () => fake.emitStream({ maxSeq: 102 }))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(pageCalls.some((call) => call?.afterSeq === 100)).toBe(true)
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(102)
    expect(dom.querySelector('.mbh-term')?.firstElementChild?.textContent).toContain('new-102')
    expect(dom.querySelector('.mbh-term')?.lastElementChild?.textContent).toContain('old-1')

    const roleCard = (name: string): HTMLButtonElement =>
      [...dom.querySelectorAll<HTMLButtonElement>('.mbh-card')]
        .find((node) => node.querySelector('.mbh-cn')?.textContent === name)!
    await act(async () => { roleCard('甲').click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(52)
    expect(dom.querySelector('.mbh-term')?.textContent).toContain('new-102')
    expect([...dom.querySelectorAll('.mbh-term .mbh-row')].some((row) => (row.textContent ?? '').endsWith('old-2'))).toBe(false)
    await act(async () => { roleCard('甲').click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(102)
  })

  it('zsh 向下滚到底每次加载更早 100 行，到 24h 最早边界停；加载中不重入', async () => {
    const all = Array.from({ length: 250 }, (_, index) => streamLineOf(index + 1))
    const pageCalls: Array<Record<string, unknown> | undefined> = []
    let releaseSecond!: () => void
    const secondGate = new Promise<void>((resolve) => { releaseSecond = resolve })
    const fake = fakeLive({
      streamPage: async (query?: unknown) => {
        pageCalls.push(query as Record<string, unknown> | undefined)
        const beforeSeq = (query as { beforeSeq?: number } | undefined)?.beforeSeq
        if (beforeSeq === undefined) {
          return streamPageOf(all.slice(150), { nextBeforeSeq: 151, hasMoreBefore: true })
        }
        if (beforeSeq === 151) {
          await secondGate
          return streamPageOf(all.slice(50, 150), { nextBeforeSeq: 51, hasMoreBefore: true })
        }
        if (beforeSeq === 51) {
          return streamPageOf(all.slice(0, 50), { nextBeforeSeq: null, hasMoreBefore: false })
        }
        return streamPageOf([])
      }
    })
    const dom = await render(fake.ports)
    const term = dom.querySelector('.mbh-term') as HTMLDivElement
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(100)
    expect(dom.querySelector('.mbh-term')?.firstElementChild?.textContent).toContain('line-250')
    expect(dom.querySelector('.mbh-term')?.lastElementChild?.textContent).toContain('line-151')

    const scrollToBottom = (): void => {
      term.scrollTop = Math.max(0, term.scrollHeight - term.clientHeight)
    }
    scrollToBottom()
    await act(async () => { term.dispatchEvent(new Event('scroll')) })
    await act(async () => { await Promise.resolve() })
    expect(pageCalls.filter((call) => call?.beforeSeq === 151)).toHaveLength(1)
    expect(dom.querySelector('.mbh-panel-right [data-loading-state]')).not.toBeNull()
    scrollToBottom()
    await act(async () => { term.dispatchEvent(new Event('scroll')) })
    await act(async () => { await Promise.resolve() })
    expect(pageCalls.filter((call) => call?.beforeSeq === 151)).toHaveLength(1)

    await act(async () => {
      releaseSecond()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(200)
    expect(dom.querySelector('.mbh-panel-right [data-loading-state]')).toBeNull()
    expect(dom.querySelector('.mbh-term')?.firstElementChild?.textContent).toContain('line-250')
    expect(dom.querySelector('.mbh-term')?.lastElementChild?.textContent).toContain('line-51')

    scrollToBottom()
    await act(async () => { term.dispatchEvent(new Event('scroll')) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(250)
    expect(dom.querySelector('.mbh-term')?.firstElementChild?.textContent).toContain('line-250')
    expect(dom.querySelector('.mbh-term')?.lastElementChild?.textContent).toContain('line-1')
    const callsAtBoundary = pageCalls.length
    scrollToBottom()
    await act(async () => { term.dispatchEvent(new Event('scroll')) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(pageCalls.length).toBe(callsAtBoundary)
  })

  it('zsh 读失败走错误态而非空态；重试恢复为空态', async () => {
    let fail = true
    const fake = fakeLive({
      streamPage: async () => {
        if (fail) throw new Error('stream unreadable')
        return streamPageOf([])
      }
    })
    const dom = await render(fake.ports)
    expect(dom.querySelector('.mbh-term-empty')).toBeNull()
    expect(dom.querySelector('.mbh-panel-right [data-state="error"]')).not.toBeNull()
    expect(dom.querySelectorAll('.mbh-task').length).toBeGreaterThan(0)
    fail = false
    const retry = [...dom.querySelectorAll<HTMLButtonElement>('.mbh-panel-right button')]
      .find((button) => button.textContent?.includes('重试'))
    expect(retry).toBeDefined()
    await act(async () => { retry!.click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(dom.querySelector('.mbh-panel-right [data-state="error"]')).toBeNull()
    expect(dom.querySelector('.mbh-term-empty')?.textContent).toContain(platformText['zh-CN'].home.terminal.empty)
  })


  it('日期标题显示 DSH 全天总用量；加载更早/角色筛选/实时事件后刷新，任务卡 tok 不变', async () => {
    const yesterday = '2026-12-16T10:00:00.000Z'
    const olderDay = '2026-12-15T10:00:00.000Z'
    const dshCalls: Array<{ timeZone: string; days: readonly string[] }> = []
    const fake = fakeLive({
      list: async (input) => {
        const actorKeys = (input as { actorKeys?: readonly string[] } | undefined)?.actorKeys
        if (actorKeys?.includes('lead-a')) {
          return pageOf([itemOf(10, { occurredAt: T, tokens: { input: 10, output: 5 }, actorKey: 'lead-a' })], { hasMore: false })
        }
        if (typeof (input as { beforeSeq?: number } | undefined)?.beforeSeq === 'number') {
          return pageOf([itemOf(8, { occurredAt: olderDay, tokens: { input: 200, output: 100 } })], { hasMore: false })
        }
        return pageOf([
          itemOf(10, { occurredAt: T, tokens: { input: 60, output: 40 } }),
          itemOf(9, { occurredAt: yesterday, tokens: { input: 150, output: 50 } })
        ], { hasMore: true, nextBeforeSeq: 9 })
      },
      dshDailyUsage: async (input: { timeZone: string; days: readonly string[] }) => {
        dshCalls.push(input)
        const totals: Record<string, number> = { '2026-12-17': 1000, '2026-12-16': 2000, '2026-12-15': 3000 }
        return {
          state: 'available' as const,
          days: input.days.map((day) => ({ day, totalTokens: totals[day] ?? 0, calls: 1 }))
        }
      }
    })
    const observer = stubViewportObserver()
    const dom = await render(fake.ports)
    const titles = (): string[] => [...dom.querySelectorAll('.mbh-day-title')].map((node) => node.textContent ?? '')
    await settleHome(0)
    expect(dom.querySelector('.mbh-task-head')).toBeNull()
    expect(titles()[0]).toContain('2026-12-17')
    expect(titles()[0]).toContain('· DSH 全天（全部会话 + 记忆整理）')
    expect(titles()[0]).toContain('1.00k tok')
    expect(titles()[1]).toContain('2026-12-16')
    expect(titles()[1]).toContain('2.00k tok')
    // 任务卡自身 token 标签保持单任务 payload.tokens，没有改成 DSH 值。
    expect(dom.querySelector('.mbh-task .mbh-tok')?.textContent).toBe('100 tok')

    observer.emit(true)
    await settleHome()
    await settleHome(0)
    await settleHome(0)
    expect(titles().some((title) => title.includes('2026-12-15') && title.includes('3.00k tok'))).toBe(true)

    const roleCard = (name: string): HTMLButtonElement =>
      [...dom.querySelectorAll<HTMLButtonElement>('.mbh-card')]
        .find((node) => node.querySelector('.mbh-cn')?.textContent === name)!
    await act(async () => { roleCard('甲').click() })
    await settleHome(0)
    await settleHome(0)
    expect(titles()).toHaveLength(1)
    expect(titles()[0]).toContain('1.00k tok')
    await act(async () => { roleCard('甲').click() })
    await settleHome(0)
    await settleHome(0)
    expect(titles()).toHaveLength(3)

    // 实时事件后刷新 DSH 用量（不新增轮询）：emitStream 会通过 onStreamEvent 触发。
    const callsBeforeStream = dshCalls.length
    await act(async () => fake.emitStream({ maxSeq: 1 }))
    await settleHome(0)
    await settleHome(0)
    expect(dshCalls.length).toBeGreaterThan(callsBeforeStream)
    const callsBeforeAppend = dshCalls.length
    await act(async () => fake.emitAppended({ maxSeq: 11 }))
    await settleHome(0)
    await settleHome(0)
    expect(dshCalls.length).toBeGreaterThan(callsBeforeAppend)
  })

  it('加载更早任务时显示平台加载态，完成后消失', async () => {
    let releaseOlder!: () => void
    const gate = new Promise<void>((resolve) => { releaseOlder = resolve })
    const fake = fakeLive({
      list: async (input) => {
        if (typeof (input as { beforeSeq?: number } | undefined)?.beforeSeq === 'number') {
          await gate
          return pageOf([itemOf(0)], { hasMore: false })
        }
        return pageOf([itemOf(1)], { hasMore: true, nextBeforeSeq: 1 })
      }
    })
    const observer = stubViewportObserver()
    const dom = await render(fake.ports)
    observer.emit(true)
    await settleHome()
    expect(dom.querySelector('.mbh-tasks [data-loading-state]')).not.toBeNull()
    await act(async () => {
      releaseOlder()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(dom.querySelector('.mbh-tasks [data-loading-state]')).toBeNull()
  })

  it('zsh 短内容（筛选后不足一屏）自动继续加载更早页，直到填满或到边界', async () => {
    const pageCalls: Array<Record<string, unknown> | undefined> = []
    const fake = fakeLive({
      streamPage: async (query?: unknown) => {
        pageCalls.push(query as Record<string, unknown> | undefined)
        const actorKeys = (query as { actorKeys?: readonly string[] } | undefined)?.actorKeys
        const beforeSeq = (query as { beforeSeq?: number } | undefined)?.beforeSeq
        if (actorKeys?.includes('lead-a')) {
          if (beforeSeq === undefined) {
            return streamPageOf([
              streamLineOf(11, 'a-11', { actorKey: 'lead-a' }),
              streamLineOf(12, 'a-12', { actorKey: 'lead-a' })
            ], { nextBeforeSeq: 11, hasMoreBefore: true })
          }
          return streamPageOf(
            Array.from({ length: 10 }, (_, index) => streamLineOf(index + 1, `a-${index + 1}`, { actorKey: 'lead-a' })),
            { nextBeforeSeq: null, hasMoreBefore: false }
          )
        }
        return streamPageOf(
          Array.from({ length: 20 }, (_, index) => streamLineOf(index + 1, `all-${index + 1}`, {
            actorKey: index < 2 ? 'lead-a' : 'lead-b'
          })),
          { nextBeforeSeq: null, hasMoreBefore: false }
        )
      }
    })
    const dom = await render(fake.ports)
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(20)
    const roleCard = (name: string): HTMLButtonElement =>
      [...dom.querySelectorAll<HTMLButtonElement>('.mbh-card')]
        .find((node) => node.querySelector('.mbh-cn')?.textContent === name)!
    await act(async () => { roleCard('甲').click() })
    await settleHome(0)
    await settleHome(0)
    expect(pageCalls.some((call) => (call?.actorKeys as string[] | undefined)?.includes('lead-a')
      && call?.beforeSeq === 11)).toBe(true)
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(12)
  })

  it('zsh 加载更早失败进入错误态，重试只重取更早页并恢复', async () => {
    let attempts = 0
    const fake = fakeLive({
      streamPage: async (query?: unknown) => {
        const beforeSeq = (query as { beforeSeq?: number } | undefined)?.beforeSeq
        if (beforeSeq === undefined) {
          return streamPageOf(
            Array.from({ length: 10 }, (_, index) => streamLineOf(index + 10)),
            { nextBeforeSeq: 10, hasMoreBefore: true }
          )
        }
        attempts += 1
        if (attempts === 1) throw new Error('older unreadable')
        return streamPageOf([streamLineOf(9, 'older-9')], { nextBeforeSeq: null, hasMoreBefore: false })
      }
    })
    const dom = await render(fake.ports)
    const term = dom.querySelector('.mbh-term') as HTMLDivElement
    term.scrollTop = Math.max(0, term.scrollHeight - term.clientHeight)
    await act(async () => { term.dispatchEvent(new Event('scroll')) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(dom.querySelector('.mbh-panel-right [data-state="error"]')).not.toBeNull()
    expect(dom.querySelector('.mbh-panel-right')?.textContent).toContain('older unreadable')
    const retry = [...dom.querySelectorAll<HTMLButtonElement>('.mbh-panel-right button')]
      .find((button) => button.textContent?.includes('重试'))
    expect(retry).toBeDefined()
    await act(async () => { retry!.click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(dom.querySelector('.mbh-panel-right [data-state="error"]')).toBeNull()
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(11)
    expect(dom.querySelector('.mbh-term')?.firstElementChild?.textContent).toContain('line-19')
    expect(dom.querySelector('.mbh-term')?.lastElementChild?.textContent).toContain('older-9')
  })


  it('zsh 初始为空时第一笔实时新行最新在上、最旧在下', async () => {
    let lines: HallLine[] = []
    const fake = fakeLive({
      streamPage: async (query?: unknown) => {
        const afterSeq = (query as { afterSeq?: number } | undefined)?.afterSeq
        if (afterSeq !== undefined) return streamPageOf([])
        return streamPageOf(lines)
      }
    })
    const dom = await render(fake.ports)
    expect(dom.querySelectorAll('.mbh-term .mbh-row')).toHaveLength(0)
    lines = [streamLineOf(21, 'line-21'), streamLineOf(22, 'line-22')]
    await act(async () => fake.emitStream({ maxSeq: 22 }))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    const rows = [...dom.querySelectorAll('.mbh-term .mbh-row')]
    expect(rows).toHaveLength(2)
    expect(rows[0]?.textContent).toContain('line-22')
    expect(rows[1]?.textContent).toContain('line-21')
  })


  it('首载/新增日期组在 DSH 请求返回前省略整段，不显示「读不到」；返回后显示数值', async () => {
    const yesterday = '2026-12-16T10:00:00.000Z'
    const gates = [
      (() => {
        let resolve!: (value: { state: 'available'; days: Array<{ day: string; totalTokens: number; calls: number }> }) => void
        const promise = new Promise<{ state: 'available'; days: Array<{ day: string; totalTokens: number; calls: number }> }>((res) => { resolve = res })
        return { promise, resolve }
      })(),
      (() => {
        let resolve!: (value: { state: 'available'; days: Array<{ day: string; totalTokens: number; calls: number }> }) => void
        const promise = new Promise<{ state: 'available'; days: Array<{ day: string; totalTokens: number; calls: number }> }>((res) => { resolve = res })
        return { promise, resolve }
      })()
    ]
    let callIndex = 0
    const fake = fakeLive({
      list: async (input) => {
        if (typeof (input as { beforeSeq?: number } | undefined)?.beforeSeq === 'number') {
          return pageOf([itemOf(8, { occurredAt: yesterday })], { hasMore: false })
        }
        return pageOf([itemOf(10, { occurredAt: T })], { hasMore: true, nextBeforeSeq: 9 })
      },
      dshDailyUsage: async () => {
        const gate = gates[Math.min(callIndex, gates.length - 1)]!
        callIndex += 1
        return gate.promise
      }
    })
    const observer = stubViewportObserver()
    const dom = await render(fake.ports)
    await settleHome(0)
    // 首载请求未回：整段 DSH 省略，不是「读不到」。
    expect(dom.querySelector('.mbh-day-dsh')).toBeNull()
    expect(dom.querySelector('.mbh-panel-left')?.textContent).not.toContain('读不到')
    await act(async () => {
      gates[0]!.resolve({ state: 'available', days: [{ day: '2026-12-17', totalTokens: 1234, calls: 2 }] })
    })
    await settleHome(0)
    expect(dom.querySelector('.mbh-day-dsh')?.textContent).toContain('1.23k tok')

    // 加载更早带来新日期组：新请求返回前也不能显示「读不到」。
    observer.emit(true)
    await settleHome()
    await settleHome(0)
    expect(dom.querySelectorAll('.mbh-day-title')).toHaveLength(2)
    expect(dom.querySelector('.mbh-panel-left')?.textContent).not.toContain('读不到')
    await act(async () => {
      gates[1]!.resolve({
        state: 'available',
        days: [
          { day: '2026-12-17', totalTokens: 1234, calls: 2 },
          { day: '2026-12-16', totalTokens: 2000, calls: 3 }
        ]
      })
    })
    await settleHome(0)
    const titles = [...dom.querySelectorAll('.mbh-day-title')].map((node) => node.textContent ?? '')
    expect(titles[0]).toContain('1.23k tok')
    expect(titles[1]).toContain('2.00k tok')
    expect(dom.querySelector('.mbh-panel-left')?.textContent).not.toContain('读不到')
  })

})
