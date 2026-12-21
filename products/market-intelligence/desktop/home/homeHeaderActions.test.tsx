// @vitest-environment happy-dom
/**
 * 首页页头动作（§9.12，用户 2026-12-18 真机）：真实模式页头那两颗必须与看板上的同一对**同一个行为**。
 *
 * 这一层钉四件事（都是用户能看见的）：
 * 1. 首页独立挂载就能点：下拉里是契约那张表（六项分析档 + 丑牛四项），不是首页另写一份名单；
 * 2. 选档走产品自己的 IPC：`mode=refresh` 且带模块 id（酉鸡不带，与看板逐字一致）；
 * 3. **同一个派生**：首页起的运行，看板那颗按钮也禁——不是首页另判一套「在跑没跑」；
 * 4. 拒绝与没有桥接都要**说清**，按钮恢复可点，不留死按钮。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ANALYSIS_RUN_TARGET_KEYS } from '@platform/ai/analysis-run/contracts/analysisRunTargets'
import { OX_CALENDAR_TASK_KEYS } from '@capabilities/event-watch/browser'
import { useAnalysisRunInFlight } from '@platform/ai/analysis-run/ui/analysisRunInFlight'
import { productText } from '../shared/i18n/productText'
import { HomeHeaderActions } from './homeHeaderActions'
import { derivativesText } from '@capabilities/derivatives/ui'

// 轮询节奏换成 5ms：生产 1000ms 只让用例变慢，不改状态机。
vi.mock('@platform/ai/analysis-run/ui/analysisTimelineRefreshPolicy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@platform/ai/analysis-run/ui/analysisTimelineRefreshPolicy')>()
  return {
    ...actual,
    analysisTimelineRefreshPolicy: { ...actual.analysisTimelineRefreshPolicy, pollIntervalMs: 5 }
  }
})

const text = {
  ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline,
  failureReasons: derivativesText['zh-CN'].failureReasons,
  triggerStatus: { ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline.triggerStatus, reasons: derivativesText['zh-CN'].triggerStatus.reasons }
}
const QUEUED_AT = '2026-12-18T04:00:00.000Z'

let root: Root | undefined
let extraRoots: Root[] = []
let container: HTMLDivElement | undefined

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  for (const extra of extraRoots.splice(0)) await act(async () => extra.unmount())
  root = undefined
  container = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function mount(element = createElement(HomeHeaderActions)): Promise<void> {
  await act(async () => root?.render(element))
  await flush()
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 6; index += 1) await Promise.resolve()
  })
}

async function waitFor(predicate: () => boolean, timeoutMs = 1_500): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timeout')
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
  }
}

function buttons(): HTMLButtonElement[] {
  return [...(container?.querySelectorAll('button') ?? [])]
}

function analyzeButton(): HTMLButtonElement {
  const button = buttons().find(candidate => (candidate.textContent ?? '').includes(text.refreshAnalysis))
  expect(button).toBeDefined()
  return button!
}

function postButton(): HTMLButtonElement | undefined {
  return buttons().find(candidate => (candidate.textContent ?? '').includes(text.postGeneration))
}

function menuItems(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-context-menu] [role="menuitem"]')]
}

async function openMenu(): Promise<void> {
  await act(async () => analyzeButton().click())
  await flush()
}

async function choose(label: string): Promise<void> {
  const item = menuItems().find(node => (node.textContent ?? '').includes(label))
  expect(item, `menu item ${label}`).toBeDefined()
  await act(async () => item!.click())
  await flush()
}

function attempt(status: string): Record<string, unknown> {
  return { id: `mi-ar-${status}`, status, failureCode: null, queuedAt: QUEUED_AT, evidenceCount: 2 }
}

/** 一个只想读「在跑没跑」的消费者（代表看板那颗按钮）：本地状态永远是 idle。 */
function InFlightProbe(): React.ReactElement {
  const inFlight = useAnalysisRunInFlight({ requestState: 'idle', entries: [] })
  return createElement('span', { 'data-probe': inFlight ? 'busy' : 'idle' })
}

describe('HomeHeaderActions（首页页头两颗按钮）', () => {
  it('独立挂载就能点：下拉是契约那张表（六项分析档 + 丑牛四项），不是首页另写一份', async () => {
    vi.stubGlobal('platform', {
      products: { invoke: vi.fn(async (_product: string, method: string) => method === 'marketAnalysis.getLatestAttempt' ? null : null) },
      dsh: { postGeneration: vi.fn(async () => ({ ok: true, detail: '', seconds: 0 })) }
    })
    await mount()

    expect(analyzeButton().disabled).toBe(false)
    expect(postButton()).toBeDefined()
    expect(postButton()!.disabled).toBe(false)

    await openMenu()
    const items = menuItems()
    expect(items).toHaveLength(ANALYSIS_RUN_TARGET_KEYS.length + OX_CALENDAR_TASK_KEYS.length)
    // 菜单里的名字来自产品文案表（徽记由按钮自己取），六项分析档与丑牛四项都在。
    for (const key of ANALYSIS_RUN_TARGET_KEYS) {
      expect(items.some(item => (item.textContent ?? '').includes(text.runTarget.options[key]))).toBe(true)
    }
    for (const key of OX_CALENDAR_TASK_KEYS) {
      expect(items.some(item => (item.textContent ?? '').includes(text.runTarget.ox[key]))).toBe(true)
    }
  })

  it('选一档走产品自己的 IPC：mode=refresh 且带模块 id（酉鸡不带），并在运行结束后恢复可点', async () => {
    // 点之前运行表里是**上一次**的终态运行：这不该被当成这一次（基线）。
    let status = attempt('succeeded')
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.requestInitialAnalysis') {
        status = attempt('running')
        return { itemId: 'mi-item-1', queued: true }
      }
      if (method === 'marketAnalysis.getLatestAttempt') return status
      return null
    })
    vi.stubGlobal('platform', { products: { invoke }, dsh: { postGeneration: vi.fn() } })
    await mount()

    await openMenu()
    await choose(text.runTarget.options['fear-greed'])

    expect(invoke).toHaveBeenCalledWith('market-intelligence', 'marketAnalysis.requestInitialAnalysis', {
      mode: 'refresh',
      moduleId: 'fear-greed'
    })
    // 运行中：同一颗按钮禁用（同一个派生），不是留在那里让人再点一次。
    await waitFor(() => analyzeButton().disabled)
    expect(analyzeButton().getAttribute('aria-busy')).toBe('true')

    // 新的一次运行在运行表里是新的一行（id 变了），这就是「这一次」的判据。
    status = { ...attempt('succeeded'), id: 'mi-ar-finished' }
    await waitFor(() => !analyzeButton().disabled)
    expect(container?.textContent).toContain(text.analysisPublished)
  })

  it('同一个派生：首页起的运行，看板那颗按钮也读同一份（不是首页另判一套）', async () => {
    let running = false
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.requestInitialAnalysis') {
        running = true
        return { itemId: 'mi-item-1', queued: true }
      }
      if (method === 'marketAnalysis.getLatestAttempt') return running ? attempt('running') : attempt('succeeded')
      return null
    })
    vi.stubGlobal('platform', { products: { invoke }, dsh: { postGeneration: vi.fn() } })
    await mount()

    const probeContainer = document.createElement('div')
    document.body.append(probeContainer)
    const probeRoot = createRoot(probeContainer)
    extraRoots.push(probeRoot)
    await act(async () => probeRoot.render(createElement(InFlightProbe)))
    expect(probeContainer.querySelector('[data-probe]')?.getAttribute('data-probe')).toBe('idle')

    await openMenu()
    await choose(text.runTarget.options.capital)

    await waitFor(() => probeContainer.querySelector('[data-probe]')?.getAttribute('data-probe') === 'busy')
  })

  it('别处已经在跑：首页挂载即禁用（读运行态，不依赖时间轴上下文）', async () => {
    vi.stubGlobal('platform', {
      products: {
        invoke: vi.fn(async (_product: string, method: string) => method === 'marketAnalysis.getLatestAttempt' ? attempt('running') : null)
      },
      dsh: { postGeneration: vi.fn() }
    })
    await mount()
    await waitFor(() => analyzeButton().disabled)
  })

  it('拒绝：已有结论 → 状态行说清、按钮恢复可点（不是死按钮）', async () => {
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.requestInitialAnalysis') {
        throw new Error("Error invoking remote method 'platform:product-ipc-invoke': Error: analysis-already-available")
      }
      return null
    })
    vi.stubGlobal('platform', { products: { invoke }, dsh: { postGeneration: vi.fn() } })
    await mount()

    await openMenu()
    await choose(text.runTarget.options['scheduledOpen'])

    await waitFor(() => (container?.textContent ?? '').includes(text.analysisRefreshAlreadyAvailable))
    expect(analyzeButton().disabled).toBe(false)
    // 是产品文案里那句「已有最新分析，无需重新分析」，不是空串也不是内部代号。
    expect(container?.textContent).not.toContain('analysis-already-available')
  })

  it('拒绝：现在没有可分析的条目 → 首页也把那句话说出来（不是列表空态才说）', async () => {
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.requestInitialAnalysis') {
        throw new Error("Error invoking remote method 'platform:product-ipc-invoke': Error: analysis-not-eligible")
      }
      return null
    })
    vi.stubGlobal('platform', { products: { invoke }, dsh: { postGeneration: vi.fn() } })
    await mount()

    await openMenu()
    await choose(text.runTarget.options['open-interest'])

    await waitFor(() => (container?.textContent ?? '').includes(text.initialAnalysisUnavailable))
    expect(analyzeButton().disabled).toBe(false)
  })

  it('没有桥接：点了说清没跑成，按钮仍可点（不留静默死按钮）', async () => {
    vi.stubGlobal('platform', { dsh: { postGeneration: vi.fn() } })
    await mount()

    await openMenu()
    await choose(text.runTarget.options['scheduledOpen'])

    await waitFor(() => (container?.textContent ?? '').includes(text.analysisRefreshFailed))
    expect(analyzeButton().disabled).toBe(false)
  })
})
